// 管理ダッシュボード: 有料機能・契約・売上・チーム権限・決済連携・操作履歴。
//   GET  /api/admin/billing?view=features|contracts|contract|revenue|teams|webhooks|audit|pro_requests
//   POST /api/admin/billing?action=...(更新。理由の入力が必須。重要な操作は再認証が必要)
//
// 認証: 既存の署名付きセッションCookie(サーバー側で検証)。
// 更新: 同一オリジン + 独自ヘッダーの確認(CSRF対策)、操作理由の必須入力、1分あたりの回数制限、操作履歴の記録。
//       料金の変更・提供停止・契約者の付け替えは、直前10分以内の再認証(パスワード+二段階認証)が必要。
// 返金はStripeの管理画面で行う(DBの状態だけを書き換える操作は用意しない)。
import {
  ADMIN_ELEVATED_COOKIE,
  ADMIN_SESSION_COOKIE,
  getClientIp,
  hashIpForAdmin,
  isSameOriginAdminRequest,
  parseCookies,
  verifyAdminSessionCookieValue,
  verifyElevatedCookieValue,
} from '../_lib/admin-shared.js'
import {
  BillingError,
  assertModeMatchesDb,
  billingSettings,
  isPreviewOnProductionDb,
  sb,
  sbOrThrow,
  sbCount,
  sbRpc,
  sbSelectAll,
  sendError,
  stripe,
  stripeDashboardUrl,
  stripeMode,
  syncInvoice,
  syncSubscription,
  writeAuditLog,
} from '../_lib/billing-shared.js'
import { randomUUID } from 'node:crypto'
import { processStripeEvent } from '../stripe-webhook.js'
import { billingReadiness } from '../_lib/billing-readiness.js'

const WRITE_LIMIT_PER_MIN = 30
const UUID = /^[0-9a-f-]{36}$/i
const JST_OFFSET_MS = 9 * 60 * 60 * 1000

function body(req) {
  if (req.body && typeof req.body === 'object') return req.body
  try {
    return JSON.parse(req.body || '{}')
  } catch {
    return {}
  }
}

// --- 集計のための日付(すべて日本時間) ---
function jstParts(date) {
  const d = new Date(new Date(date).getTime() + JST_OFFSET_MS)
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, day: d.getUTCDate() }
}
function jstMonthKey(date) {
  const { y, m } = jstParts(date)
  return `${y}-${String(m).padStart(2, '0')}`
}
function jstDayKey(date) {
  const { y, m, day } = jstParts(date)
  return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
function jstMonthStart(offsetMonths = 0) {
  const now = new Date(Date.now() + JST_OFFSET_MS)
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths, 1) - JST_OFFSET_MS)
}

// --- 契約・無料開放の状態 ---
const LIVE_STATUSES = ['active', 'trialing', 'past_due']
function subscriptionState(sub, now = Date.now()) {
  if (sub.is_duplicate) return 'duplicate'
  const usable = LIVE_STATUSES.includes(sub.status) && sub.access_until && new Date(sub.access_until).getTime() > now
  if (sub.status === 'past_due' || sub.status === 'unpaid') return usable ? 'payment_failed' : 'expired'
  if (usable && sub.cancel_at_period_end) return 'cancel_scheduled'
  if (usable) return 'active'
  if (sub.status === 'incomplete') return 'incomplete'
  return 'expired'
}
function grantActive(g, now = Date.now()) {
  return !g.revoked_at && new Date(g.starts_at).getTime() <= now && (!g.expires_at || new Date(g.expires_at).getTime() > now)
}

// 開発・テスト専用チームのID
async function testTeamIds() {
  const rows = await sbSelectAll('team_attributes', 'select=team_id&is_test_team=eq.true')
  return new Set(rows.map((r) => r.team_id))
}

async function currentMode() {
  return stripeMode() ?? (await billingSettings()).entitlement_mode
}

// --- 読み取り ---

async function viewFeatures(query) {
  const mode = await currentMode()
  const excludeTest = query.includeTest !== '1'
  const [features, prices, subs, grants, payments, testIds] = await Promise.all([
    sbOrThrow('/rest/v1/paid_features?select=*&order=sort_order,key'),
    sbOrThrow(`/rest/v1/feature_prices?select=*&order=created_at.desc`),
    sbSelectAll('team_subscriptions', `select=feature_key,status,access_until,cancel_at_period_end,is_duplicate,unit_amount&mode=eq.${mode}`),
    sbSelectAll('team_feature_grants', 'select=team_id,feature_key,grant_type,starts_at,expires_at,revoked_at'),
    sbSelectAll('billing_payments', `select=feature_key,amount_paid,refunded_amount,status&mode=eq.${mode}`),
    testTeamIds(),
  ])
  const readiness = {}
  for (const f of features) readiness[f.key] = await billingReadiness(f.key)
  return {
    mode,
    excludeTest,
    readiness,
    stripeConfigured: !!stripeMode(),
    previewReadonly: isPreviewOnProductionDb(),
    features: features.map((f) => {
      const fs = subs.filter((s) => s.feature_key === f.key)
      const usable = fs.filter((s) => ['active', 'cancel_scheduled', 'payment_failed'].includes(subscriptionState(s)))
      const fgAll = grants.filter((g) => g.feature_key === f.key && grantActive(g))
      const fg = excludeTest ? fgAll.filter((g) => !testIds.has(g.team_id)) : fgAll
      const fp = payments.filter((p) => p.feature_key === f.key && p.status === 'paid')
      return {
        ...f,
        prices: prices.filter((p) => p.feature_key === f.key),
        paidTeams: usable.length,
        mrr: usable.reduce((a, s) => a + s.unit_amount, 0),
        developerTeams: fg.filter((g) => g.grant_type === 'developer').length,
        complimentaryTeams: fg.filter((g) => g.grant_type === 'complimentary').length,
        testTeamsWithAccess: new Set(fgAll.filter((g) => testIds.has(g.team_id)).map((g) => g.team_id)).size,
        grossRevenue: fp.reduce((a, p) => a + p.amount_paid, 0),
        refunds: fp.reduce((a, p) => a + (p.refunded_amount ?? 0), 0),
      }
    }),
  }
}

