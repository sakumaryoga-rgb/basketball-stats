// 有料拡張機能(Stripe)のサーバー側共通処理。api/billing.js・api/stripe-webhook.js・api/admin/billing.js から使う。
//
// ・Stripeのシークレットキー(STRIPE_SECRET_KEY)・Webhook署名シークレット(STRIPE_WEBHOOK_SECRET)・
//   Supabaseのservice_roleキーはサーバーの環境変数にだけ置き、レスポンスには一切含めない。
// ・テスト/本番の区別はシークレットキーの種類(sk_test_ / sk_live_)で決め、DBのbilling_settings.entitlement_modeと
//   一致しない場合は処理しない(本番DBにテストの契約を、開発DBに本番の契約を書かない)。
// ・Preview(VERCEL_ENV=preview)は既定で本番DBにつながっているため、BILLING_PREVIEW_DB=dev が設定されていない限り
//   課金関連の書き込みを拒否する(本番データを書き換えない)。
// ・Stripe SDKは使わず、REST APIをfetchで呼ぶ(依存パッケージを増やさない)。APIのバージョンは固定する。

import { createHmac, timingSafeEqual } from 'node:crypto'

export const STRIPE_API_VERSION = '2024-06-20'
// 有料機能の利用規約の版(申し込み時に同意を記録する)。画面と同じ定義(src/lib/legal.js)を使う
export { PAID_TERMS_VERSION, PRIVACY_VERSION } from '../../src/lib/legal.js'

export class BillingError extends Error {
  constructor(status, message, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

// --- 環境 ---

export function stripeMode() {
  const key = process.env.STRIPE_SECRET_KEY || ''
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live'
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test'
  return null
}

export function isPreviewOnProductionDb() {
  return process.env.VERCEL_ENV === 'preview' && process.env.BILLING_PREVIEW_DB !== 'dev'
}

// 課金関連の書き込み(DB・Stripe)をしてよい環境か
export function assertBillingWritable() {
  if (isPreviewOnProductionDb()) {
    throw new BillingError(403, 'Previewは本番のデータベースにつながっているため、課金関連の変更はできません', 'preview_readonly')
  }
}

export function appOrigin(req) {
  const proto = req.headers['x-forwarded-proto'] || 'https'
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`
}

// --- Supabase(service_role)。エラーでも例外にせず status を返す ---

export async function sb(path, { method = 'GET', headers = {}, body } = {}) {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const response = await fetch(`${process.env.VITE_SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      'content-type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { ok: response.ok, status: response.status, data }
}

export async function sbOrThrow(path, opts) {
  const r = await sb(path, opts)
  if (!r.ok) throw new Error(`Supabase API error ${r.status}: ${typeof r.data === 'string' ? r.data : JSON.stringify(r.data)}`)
  return r.data
}

// 件数だけを数える(content-rangeヘッダーから取得)
export async function sbCount(table, query = '') {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const response = await fetch(`${process.env.VITE_SUPABASE_URL}/rest/v1/${table}?select=*${query ? `&${query}` : ''}`, {
    method: 'HEAD',
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, prefer: 'count=exact', range: '0-0' },
  })
  if (!response.ok && response.status !== 206) throw new Error(`Supabase count error ${response.status}`)
  return Number(response.headers.get('content-range')?.split('/')[1] ?? 0)
}

export async function sbRpc(fn, args) {
  return sbOrThrow(`/rest/v1/rpc/${fn}`, { method: 'POST', body: args })
}

// PostgRESTは1回の取得件数に上限があるため、上限に達したら続きを取得する
export async function sbSelectAll(table, query, pageSize = 1000) {
  const rows = []
  for (let page = 0; page < 200; page++) {
    const from = page * pageSize
    const data = await sbOrThrow(`/rest/v1/${table}?${query}`, {
      headers: { range: `${from}-${from + pageSize - 1}`, 'range-unit': 'items' },
    })
    rows.push(...(data ?? []))
    if (!data || data.length < pageSize) break
  }
  return rows
}

export async function billingSettings() {
  const rows = await sbOrThrow('/rest/v1/billing_settings?select=entitlement_mode&id=eq.true')
  return rows?.[0] ?? { entitlement_mode: 'live' }
}

// Stripeのキーの種類とDBの設定が一致することを確認する(テストと本番の混在を防ぐ)
export async function assertModeMatchesDb() {
  const mode = stripeMode()
  if (!mode) throw new BillingError(503, '決済の設定がまだ完了していません', 'stripe_not_configured')
  const settings = await billingSettings()
  if (settings.entitlement_mode !== mode) {
    throw new BillingError(
      503,
      `決済のモード(${mode})とデータベースの設定(${settings.entitlement_mode})が一致しないため処理を中止しました`,
      'mode_mismatch'
    )
  }
  return mode
}

// --- 利用者の確認(Supabaseのアクセストークン) ---

export async function verifyUser(req) {
  const auth = req.headers['authorization'] || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) throw new BillingError(401, 'ログイン情報を確認できませんでした。画面を再読み込みしてください', 'no_token')
  const response = await fetch(`${process.env.VITE_SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${token}` },
  })
  if (!response.ok) throw new BillingError(401, 'ログイン情報を確認できませんでした。画面を再読み込みしてください', 'bad_token')
  const user = await response.json()
  if (!user?.id) throw new BillingError(401, 'ログイン情報を確認できませんでした', 'bad_token')
  return user
}