async function teamMap(ids) {
  const unique = [...new Set(ids.filter(Boolean))]
  const map = new Map()
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100)
    const rows = await sbOrThrow(`/rest/v1/teams?select=id,name,icon_url,created_at&id=in.(${chunk.join(',')})`)
    for (const r of rows) map.set(r.id, r)
  }
  return map
}

async function viewContracts(query) {
  const mode = await currentMode()
  const [subs, grants] = await Promise.all([
    sbSelectAll('team_subscriptions', `select=*&mode=eq.${mode}&order=created_at.desc`),
    sbSelectAll('team_feature_grants', 'select=*&order=created_at.desc'),
  ])
  const teams = await teamMap([...subs.map((s) => s.team_id), ...grants.map((g) => g.team_id)])
  const testIds = await testTeamIds()
  const rows = []
  for (const s of subs) {
    const t = teams.get(s.team_id)
    rows.push({
      kind: 'subscription',
      id: s.id,
      team_id: s.team_id,
      team_name: t?.name ?? s.team_name_snapshot ?? '(削除済みのチーム)',
      team_icon_url: t?.icon_url ?? null,
      team_deleted: !t,
      feature_key: s.feature_key,
      state: subscriptionState(s),
      status: s.status,
      unit_amount: s.unit_amount,
      started_at: s.started_at,
      current_period_end: s.current_period_end,
      access_until: s.access_until,
      cancel_at: s.cancel_at ?? (s.cancel_at_period_end ? s.current_period_end : null),
      stripe_subscription_id: s.stripe_subscription_id,
      stripe_url: stripeDashboardUrl(mode, 'subscriptions', s.stripe_subscription_id),
      last_synced_at: s.last_synced_at,
      has_grant: grants.some((g) => g.team_id === s.team_id && g.feature_key === s.feature_key && grantActive(g)),
      is_test_team: testIds.has(s.team_id),
    })
  }
  for (const g of grants) {
    const t = teams.get(g.team_id)
    rows.push({
      kind: 'grant',
      id: g.id,
      team_id: g.team_id,
      team_name: t?.name ?? '(削除済みのチーム)',
      team_icon_url: t?.icon_url ?? null,
      feature_key: g.feature_key,
      state: g.revoked_at ? 'grant_revoked' : grantActive(g) ? (g.grant_type === 'developer' ? 'developer' : 'complimentary') : 'grant_expired',
      grant_type: g.grant_type,
      starts_at: g.starts_at,
      access_until: g.expires_at,
      reason: g.reason,
      revoked_at: g.revoked_at,
      is_test_team: testIds.has(g.team_id),
    })
  }
  const q = (query.q || '').trim().toLowerCase()
  const state = query.state || ''
  return {
    mode,
    rows: rows.filter(
      (r) => (!q || r.team_name.toLowerCase().includes(q) || r.team_id === q || r.stripe_subscription_id === q) && (!state || r.state === state)
    ),
  }
}

async function viewContract(query) {
  if (!UUID.test(query.id || '')) throw new BillingError(400, 'id が正しくありません')
  const mode = await currentMode()
  const rows = await sbOrThrow(`/rest/v1/team_subscriptions?select=*&id=eq.${query.id}`)
  const sub = rows?.[0]
  if (!sub) throw new BillingError(404, '契約が見つかりません')
  const [payments, refunds, consents] = await Promise.all([
    sbOrThrow(`/rest/v1/billing_payments?select=*&stripe_subscription_id=eq.${sub.stripe_subscription_id}&order=created_at.desc`),
    sbOrThrow(`/rest/v1/billing_refunds?select=*&mode=eq.${mode}&order=refunded_at.desc&limit=200`),
    // 契約者が同意した規約・プライバシーポリシーの版と日時
    sbOrThrow(`/rest/v1/billing_checkout_sessions?select=terms_version,privacy_version,agreed_at,stripe_terms_consent,completed_at&stripe_subscription_id=eq.${sub.stripe_subscription_id}&order=created_at.desc&limit=1`),
  ])
  const invoiceIds = new Set(payments.map((p) => p.stripe_invoice_id))
  return {
    subscription: { ...sub, state: subscriptionState(sub), stripe_url: stripeDashboardUrl(mode, 'subscriptions', sub.stripe_subscription_id) },
    customer_url: stripeDashboardUrl(mode, 'customers', sub.stripe_customer_id),
    consent: consents?.[0] ?? null,
    payments: payments.map((p) => ({ ...p, stripe_url: stripeDashboardUrl(mode, 'invoices', p.stripe_invoice_id) })),
    refunds: refunds.filter((r) => invoiceIds.has(r.stripe_invoice_id)),
  }
}

async function viewRevenue(query) {
  const mode = await currentMode()
  const excludeTest = query.includeTest !== '1'
  const testIds = await testTeamIds()
  const [payments, refunds, fees, subs, grants, teamsCount] = await Promise.all([
    sbSelectAll('billing_payments', `select=*&mode=eq.${mode}`),
    sbSelectAll('billing_refunds', `select=*&mode=eq.${mode}`),
    sbSelectAll('billing_fee_records', `select=*&mode=eq.${mode}`),
    sbSelectAll('team_subscriptions', `select=*&mode=eq.${mode}`),
    sbSelectAll('team_feature_grants', 'select=*'),
    sbCount('teams'),
  ])
  const thisMonth = jstMonthKey(new Date())
  const prevMonth = jstMonthKey(jstMonthStart(-1))
  const paid = payments.filter((p) => p.status === 'paid' && p.paid_at)
  const sumBy = (list, f) => list.reduce((a, x) => a + f(x), 0)
  // 手数料: 1件でも未取得があれば「未取得あり」として件数を返す(0円扱いにしない)
  function monthStats(key) {
    const ps = paid.filter((p) => jstMonthKey(p.paid_at) === key)
    const rs = refunds.filter((r) => r.status === 'succeeded' && jstMonthKey(r.refunded_at) === key)
    const fsBilling = fees.filter((f) => f.category === 'billing' && jstMonthKey(f.occurred_at) === key)
    const fsOther = fees.filter((f) => f.category === 'other' && jstMonthKey(f.occurred_at) === key)
    const missingFee = ps.filter((p) => p.payments_fee == null).length
    const gross = sumBy(ps, (p) => p.amount_paid)
    const paymentsFee = missingFee ? null : sumBy(ps, (p) => p.payments_fee)
    const billingFee = fsBilling.length ? sumBy(fsBilling, (f) => f.amount) : null
    const otherFee = fsOther.length ? sumBy(fsOther, (f) => f.amount) : 0
    const refundTotal = sumBy(rs, (r) => r.amount)
    return {
      gross,
      count: ps.length,
      paymentsFee,
      paymentsFeeMissing: missingFee,
      billingFee, // null = Stripeから未取得(管理画面の「手数料を同期」で取得)
      otherFee,
      refunds: refundTotal,
      net: paymentsFee == null || billingFee == null ? null : gross - paymentsFee - billingFee - otherFee - refundTotal,
    }
  }
  const now = Date.now()
  const usableSubs = subs.filter((s) => ['active', 'cancel_scheduled', 'payment_failed'].includes(subscriptionState(s, now)))
  const paidTeamIds = new Set(usableSubs.map((s) => s.team_id).filter(Boolean))
  // 開発・テスト専用チームは(除外する設定のとき)チーム数の集計から外す。売上・MRRは実際の有料契約だけで、もともと無料開放は含まない
  const activeGrants = grants.filter((g) => grantActive(g, now) && !(excludeTest && testIds.has(g.team_id)))
  const devTeams = new Set(activeGrants.filter((g) => g.grant_type === 'developer').map((g) => g.team_id))
  const compTeams = new Set(activeGrants.filter((g) => g.grant_type === 'complimentary').map((g) => g.team_id))
  // 開発者・特別無料開放のみのチーム(有料契約がない)は有料契約数・MRRに含めない
  const devOnly = [...devTeams].filter((id) => !paidTeamIds.has(id)).length
  const compOnly = [...compTeams].filter((id) => !paidTeamIds.has(id) && !devTeams.has(id)).length
  const mrr = sumBy(usableSubs, (s) => s.unit_amount)
  const monthStartIso = jstMonthStart(0).getTime()
  const newThisMonth = subs.filter((s) => !s.is_duplicate && s.started_at && new Date(s.started_at).getTime() >= monthStartIso).length
  const canceledThisMonth = subs.filter((s) => !s.is_duplicate && s.canceled_at && new Date(s.canceled_at).getTime() >= monthStartIso).length
  const paidAtMonthStart = subs.filter(
    (s) => !s.is_duplicate && s.started_at && new Date(s.started_at).getTime() < monthStartIso && (!s.ended_at || new Date(s.ended_at).getTime() >= monthStartIso)
  ).length
  // 月別・日別・年別の売上
  const byMonth = {}
  const byDay = {}
  const byYear = {}
  for (const p of paid) {
    byMonth[jstMonthKey(p.paid_at)] = (byMonth[jstMonthKey(p.paid_at)] ?? 0) + p.amount_paid
    byDay[jstDayKey(p.paid_at)] = (byDay[jstDayKey(p.paid_at)] ?? 0) + p.amount_paid
    const y = jstMonthKey(p.paid_at).slice(0, 4)
    byYear[y] = (byYear[y] ?? 0) + p.amount_paid
  }
  // 月別の新規・解約・有料チーム数(各月末時点)
  const months = []
  for (let i = 11; i >= 0; i--) months.push(jstMonthKey(jstMonthStart(-i)))
  const subsSeries = months.map((key, idx) => {
    const end = jstMonthStart(-(11 - idx) + 1).getTime()
    const start = jstMonthStart(-(11 - idx)).getTime()
    const real = subs.filter((s) => !s.is_duplicate && s.started_at)
    return {
      month: key,
      newContracts: real.filter((s) => new Date(s.started_at).getTime() >= start && new Date(s.started_at).getTime() < end).length,
      cancellations: real.filter((s) => s.canceled_at && new Date(s.canceled_at).getTime() >= start && new Date(s.canceled_at).getTime() < end).length,
      paidTeams: real.filter((s) => new Date(s.started_at).getTime() < end && (!s.ended_at || new Date(s.ended_at).getTime() >= end)).length,
    }
  })
  const byFeature = {}
  for (const p of paid) byFeature[p.feature_key ?? '不明'] = (byFeature[p.feature_key ?? '不明'] ?? 0) + p.amount_paid
  return {
    mode,
    timezone: 'Asia/Tokyo',
    note: '売上は実際の決済(Stripeの請求書の支払い)の合計。MRR・ARRは有効な契約の月額から算出した値で、実際の入金とは別。',
    thisMonth: { key: thisMonth, ...monthStats(thisMonth) },
    prevMonth: { key: prevMonth, ...monthStats(prevMonth) },
    cumulative: {
      gross: sumBy(paid, (p) => p.amount_paid),
      refunds: sumBy(refunds.filter((r) => r.status === 'succeeded'), (r) => r.amount),
      paymentsFee: paid.some((p) => p.payments_fee == null) ? null : sumBy(paid, (p) => p.payments_fee),
      paymentsFeeMissing: paid.filter((p) => p.payments_fee == null).length,
      billingFee: fees.some((f) => f.category === 'billing') ? sumBy(fees.filter((f) => f.category === 'billing'), (f) => f.amount) : null,
    },
    mrr,
    arr: mrr * 12,
    paidTeams: paidTeamIds.size,
    developerOnlyTeams: devOnly,
    complimentaryOnlyTeams: compOnly,
    newThisMonth,
    canceledThisMonth,
    churnRate: paidAtMonthStart ? canceledThisMonth / paidAtMonthStart : null,
    excludeTest,
    testTeams: testIds.size,
    totalTeams: excludeTest ? Math.max(0, teamsCount - testIds.size) : teamsCount,
    freeTeams: Math.max(0, (excludeTest ? teamsCount - [...testIds].filter((id) => !paidTeamIds.has(id)).length : teamsCount) - paidTeamIds.size - devOnly - compOnly),
    conversionRate: teamsCount ? paidTeamIds.size / (excludeTest ? Math.max(1, teamsCount - testIds.size) : teamsCount) : null,
    paymentFailures: subs.filter((s) => s.status === 'past_due' || s.status === 'unpaid').length,
    failedInvoicesThisMonth: payments.filter((p) => p.status === 'payment_failed' && jstMonthKey(p.updated_at) === thisMonth).length,
    series: {
      daily: Object.entries(byDay).sort().slice(-60).map(([k, v]) => ({ key: k, gross: v })),
      monthly: months.map((k) => ({ key: k, gross: byMonth[k] ?? 0 })),
      yearly: Object.entries(byYear).sort().map(([k, v]) => ({ key: k, gross: v })),
      subscriptions: subsSeries,
      byFeature: Object.entries(byFeature).map(([k, v]) => ({ key: k, gross: v })),
    },
  }
}