// 契約者(有料機能を申し込む人)だけはメールアドレスの確認を必須にする。
// 端末を変えたりアプリを入れ直したりしても、確認済みのメールでログインし直せば契約を管理できるようにするため
export function assertVerifiedEmail(user) {
  if (!user?.email || !user?.email_confirmed_at) {
    throw new BillingError(409, '契約者のメールアドレスの確認が必要です。確認メールのリンクを開いてから、もう一度お試しください', 'email_required')
  }
  return user.email
}

export async function assertTeamMember(teamId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(teamId || '')) throw new BillingError(400, 'チームの指定が正しくありません', 'bad_team')
  const rows = await sbOrThrow(
    `/rest/v1/team_members?select=team_id&team_id=eq.${teamId}&user_id=eq.${userId}&limit=1`
  )
  if (!rows?.length) throw new BillingError(403, 'このチームのメンバーではありません', 'not_member')
}

// --- Stripe REST API ---

function formEncode(obj, prefix = '', out = []) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue
    const name = prefix ? `${prefix}[${key}]` : key
    if (Array.isArray(value)) {
      value.forEach((v, i) => {
        if (v !== null && typeof v === 'object') formEncode(v, `${name}[${i}]`, out)
        else out.push(`${encodeURIComponent(`${name}[${i}]`)}=${encodeURIComponent(v)}`)
      })
    } else if (typeof value === 'object') {
      formEncode(value, name, out)
    } else {
      out.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    }
  }
  return out
}

export async function stripe(method, path, params, { idempotencyKey } = {}) {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new BillingError(503, '決済の設定がまだ完了していません', 'stripe_not_configured')
  let url = `https://api.stripe.com/v1${path}`
  const init = {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      'stripe-version': STRIPE_API_VERSION,
    },
  }
  if (params && method === 'GET') {
    url += `?${formEncode(params).join('&')}`
  } else if (params) {
    init.headers['content-type'] = 'application/x-www-form-urlencoded'
    init.body = formEncode(params).join('&')
  }
  if (idempotencyKey) init.headers['idempotency-key'] = idempotencyKey
  const response = await fetch(url, init)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const err = new BillingError(response.status >= 500 ? 502 : 400, data?.error?.message || `Stripe API error ${response.status}`, 'stripe_error')
    err.stripe = data?.error
    throw err
  }
  return data
}

export function stripeDashboardUrl(mode, kind, id) {
  return `https://dashboard.stripe.com/${mode === 'test' ? 'test/' : ''}${kind}/${id}`
}

// --- Webhookの署名検証(加工前のリクエスト本文で検証する) ---