async function viewTeams(query) {
  const q = (query.q || '').trim()
  let teams
  if (UUID.test(q)) {
    teams = await sbOrThrow(`/rest/v1/teams?select=id,name,icon_url,created_at&id=eq.${q}`)
  } else if (q) {
    const pattern = encodeURIComponent(`*${q.replace(/[*,()]/g, '')}*`)
    teams = await sbOrThrow(`/rest/v1/teams?select=id,name,icon_url,created_at&name=ilike.${pattern}&order=created_at.desc&limit=50`)
  } else {
    teams = await sbOrThrow('/rest/v1/teams?select=id,name,icon_url,created_at&order=created_at.desc&limit=50')
  }
  const ids = teams.map((t) => t.id)
  if (ids.length === 0) return { teams: [] }
  const mode = await currentMode()
  const [members, grants, subs, features, attrs] = await Promise.all([
    sbOrThrow(`/rest/v1/team_members?select=team_id&team_id=in.(${ids.join(',')})`),
    sbOrThrow(`/rest/v1/team_feature_grants?select=*&team_id=in.(${ids.join(',')})&order=created_at.desc`),
    sbOrThrow(`/rest/v1/team_subscriptions?select=*&mode=eq.${mode}&team_id=in.(${ids.join(',')})`),
    sbOrThrow('/rest/v1/paid_features?select=key,name,service_enabled&order=sort_order'),
    sbOrThrow(`/rest/v1/team_attributes?select=*&team_id=in.(${ids.join(',')})`),
  ])
  return {
    features,
    teams: teams.map((t) => {
      const tg = grants.filter((g) => g.team_id === t.id)
      const ts = subs.filter((s) => s.team_id === t.id)
      return {
        ...t,
        memberCount: members.filter((m) => m.team_id === t.id).length,
        is_test_team: !!attrs.find((a) => a.team_id === t.id)?.is_test_team,
        attribute_note: attrs.find((a) => a.team_id === t.id)?.note ?? null,
        grants: tg.map((g) => ({ ...g, active: grantActive(g) })),
        subscriptions: ts.map((s) => ({ id: s.id, feature_key: s.feature_key, state: subscriptionState(s), access_until: s.access_until })),
        activeFeatures: features
          .filter((f) => f.service_enabled)
          .filter(
            (f) =>
              tg.some((g) => g.feature_key === f.key && grantActive(g)) ||
              ts.some((s) => s.feature_key === f.key && ['active', 'cancel_scheduled', 'payment_failed'].includes(subscriptionState(s)))
          )
          .map((f) => f.key),
      }
    }),
  }
}

// プロ版の開放リクエスト(migration 042)。チーム単位で1件。開発・テスト専用チームと一般のチームを分けて集計する
// (需要の把握には一般のチームの件数を使う)。日付の区切りは日本時間。個人情報は保存していないため返さない。
//   ・リクエストは既存のページネーション(sbSelectAll)で全件を取得する(件数の上限で集計が欠けない)
//   ・チーム名・属性・無料開放・契約は、チームIDを100件ずつに分けて取得する(1つのURLが長くなりすぎない)
//   ・「現在のプロ版の利用権限」は、アプリ・RLS と同じDBの判定(billing_team_feature_active = app_private.team_feature_active)を使う
//   ・042 未適用と判断するのは、テーブルが無いエラー(PGRST205 / 42P01)のときだけ。権限・通信のエラーは失敗として返す
const PRO_FEATURE_KEY = 'schedule'
const ID_CHUNK = 100
const RPC_CONCURRENCY = 8

function chunks(list, size) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

async function selectByTeamIds(table, select, ids, extra = '') {
  const rows = []
  for (const part of chunks(ids, ID_CHUNK)) {
    rows.push(...(await sbSelectAll(table, `select=${select}&${table === 'teams' ? 'id' : 'team_id'}=in.(${part.join(',')})${extra}`)))
  }
  return rows
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

async function viewProRequests() {
  const probe = await sb('/rest/v1/pro_unlock_requests?select=team_id&limit=1')
  if (!probe.ok) {
    if (probe.status === 404 && ['PGRST205', '42P01'].includes(probe.data?.code)) return { notMigrated042: true }
    console.error('開放リクエストの取得に失敗しました', probe.status, probe.data?.code)
    throw new BillingError(502, '開放リクエストを取得できませんでした(権限または通信のエラー)。時間をおいて再度お試しください')
  }
  try {
    const rows = await sbSelectAll('pro_unlock_requests', 'select=team_id,requested_at,status&order=requested_at.desc,team_id.asc')
    const ids = rows.map((r) => r.team_id)
    const mode = await currentMode()
    const [teams, attrs, grants, subs] = await Promise.all([
      selectByTeamIds('teams', 'id,name', ids),
      selectByTeamIds('team_attributes', 'team_id,is_test_team', ids),
      selectByTeamIds('team_feature_grants', '*', ids, `&feature_key=eq.${PRO_FEATURE_KEY}`),
      selectByTeamIds('team_subscriptions', '*', ids, `&feature_key=eq.${PRO_FEATURE_KEY}&mode=eq.${mode}`),
    ])
    // DBの判定(有料契約・無料開放・提供停止・契約のモードを含む)。アプリの表示・RLSと同じ関数
    const activeList = await mapLimit(ids, RPC_CONCURRENCY, (teamId) => sbRpc('billing_team_feature_active', { p_team_id: teamId, p_feature: PRO_FEATURE_KEY }))
    const activeByTeam = new Map(ids.map((id, i) => [id, activeList[i] === true]))
    const now = Date.now()
    // 日本時間の今日の0時
    const jstNow = new Date(now + JST_OFFSET_MS)
    const todayStart = Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate()) - JST_OFFSET_MS
    const list = rows.map((r) => ({
      team_id: r.team_id,
      team_name: teams.find((t) => t.id === r.team_id)?.name ?? '(削除済み)',
      requested_at: r.requested_at,
      status: r.status,
      is_test_team: !!attrs.find((a) => a.team_id === r.team_id)?.is_test_team,
      pro_active: activeByTeam.get(r.team_id) ?? false,
      // 内訳の表示用(利用権限の判定には使わない)
      complimentary: grants.some((g) => g.team_id === r.team_id && grantActive(g, now)),
      subscribed: subs.some((x) => x.team_id === r.team_id && ['active', 'cancel_scheduled', 'payment_failed'].includes(subscriptionState(x, now))),
    }))
    const summarize = (items) => {
      const since = (ms) => items.filter((x) => new Date(x.requested_at).getTime() >= ms).length
      return { total: items.length, today: since(todayStart), last7: since(now - 7 * 86400000), last30: since(now - 30 * 86400000) }
    }
    return {
      general: summarize(list.filter((x) => !x.is_test_team)),
      test: summarize(list.filter((x) => x.is_test_team)),
      requests: list,
    }
  } catch (err) {
    if (err instanceof BillingError) throw err
    console.error('開放リクエストの集計に失敗しました', String(err?.message ?? err).slice(0, 200))
    throw new BillingError(502, '開放リクエストを集計できませんでした。時間をおいて再度お試しください')
  }
}

async function viewWebhooks() {
  const [recent, failed, subs] = await Promise.all([
    sbOrThrow('/rest/v1/stripe_webhook_events?select=*&order=received_at.desc&limit=100'),
    sbOrThrow('/rest/v1/stripe_webhook_events?select=*&status=in.(failed,processing)&order=received_at.desc&limit=100'),
    sbOrThrow('/rest/v1/team_subscriptions?select=last_synced_at&order=last_synced_at.desc&limit=1'),
  ])
  return {
    stripeConfigured: !!stripeMode(),
    mode: stripeMode(),
    webhookSecretConfigured: !!process.env.STRIPE_WEBHOOK_SECRET,
    previewReadonly: isPreviewOnProductionDb(),
    lastSubscriptionSync: subs?.[0]?.last_synced_at ?? null,
    recent,
    failed: failed.filter((e) => e.status === 'failed' || Date.now() - new Date(e.processing_started_at).getTime() > 5 * 60 * 1000),
  }
}

async function viewAudit() {
  return { logs: await sbOrThrow('/rest/v1/admin_audit_logs?select=*&order=created_at.desc&limit=300') }
}

// --- 更新 ---

const ELEVATED_ACTIONS = new Set(['create_price', 'set_current_price', 'reassign_owner', 'set_service_enabled'])
// 失敗を操作履歴に残す対象(実在する更新操作だけ。任意の文字列を記録しない)
const KNOWN_ACTIONS = new Set([
  'update_feature', 'set_service_enabled', 'create_price', 'set_current_price', 'reconcile_prices', 'grant', 'update_grant_expiry',
  'revoke_grant', 'resync_subscription', 'reprocess_event', 'sync_fees', 'set_test_team', 'reassign_owner',
])

async function teamInfo(teamId) {
  if (!UUID.test(teamId || '')) throw new BillingError(400, 'チームの指定が正しくありません')
  const rows = await sbOrThrow(`/rest/v1/teams?select=id,name&id=eq.${teamId}`)
  if (!rows?.[0]) throw new BillingError(404, 'チームが見つかりません')
  return rows[0]
}

async function featureRow(key) {
  const rows = await sbOrThrow(`/rest/v1/paid_features?select=*&key=eq.${encodeURIComponent(key || '')}`)
  if (!rows?.[0]) throw new BillingError(404, '有料機能が見つかりません')
  return rows[0]
}

function parseDate(value, label) {
  if (value === null || value === '' || value === undefined) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) throw new BillingError(400, `${label}の日時が正しくありません`)
  return d.toISOString()
}