export function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300) {
  if (!secret) throw new BillingError(503, 'webhook secret not configured', 'no_secret')
  if (!header) throw new BillingError(400, 'missing signature', 'bad_signature')
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=')
      return [p.slice(0, i), p.slice(i + 1)]
    })
  )
  const signatures = header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .map((p) => p.slice(3))
  const timestamp = Number(parts.t)
  if (!timestamp || signatures.length === 0) throw new BillingError(400, 'bad signature header', 'bad_signature')
  if (Math.abs(Date.now() / 1000 - timestamp) > toleranceSec) throw new BillingError(400, 'signature too old', 'bad_signature')
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest()
  const ok = signatures.some((sig) => {
    const buf = Buffer.from(sig, 'hex')
    return buf.length === expected.length && timingSafeEqual(buf, expected)
  })
  if (!ok) throw new BillingError(400, 'signature mismatch', 'bad_signature')
}

export async function readRawBody(req) {
  if (typeof req.body === 'string') return req.body
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8')
  const chunks = []
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  return Buffer.concat(chunks).toString('utf8')
}

// --- Stripeの契約・請求をDBへ反映する(常にStripeから最新の状態を取得して保存する) ---

const iso = (unix) => (unix ? new Date(unix * 1000).toISOString() : null)

async function knownPrice(mode, priceId) {
  const rows = await sbOrThrow(
    `/rest/v1/feature_prices?select=feature_key,unit_amount&mode=eq.${mode}&stripe_price_id=eq.${encodeURIComponent(priceId)}`
  )
  return rows?.[0] ?? null
}

// 契約をStripeから取り直してDBへ保存する。戻り値: { result, subscription }
//   result: 'ok' | 'stale' | 'duplicate'
export async function syncSubscription(subscriptionId, mode) {
  const fetchedAt = new Date().toISOString()
  const sub = await stripe('GET', `/subscriptions/${subscriptionId}`)
  if (sub.livemode !== (mode === 'live')) throw new Error(`subscription ${subscriptionId} mode mismatch`)
  const item = sub.items?.data?.[0]
  const priceId = item?.price?.id
  const meta = sub.metadata || {}
  // 対象チーム・機能・Price IDを照合する。知らないPriceやメタデータのない契約は利用権限にしない
  const price = priceId ? await knownPrice(mode, priceId) : null
  if (!price) throw new Error(`unknown price ${priceId} for subscription ${subscriptionId}`)
  if (!meta.team_id || meta.feature_key !== price.feature_key) {
    throw new Error(`subscription ${subscriptionId} metadata does not match price (team=${meta.team_id}, feature=${meta.feature_key})`)
  }
  const payload = {
    mode,
    team_id: meta.team_id,
    feature_key: price.feature_key,
    owner_user_id: meta.owner_user_id || null,
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id,
    stripe_subscription_id: sub.id,
    stripe_price_id: priceId,
    unit_amount: item.price.unit_amount ?? price.unit_amount,
    status: sub.status,
    current_period_start: iso(sub.current_period_start),
    current_period_end: iso(sub.current_period_end),
    cancel_at_period_end: !!sub.cancel_at_period_end,
    cancel_at: iso(sub.cancel_at),
    canceled_at: iso(sub.canceled_at),
    ended_at: iso(sub.ended_at),
    started_at: iso(sub.start_date),
    fetched_at: fetchedAt,
  }
  const result = await sbRpc('billing_upsert_subscription', { p: payload })
  // 二重契約: 後から作られた契約をStripe側ですぐに解約する(請求を続けない)。返金は管理画面からStripeで個別に行う
  if (result === 'duplicate' && !['canceled', 'incomplete_expired'].includes(sub.status)) {
    await stripe('DELETE', `/subscriptions/${sub.id}`, null, { idempotencyKey: `dup-cancel-${sub.id}` })
    await writeAuditLog({
      action: 'auto_cancel_duplicate_subscription',
      target_team_id: meta.team_id,
      feature_key: price.feature_key,
      after_value: { stripe_subscription_id: sub.id },
      reason: '同じチーム・機能に有効な契約が既にあったため自動で解約(返金はStripeの管理画面で個別に対応)',
      actor: 'system',
    })
  }
  return { result, subscription: payload }
}

// 請求書をStripeから取り直して決済実績を保存する(手数料はStripeの残高取引の実績値)
export async function syncInvoice(invoiceId, mode) {
  const inv = await stripe('GET', `/invoices/${invoiceId}`, { expand: ['charge.balance_transaction'] })
  if (inv.livemode !== (mode === 'live')) throw new Error(`invoice ${invoiceId} mode mismatch`)
  const subId = typeof inv.subscription === 'string' ? inv.subscription : inv.subscription?.id
  let teamId = inv.subscription_details?.metadata?.team_id || null
  let featureKey = inv.subscription_details?.metadata?.feature_key || null
  if ((!teamId || !featureKey) && subId) {
    const rows = await sbOrThrow(`/rest/v1/team_subscriptions?select=team_id,feature_key&stripe_subscription_id=eq.${subId}`)
    teamId = teamId || rows?.[0]?.team_id || null
    featureKey = featureKey || rows?.[0]?.feature_key || null
  }
  const charge = inv.charge && typeof inv.charge === 'object' ? inv.charge : null
  const bt = charge?.balance_transaction && typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null
  const row = {
    mode,
    stripe_invoice_id: inv.id,
    stripe_charge_id: charge?.id ?? (typeof inv.charge === 'string' ? inv.charge : null),
    stripe_subscription_id: subId,
    team_id: teamId,
    feature_key: featureKey,
    status: inv.status === 'open' && inv.attempt_count > 0 && !inv.paid ? 'payment_failed' : inv.status,
    amount_paid: inv.amount_paid ?? 0,
    currency: inv.currency,
    paid_at: iso(inv.status_transitions?.paid_at),
    period_start: iso(inv.lines?.data?.[0]?.period?.start ?? inv.period_start),
    period_end: iso(inv.lines?.data?.[0]?.period?.end ?? inv.period_end),
    payments_fee: bt ? bt.fee : null,
    refunded_amount: charge?.amount_refunded ?? 0,
    fee_synced_at: bt ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }
  await sbOrThrow('/rest/v1/billing_payments?on_conflict=stripe_invoice_id', {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: [row],
  })
  return row
}

// 返金をStripeから取り直して保存する
export async function syncCharge(chargeId, mode) {
  const charge = await stripe('GET', `/charges/${chargeId}`, { expand: ['refunds'] })
  if (charge.livemode !== (mode === 'live')) throw new Error(`charge ${chargeId} mode mismatch`)
  const refunds = (charge.refunds?.data ?? []).map((r) => ({
    stripe_refund_id: r.id,
    mode,
    stripe_charge_id: charge.id,
    stripe_invoice_id: typeof charge.invoice === 'string' ? charge.invoice : charge.invoice?.id ?? null,
    amount: r.amount,
    status: r.status,
    refunded_at: iso(r.created),
  }))
  if (refunds.length) {
    await sbOrThrow('/rest/v1/billing_refunds?on_conflict=stripe_refund_id', {
      method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: refunds,
    })
  }
  await sbOrThrow(`/rest/v1/billing_payments?stripe_charge_id=eq.${charge.id}`, {
    method: 'PATCH',
    headers: { prefer: 'return=minimal' },
    body: { refunded_amount: charge.amount_refunded ?? 0, updated_at: new Date().toISOString() },
  })
}

// --- 管理者操作の履歴 ---

export async function writeAuditLog(entry) {
  await sbOrThrow('/rest/v1/admin_audit_logs', {
    method: 'POST',
    headers: { prefer: 'return=minimal' },
    body: [{ actor: 'admin', result: 'ok', ...entry }],
  })
}

export function sendError(res, err) {
  if (err instanceof BillingError) {
    res.status(err.status).json({ error: err.message, code: err.code })
    return
  }
  console.error('課金処理でエラーが発生しました', err)
  res.status(500).json({ error: '処理中にエラーが発生しました。時間をおいて再度お試しください' })
}