async function doAction(action, b, audit) {
  switch (action) {
    case 'update_feature': {
      const f = await featureRow(b.key)
      const patch = {}
      for (const k of ['name', 'description', 'is_public', 'accepting_new', 'past_due_grace_days', 'sort_order']) {
        if (b[k] !== undefined) patch[k] = b[k]
      }
      if (patch.accepting_new === true) {
        await assertModeMatchesDb()
        const readiness = await billingReadiness(f.key)
        if (!readiness.ready) {
          const missing = readiness.checks.filter((c) => !c.ok).map((c) => c.label)
          throw new BillingError(409, `新規受付を開始できません。未完了: ${missing.join('、')}`)
        }
      }
      if (patch.past_due_grace_days !== undefined && !(Number.isInteger(patch.past_due_grace_days) && patch.past_due_grace_days >= 0 && patch.past_due_grace_days <= 14)) {
        throw new BillingError(400, '猶予日数は0〜14日で指定してください(有料機能利用規約で最大14日間と定めているため)')
      }
      await sbOrThrow(`/rest/v1/paid_features?key=eq.${f.key}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { ...patch, updated_at: new Date().toISOString() } })
      await audit({ action, feature_key: f.key, before_value: f, after_value: patch })
      return { ok: true }
    }
    case 'set_service_enabled': {
      const f = await featureRow(b.key)
      await sbOrThrow(`/rest/v1/paid_features?key=eq.${f.key}`, {
        method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { service_enabled: !!b.service_enabled, updated_at: new Date().toISOString() },
      })
      await audit({ action, feature_key: f.key, before_value: { service_enabled: f.service_enabled }, after_value: { service_enabled: !!b.service_enabled } })
      return { ok: true }
    }
    case 'create_price': {
      // Stripeに新しいPriceを作り、新規契約にだけ使う。既存契約の金額は変わらない
      const mode = await assertModeMatchesDb()
      const f = await featureRow(b.key)
      const amount = Number(b.unit_amount)
      if (!Number.isInteger(amount) || amount < 50 || amount > 100000) throw new BillingError(400, '料金は50〜100,000円の整数で指定してください')
      if (!/^[0-9a-f-]{36}$/i.test(b.requestId || '')) throw new BillingError(400, 'requestId が必要です')
      const existing = await sbOrThrow(`/rest/v1/feature_prices?select=stripe_product_id&feature_key=eq.${f.key}&mode=eq.${mode}&limit=1`)
      let productId = existing?.[0]?.stripe_product_id
      // 商品の説明はStripe Checkoutの注文内容(申し込むボタンより上)に表示される。定期契約であることと条件をここに書く
      const description = `月額${amount.toLocaleString('ja-JP')}円(税込)・1か月ごとの自動更新(解約するまで継続)。1年間継続した場合の目安: ${(amount * 12).toLocaleString('ja-JP')}円(年額契約の料金ではありません)。無料期間はありません。`
      if (!productId) {
        const product = await stripe('POST', '/products', { name: f.name, description, metadata: { feature_key: f.key } }, { idempotencyKey: `product-${mode}-${f.key}` })
        productId = product.id
      } else {
        await stripe('POST', `/products/${productId}`, { description })
      }
      const price = await stripe(
        'POST',
        '/prices',
        {
          product: productId, currency: 'jpy', unit_amount: amount, tax_behavior: 'inclusive',
          recurring: { interval: 'month' }, metadata: { feature_key: f.key }, nickname: `${f.name} 月額${amount}円(税込)`,
        },
        { idempotencyKey: `price-${b.requestId}` }
      )
      // Stripeでの作成後にDBへの保存が失敗した場合は「Stripeの料金を取り込む」(reconcile_prices)で復旧できる
      await sbOrThrow(`/rest/v1/feature_prices?feature_key=eq.${f.key}&mode=eq.${mode}&is_current=eq.true`, {
        method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { is_current: false },
      })
      const ins = await sb('/rest/v1/feature_prices', {
        method: 'POST', headers: { prefer: 'return=minimal' },
        body: [{ feature_key: f.key, mode, stripe_product_id: productId, stripe_price_id: price.id, unit_amount: amount, is_current: true }],
      })
      if (!ins.ok && ins.status !== 409) throw new Error(`feature_prices insert failed ${ins.status}`)
      if (ins.status === 409) {
        await sbOrThrow(`/rest/v1/feature_prices?stripe_price_id=eq.${price.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { is_current: true, archived_at: null } })
      }
      await sbOrThrow(`/rest/v1/paid_features?key=eq.${f.key}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { price_jpy: amount, updated_at: new Date().toISOString() } })
      await audit({ action, feature_key: f.key, before_value: { price_jpy: f.price_jpy }, after_value: { price_jpy: amount, stripe_price_id: price.id, mode } })
      return { ok: true, stripe_price_id: price.id }
    }
    case 'reconcile_prices': {
      // Stripeにあるのに、DBに無い料金(作成後の保存失敗など)を取り込む。取り込んだ料金は「現在の料金」にはしない
      const mode = await assertModeMatchesDb()
      const list = await stripe('GET', '/prices', { limit: 100, active: 'true', expand: ['data.product'] })
      const known = new Set((await sbOrThrow(`/rest/v1/feature_prices?select=stripe_price_id&mode=eq.${mode}`)).map((p) => p.stripe_price_id))
      const added = []
      for (const p of list.data ?? []) {
        const key = p.metadata?.feature_key
        if (!key || known.has(p.id) || p.currency !== 'jpy' || p.recurring?.interval !== 'month') continue
        await featureRow(key)
        await sbOrThrow('/rest/v1/feature_prices', {
          method: 'POST', headers: { prefer: 'return=minimal' },
          body: [{ feature_key: key, mode, stripe_product_id: typeof p.product === 'string' ? p.product : p.product.id, stripe_price_id: p.id, unit_amount: p.unit_amount, is_current: false }],
        })
        added.push(p.id)
      }
      await audit({ action, after_value: { added } })
      return { ok: true, added }
    }
    case 'set_current_price': {
      const mode = await assertModeMatchesDb()
      const rows = await sbOrThrow(`/rest/v1/feature_prices?select=*&stripe_price_id=eq.${encodeURIComponent(b.stripe_price_id || '')}&mode=eq.${mode}`)
      const p = rows?.[0]
      if (!p) throw new BillingError(404, '料金が見つかりません')
      await sbOrThrow(`/rest/v1/feature_prices?feature_key=eq.${p.feature_key}&mode=eq.${mode}&is_current=eq.true`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { is_current: false } })
      await sbOrThrow(`/rest/v1/feature_prices?id=eq.${p.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { is_current: true, archived_at: null } })
      await sbOrThrow(`/rest/v1/paid_features?key=eq.${p.feature_key}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { price_jpy: p.unit_amount, updated_at: new Date().toISOString() } })
      await audit({ action, feature_key: p.feature_key, after_value: { stripe_price_id: p.stripe_price_id, unit_amount: p.unit_amount } })
      return { ok: true }
    }
    case 'grant': {
      const team = await teamInfo(b.team_id)
      const f = await featureRow(b.feature_key)
      if (!['developer', 'complimentary'].includes(b.grant_type)) throw new BillingError(400, '無料開放の種類が正しくありません')
      const startsAt = parseDate(b.starts_at, '開始') ?? new Date().toISOString()
      const expiresAt = parseDate(b.expires_at, '終了')
      if (expiresAt && new Date(expiresAt) <= new Date(startsAt)) throw new BillingError(400, '終了日時は開始日時より後にしてください')
      const r = await sb('/rest/v1/team_feature_grants', {
        method: 'POST', headers: { prefer: 'return=representation' },
        body: [{ team_id: team.id, feature_key: f.key, grant_type: b.grant_type, starts_at: startsAt, expires_at: expiresAt, reason: b.reason }],
      })
      if (r.status === 409) throw new BillingError(409, 'このチームには同じ種類の有効な無料開放が既にあります。期限の変更をご利用ください')
      if (!r.ok) throw new Error(`grant insert failed ${r.status}`)
      await audit({ action: b.grant_type === 'developer' ? 'grant_developer' : 'grant_complimentary', target_team_id: team.id, target_team_name: team.name, feature_key: f.key, after_value: r.data[0] })
      return { ok: true, grant: r.data[0] }
    }
    case 'update_grant_expiry': {
      if (!UUID.test(b.grant_id || '')) throw new BillingError(400, 'grant_id が正しくありません')
      const rows = await sbOrThrow(`/rest/v1/team_feature_grants?select=*&id=eq.${b.grant_id}`)
      const g = rows?.[0]
      if (!g || g.revoked_at) throw new BillingError(404, '有効な無料開放が見つかりません')
      const expiresAt = parseDate(b.expires_at, '終了')
      if (expiresAt && new Date(expiresAt) <= new Date(g.starts_at)) throw new BillingError(400, '終了日時は開始日時より後にしてください')
      await sbOrThrow(`/rest/v1/team_feature_grants?id=eq.${g.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { expires_at: expiresAt, updated_at: new Date().toISOString() } })
      const team = await teamInfo(g.team_id)
      await audit({ action, target_team_id: g.team_id, target_team_name: team.name, feature_key: g.feature_key, before_value: { expires_at: g.expires_at }, after_value: { expires_at: expiresAt } })
      return { ok: true }
    }
    case 'revoke_grant': {
      if (!UUID.test(b.grant_id || '')) throw new BillingError(400, 'grant_id が正しくありません')
      const rows = await sbOrThrow(`/rest/v1/team_feature_grants?select=*&id=eq.${b.grant_id}`)
      const g = rows?.[0]
      if (!g || g.revoked_at) throw new BillingError(404, '有効な無料開放が見つかりません')
      await sbOrThrow(`/rest/v1/team_feature_grants?id=eq.${g.id}`, {
        method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { revoked_at: new Date().toISOString(), revoked_reason: b.reason, updated_at: new Date().toISOString() },
      })
      const team = await teamInfo(g.team_id).catch(() => ({ name: null }))
      await audit({ action: g.grant_type === 'developer' ? 'revoke_developer' : 'revoke_complimentary', target_team_id: g.team_id, target_team_name: team.name, feature_key: g.feature_key, before_value: g })
      return { ok: true }
    }
    case 'resync_subscription': {
      const mode = await assertModeMatchesDb()
      const rows = await sbOrThrow(`/rest/v1/team_subscriptions?select=stripe_subscription_id,team_id,feature_key&id=eq.${b.subscription_id}`)
      if (!rows?.[0]) throw new BillingError(404, '契約が見つかりません')
      const r = await syncSubscription(rows[0].stripe_subscription_id, mode)
      const invoices = await stripe('GET', '/invoices', { subscription: rows[0].stripe_subscription_id, limit: 24 })
      for (const inv of invoices.data ?? []) await syncInvoice(inv.id, mode)
      await audit({ action, target_team_id: rows[0].team_id, feature_key: rows[0].feature_key, after_value: { result: r.result, status: r.subscription.status, invoices: invoices.data?.length ?? 0 } })
      return { ok: true, result: r.result, status: r.subscription.status }
    }
    case 'reprocess_event': {
      // 失敗したWebhookイベントをStripeから取り直して処理し直す
      const mode = await assertModeMatchesDb()
      const event = await stripe('GET', `/events/${encodeURIComponent(b.event_id || '')}`)
      const status = await processStripeEvent(event, mode)
      await sb('/rest/v1/rpc/billing_finish_webhook_event', { method: 'POST', body: { p_id: event.id, p_status: status, p_error: null } })
      await audit({ action, after_value: { event_id: event.id, type: event.type, status } })
      return { ok: true, status }
    }
    case 'sync_fees': {
      // Stripe Billing等の手数料(請求書に紐づかない手数料)を残高取引から取り込む
      const mode = await assertModeMatchesDb()
      const days = Math.min(400, Math.max(1, Number(b.days) || 90))
      const since = Math.floor(Date.now() / 1000) - days * 86400
      let startingAfter
      let imported = 0
      for (let page = 0; page < 50; page++) {
        const list = await stripe('GET', '/balance_transactions', { type: 'stripe_fee', limit: 100, created: { gte: since }, starting_after: startingAfter })
        const rows = (list.data ?? []).map((t) => ({
          stripe_balance_transaction_id: t.id,
          mode,
          category: /billing/i.test(t.description ?? '') ? 'billing' : 'other',
          description: t.description,
          amount: Math.abs(t.amount),
          occurred_at: new Date(t.created * 1000).toISOString(),
        }))
        if (rows.length) {
          await sbOrThrow('/rest/v1/billing_fee_records?on_conflict=stripe_balance_transaction_id', {
            method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: rows,
          })
          imported += rows.length
        }
        if (!list.has_more) break
        startingAfter = list.data[list.data.length - 1].id
      }
      await audit({ action, after_value: { days, imported } })
      return { ok: true, imported }
    }
    case 'set_test_team': {
      // 開発・テスト専用チームの指定・解除(無料開放とは別。利用状況の集計から除外するかどうかに使う)
      const team = await teamInfo(b.team_id)
      const before = (await sbOrThrow(`/rest/v1/team_attributes?select=*&team_id=eq.${team.id}`))?.[0] ?? null
      await sbOrThrow('/rest/v1/team_attributes?on_conflict=team_id', {
        method: 'POST',
        headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
        body: [{ team_id: team.id, is_test_team: !!b.is_test_team, note: b.note ?? before?.note ?? null, updated_at: new Date().toISOString() }],
      })
      await audit({
        action: b.is_test_team ? 'set_test_team' : 'unset_test_team',
        target_team_id: team.id,
        target_team_name: team.name,
        before_value: before ? { is_test_team: before.is_test_team } : { is_test_team: false },
        after_value: { is_test_team: !!b.is_test_team },
      })
      return { ok: true }
    }
    case 'reassign_owner': {
      // 契約者の引き継ぎ(本人確認は運営者が問い合わせ等で行ったうえで実施する)
      if (!UUID.test(b.subscription_id || '') || !UUID.test(b.new_owner_user_id || '')) throw new BillingError(400, '指定が正しくありません')
      const rows = await sbOrThrow(`/rest/v1/team_subscriptions?select=*&id=eq.${b.subscription_id}`)
      const s = rows?.[0]
      if (!s) throw new BillingError(404, '契約が見つかりません')
      await sbOrThrow(`/rest/v1/team_subscriptions?id=eq.${s.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { owner_user_id: b.new_owner_user_id, updated_at: new Date().toISOString() } })
      await audit({ action, target_team_id: s.team_id, feature_key: s.feature_key, before_value: { owner_user_id: s.owner_user_id }, after_value: { owner_user_id: b.new_owner_user_id } })
      return { ok: true }
    }
    default:
      throw new BillingError(400, 'unknown action')
  }
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store')
  const cookies = parseCookies(req)
  if (!verifyAdminSessionCookieValue(cookies[ADMIN_SESSION_COOKIE])) {
    res.status(401).json({ error: 'unauthorized' })
    return
  }
  let actor, action, b
  try {
    if (req.method === 'GET') {
      const views = { features: viewFeatures, contracts: viewContracts, contract: viewContract, revenue: viewRevenue, teams: viewTeams, webhooks: viewWebhooks, audit: viewAudit, pro_requests: viewProRequests }
      const fn = views[req.query?.view]
      if (!fn) throw new BillingError(400, 'unknown view')
      // 037が未適用のDB(本番の現状など)では「未設定」として返す
      try {
        res.status(200).json(await fn(req.query ?? {}))
      } catch (err) {
        if (/paid_features|team_subscriptions|billing_|does not exist|schema cache/i.test(String(err?.message))) {
          res.status(200).json({ notMigrated: true })
          return
        }
        throw err
      }
      return
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'method not allowed' })
      return
    }
    if (!isSameOriginAdminRequest(req)) throw new BillingError(403, '不正な要求です(CSRF対策により拒否しました)')
    // 本番DBにつながったPreviewでも、無料開放・テスト専用の指定などの利用権限の操作はできる(Tokyo Cometsでの検証のため)。
    // Stripeに関わる操作は、キーのモード(テスト)と本番DBの設定(live)の不一致で必ず拒否される(assertModeMatchesDb)。
    // Previewからの操作は操作履歴に「admin(preview)」として残す
    actor = isPreviewOnProductionDb() ? 'admin(preview)' : 'admin'
    action = req.query?.action
    b = body(req)
    if (typeof b.reason !== 'string' || b.reason.trim().length < 2) throw new BillingError(400, '操作の理由を入力してください')
    if (ELEVATED_ACTIONS.has(action) && !verifyElevatedCookieValue(cookies[ADMIN_ELEVATED_COOKIE])) {
      res.status(403).json({ error: 'この操作の前に、パスワードの再入力が必要です', code: 'reauth_required' })
      return
    }
    // 更新APIの回数制限(直近1分の操作履歴の件数で判定)
    const since = new Date(Date.now() - 60 * 1000).toISOString()
    const recentCount = await sbCount('admin_audit_logs', `created_at=gte.${since}&actor=like.admin*`)
    if (recentCount >= WRITE_LIMIT_PER_MIN) throw new BillingError(429, '短時間に操作が集中しています。1分ほど待ってから再度お試しください', 'rate_limited')
    const ipHash = hashIpForAdmin(getClientIp(req))
    const audit = (entry) => writeAuditLog({ ...entry, actor, reason: b.reason.trim(), actor_ip_hash: ipHash })
    res.status(200).json(await doAction(action, b, audit))
  } catch (err) {
    // 失敗した更新操作も操作履歴に残す。保存するのは参照ID・HTTPステータス・エラーの種類だけで、
    // 例外の本文(DBの応答など)は保存しない。詳細はサーバーのログに参照IDつきで出力する
    const ref = randomUUID().slice(0, 8)
    const known = err instanceof BillingError
    if (!known) console.error(`管理操作でエラーが発生しました(参照ID: ${ref})`, err)
    if (req.method === 'POST' && KNOWN_ACTIONS.has(action) && err?.code !== 'rate_limited') {
      await writeAuditLog({
        actor: actor ?? 'admin',
        action,
        result: 'error',
        target_team_id: UUID.test(b?.team_id || '') ? b.team_id : null,
        feature_key: /^[a-z_]{1,40}$/.test(b?.feature_key || b?.key || '') ? b.feature_key || b.key : null,
        reason: typeof b?.reason === 'string' ? b.reason.trim().slice(0, 500) : null,
        after_value: { error_ref: ref, status: known ? err.status : 500, code: known ? err.code ?? null : 'internal' },
        actor_ip_hash: hashIpForAdmin(getClientIp(req)),
      }).catch((e) => console.error(`操作履歴(失敗)の記録に失敗しました(参照ID: ${ref})`, e?.message))
    }
    if (known) {
      res.status(err.status).json({ error: err.message, code: err.code, ref })
    } else {
      res.status(500).json({ error: '処理中にエラーが発生しました。時間をおいて再度お試しください', ref })
    }
  }
}
