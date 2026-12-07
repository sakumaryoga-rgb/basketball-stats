// サーバーAPI(申し込み・Webhook・管理)の結合テスト。
// ローカルのPostgreSQL+PostgREST(Supabase相当)と、Stripe APIの代わりのフェイクに対して実際のハンドラーを実行する。
import { createHmac, randomUUID } from 'node:crypto'

import { fileURLToPath } from 'node:url'
import { PAID_TERMS_VERSION, PRIVACY_VERSION } from '../../src/lib/legal.js'
const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '')
const JWT_SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const WEBHOOK_SECRET = 'whsec_test_local'
const SUPA = 'http://supabase.local'
const REST = 'http://127.0.0.1:3901'

const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url')
function jwt(payload) {
  const head = b64u({ alg: 'HS256', typ: 'JWT' })
  const body = b64u({ exp: Math.floor(Date.now() / 1000) + 3600, ...payload })
  const sig = createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64url')
  return `${head}.${body}.${sig}`
}
const SERVICE = jwt({ role: 'service_role' })
const U = {
  U1: '00000000-0000-0000-0000-0000000000a1', // チームAのメンバー
  U2: '00000000-0000-0000-0000-0000000000b2', // チームBのメンバー(契約者)
  U4: '00000000-0000-0000-0000-0000000000d4', // チームBのメンバー(契約者ではない)
}
const userToken = (id, email = `${id.slice(-2)}@example.com`, confirmed = true) => jwt({ role: 'authenticated', sub: id, email, email_confirmed: confirmed })
const A = 'aaaaaaaa-0000-0000-0000-000000000000'
const B = 'bbbbbbbb-0000-0000-0000-000000000000'

process.env.VITE_SUPABASE_URL = SUPA
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE
process.env.STRIPE_SECRET_KEY = 'sk_test_local'
process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
process.env.ADMIN_STATS_SECRET = 'admin-pass'
delete process.env.VERCEL_ENV

// ---------------- フェイクStripe ----------------
const st = { seq: 0, customers: {}, sessions: {}, subs: {}, invoices: {}, charges: {}, products: {}, prices: {}, events: {}, idem: {}, deleted: [] }
const nid = (p) => `${p}_${++st.seq}`
function parseForm(body) {
  const out = {}
  for (const pair of (body || '').split('&').filter(Boolean)) {
    const [k, v] = pair.split('=').map(decodeURIComponent)
    const keys = k.replace(/\]/g, '').split('[')
    let o = out
    keys.forEach((key, i) => {
      if (i === keys.length - 1) o[key] = v
      else o = o[key] ??= {}
    })
  }
  return out
}
const now = () => Math.floor(Date.now() / 1000)
function stripeHandle(method, path, form, query) {
  let m
  if (method === 'POST' && path === '/v1/customers') { const c = { id: nid('cus'), object: 'customer', ...form }; st.customers[c.id] = c; return c }
  if (method === 'POST' && path === '/v1/products') { const p = { id: nid('prod'), name: form.name, description: form.description, metadata: form.metadata }; st.products[p.id] = p; return p }
  if (method === 'POST' && path.startsWith('/v1/products/')) { const p = st.products[path.split('/')[3]]; if (form.description) p.description = form.description; return p }
  if (method === 'POST' && path === '/v1/prices') {
    const p = { id: nid('price'), product: form.product, unit_amount: Number(form.unit_amount), currency: form.currency, recurring: { interval: 'month' }, metadata: form.metadata, active: true }
    st.prices[p.id] = p; return p
  }
  if (method === 'GET' && path === '/v1/prices') return { data: Object.values(st.prices), has_more: false }
  if (method === 'POST' && path === '/v1/checkout/sessions') {
    const s = { id: nid('cs'), url: `https://checkout.stripe.test/${st.seq}`, expires_at: Number(form.expires_at), form, status: 'open' }
    st.sessions[s.id] = s; return s
  }
  if (method === 'POST' && path === '/v1/billing_portal/sessions') return { id: nid('bps'), url: `https://billing.stripe.test/${form.customer}` }
  if ((m = path.match(/^\/v1\/subscriptions\/(.+)$/))) {
    const sub = st.subs[m[1]]
    if (!sub) return { __status: 404, error: { message: 'No such subscription' } }
    if (method === 'DELETE') { sub.status = 'canceled'; sub.canceled_at = now(); sub.ended_at = now(); st.deleted.push(sub.id); return sub }
    return sub
  }
  if ((m = path.match(/^\/v1\/invoices\/(.+)$/))) {
    const inv = st.invoices[m[1]]
    const charge = inv.charge ? { ...st.charges[inv.charge], balance_transaction: st.charges[inv.charge].bt } : null
    return { ...inv, charge }
  }
  if (method === 'GET' && path === '/v1/invoices') return { data: Object.values(st.invoices).filter((i) => i.subscription === query.get('subscription')) }
  if ((m = path.match(/^\/v1\/charges\/(.+)$/))) { const c = st.charges[m[1]]; return { ...c, refunds: { data: c.refunds ?? [] } } }
  if ((m = path.match(/^\/v1\/events\/(.+)$/))) return st.events[m[1]]
  if (method === 'GET' && path === '/v1/balance_transactions') return { data: [{ id: 'txn_billing_1', amount: -14, description: 'Billing - Usage Fee (2026-12)', created: now() }], has_more: false }
  return { __status: 404, error: { message: `fake stripe: ${method} ${path}` } }
}

// ---------------- fetchの差し替え(Supabase → PostgREST、Stripe → フェイク) ----------------
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url)
  if (u.origin === SUPA) {
    if (u.pathname === '/auth/v1/user') {
      const token = (init.headers?.authorization || '').replace('Bearer ', '')
      try {
        const [h, b, s] = token.split('.')
        const ok = createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url') === s
        const p = JSON.parse(Buffer.from(b, 'base64url'))
        if (ok && p.sub) return new Response(JSON.stringify({ id: p.sub, email: p.email ?? null, email_confirmed_at: p.email_confirmed ? new Date().toISOString() : null }), { status: 200 })
      } catch {}
      return new Response('{}', { status: 401 })
    }
    return realFetch(REST + u.pathname.replace(/^\/rest\/v1/, '') + u.search, init)
  }
  if (u.host === 'api.stripe.com') {
    const key = init.headers?.['idempotency-key']
    if (key && st.idem[key]) return new Response(JSON.stringify(st.idem[key]), { status: 200 })
    const form = init.body ? parseForm(init.body) : {}
    const out = stripeHandle(init.method || 'GET', u.pathname, form, u.searchParams)
    const status = out?.__status ?? 200
    if (key && status === 200) st.idem[key] = out
    return new Response(JSON.stringify(out), { status })
  }
  return realFetch(url, init)
}

// ---------------- ハンドラー呼び出し ----------------
function mockRes() {
  const res = { statusCode: 200, headers: {}, body: null }
  res.status = (c) => ((res.statusCode = c), res)
  res.json = (b) => ((res.body = b), res)
  res.setHeader = (k, v) => (res.headers[k.toLowerCase()] = v)
  return res
}
async function call(handler, { method = 'POST', query = {}, body, headers = {}, raw } = {}) {
  const req = { method, query, headers: { host: 'app.test', 'x-forwarded-proto': 'https', ...headers }, body: raw ?? body }
  if (raw !== undefined) {
    req.body = undefined
    req[Symbol.asyncIterator] = async function* () { yield Buffer.from(raw) }
  }
  const res = mockRes()
  await handler(req, res)
  return res
}
const billing = (await import(`${REPO}/api/billing.js`)).default
const webhook = (await import(`${REPO}/api/stripe-webhook.js`)).default
const admin = (await import(`${REPO}/api/admin/billing.js`)).default
const adminShared = await import(`${REPO}/api/_lib/admin-shared.js`)

const adminCookie = `admin_session=${adminShared.createAdminSessionCookieValue().value}`
const elevated = `admin_elevated=${adminShared.createElevatedCookieValue().value}`
const adminHeaders = { cookie: `${adminCookie}; ${elevated}`, 'x-admin-request': '1', origin: 'https://app.test' }

async function rest(path, token = SERVICE, init = {}) {
  const r = await realFetch(REST + path, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers || {}) } })
  const t = await r.text()
  return { status: r.status, data: t ? JSON.parse(t) : null }
}
function signedEvent(type, object, id = nid('evt')) {
  const event = { id, object: 'event', type, livemode: false, created: now(), data: { object } }
  st.events[id] = event
  const raw = JSON.stringify(event)
  const t = now()
  const sig = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex')
  return { raw, headers: { 'stripe-signature': `t=${t},v1=${sig}` }, event }
}

const results = []
function check(label, cond, detail) {
  results.push(`${cond ? 'PASS' : 'FAIL'} | ${label}${cond ? '' : ` | ${JSON.stringify(detail)}`}`)
}

// チームBにU4もメンバーとして追加(契約者ではないメンバー)
await rest('/team_members', SERVICE, { method: 'POST', body: JSON.stringify([{ team_id: B, user_id: U.U4 }]) })
await realFetch(REST + '/rpc/x', {}).catch(() => {})

// 初期値は非公開(第1段階)。正式リリース相当として公開にしてから確認する
await rest('/paid_features?key=eq.schedule', SERVICE, { method: 'PATCH', body: JSON.stringify({ is_public: true }) })

// ===== 1. 管理: CSRF・再認証・料金作成・受付開始 =====
let r = await call(admin, { query: { action: 'create_price' }, headers: { cookie: adminCookie, origin: 'https://app.test' }, body: { key: 'schedule', unit_amount: 200, reason: 'test', requestId: randomUUID() } })
check('管理: 独自ヘッダーなしの更新はCSRF対策で拒否', r.statusCode === 403, r.body)
r = await call(admin, { query: { action: 'create_price' }, headers: { cookie: adminCookie, 'x-admin-request': '1', origin: 'https://evil.test' }, body: { key: 'schedule', unit_amount: 200, reason: 'test', requestId: randomUUID() } })
check('管理: 別オリジンからの更新は拒否', r.statusCode === 403, r.body)
r = await call(admin, { query: { action: 'create_price' }, headers: { cookie: adminCookie, 'x-admin-request': '1', origin: 'https://app.test' }, body: { key: 'schedule', unit_amount: 200, reason: 'test', requestId: randomUUID() } })
check('管理: 料金作成は再認証なしだと拒否', r.statusCode === 403 && r.body.code === 'reauth_required', r.body)
r = await call(admin, { query: { action: 'create_price' }, headers: adminHeaders, body: { key: 'schedule', unit_amount: 200, requestId: randomUUID() } })
check('管理: 理由なしの更新は拒否', r.statusCode === 400, r.body)
r = await call(admin, { query: { action: 'update_feature' }, headers: adminHeaders, body: { key: 'schedule', accepting_new: true, reason: '受付開始' } })
check('管理: 料金未登録では新規受付を開始できない', r.statusCode === 409, r.body)
const reqId = randomUUID()
r = await call(admin, { query: { action: 'create_price' }, headers: adminHeaders, body: { key: 'schedule', unit_amount: 200, reason: '初期料金', requestId: reqId } })
check('管理: 料金(Stripe Price)を作成', r.statusCode === 200 && r.body.stripe_price_id, r.body)
const priceId = r.body.stripe_price_id
r = await call(admin, { query: { action: 'create_price' }, headers: adminHeaders, body: { key: 'schedule', unit_amount: 200, reason: '同じ要求の再送', requestId: reqId } })
check('管理: 同じrequestIdの再送ではPriceが増えない(冪等)', r.body.stripe_price_id === priceId && Object.keys(st.prices).length === 1, { r: r.body, n: Object.keys(st.prices).length })
check('Stripe Checkoutの注文内容に表示される商品説明に、月額・自動更新・1年間の目安(年額契約ではない)・無料期間なしを記載', ['月額', '自動更新', '目安', '年額契約の料金ではありません', '無料期間はありません'].every((k) => Object.values(st.products)[0]?.description?.includes(k)), Object.values(st.products)[0])
r = await call(admin, { query: { action: 'update_feature' }, headers: adminHeaders, body: { key: 'schedule', accepting_new: true, reason: '受付開始' } })
check('管理: 料金があっても事業者情報・規約が未確定なら新規受付を開始できない', r.statusCode === 409 && /事業者情報/.test(r.body.error), r.body)
{
  const biz = await import(`${REPO}/src/lib/businessInfo.js`)
  const lg = await import(`${REPO}/src/lib/legal.js`)
  const launch = await import(`${REPO}/src/lib/billingLaunch.js`)
  const savedBiz = { ...biz.BUSINESS_INFO }
  Object.assign(biz.BUSINESS_INFO, { sellerName: 'テスト事業者', representative: 'テスト', email: 'test@example.com', disclosureProcessReady: true })
  lg.PAID_TERMS_STATUS.final = true
  lg.PRIVACY_PAID_SECTION_STATUS.final = true
  launch.BILLING_LAUNCH_CHECKS.contractorEmailVerified = true
  launch.BILLING_LAUNCH_CHECKS.supportedEnvironmentsVerified = true
  r = await call(admin, { query: { action: 'update_feature' }, headers: adminHeaders, body: { key: 'schedule', accepting_new: true, reason: '受付開始' } })
  check('管理: すべて準備できたら新規受付を開始できる', r.statusCode === 200, r.body)
  Object.assign(biz.BUSINESS_INFO, savedBiz)
  lg.PAID_TERMS_STATUS.final = false
  lg.PRIVACY_PAID_SECTION_STATUS.final = false
  launch.BILLING_LAUNCH_CHECKS.contractorEmailVerified = false
  launch.BILLING_LAUNCH_CHECKS.supportedEnvironmentsVerified = false
}

// ===== 2. 管理: 開発者無料開放 =====
r = await call(admin, { query: { action: 'grant' }, headers: adminHeaders, body: { team_id: A, feature_key: 'schedule', grant_type: 'developer', expires_at: null, reason: '開発者チーム' } })
check('管理: チームAに開発者無料開放を付与', r.statusCode === 200, r.body)
let ent = await rest(`/rpc/get_team_entitlements`, userToken(U.U1), { method: 'POST', body: JSON.stringify({ p_team_id: A }) })
check('チームAのメンバー: 利用可(developer・無期限)', ent.data?.[0]?.active === true && ent.data[0].source === 'developer' && ent.data[0].access_until === null, ent.data)
r = await call(admin, { query: { action: 'grant' }, headers: adminHeaders, body: { team_id: A, feature_key: 'schedule', grant_type: 'developer', reason: '重複' } })
check('管理: 同じ種類の有効な無料開放は重複して付与できない', r.statusCode === 409, r.body)
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U1)}` }, body: { teamId: A, featureKey: 'schedule', agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('無料開放中のチームは申し込めない', r.statusCode === 409 && r.body.code === 'already_active', r.body)

// ===== 2b. 新規受付の準備(事業者情報・規約の確定)とメール確認 =====
const bizInfo = await import(`${REPO}/src/lib/businessInfo.js`)
const legalMod = await import(`${REPO}/src/lib/legal.js`)
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('準備未完了(事業者情報・規約が未確定)のあいだは申し込みを拒否', r.statusCode === 409 && r.body.code === 'not_ready', r.body)
r = await call(admin, { method: 'GET', query: { view: 'features' }, headers: { cookie: adminCookie } })
check('管理: 準備状況の一覧で未完了の項目が分かる', r.body.readiness?.schedule?.ready === false && r.body.readiness.schedule.checks.find((c) => c.key === 'business_info').ok === false, r.body.readiness)
Object.assign(bizInfo.BUSINESS_INFO, { sellerName: 'テスト事業者', representative: 'テスト', email: 'test@example.com' })
legalMod.PAID_TERMS_STATUS.final = true
legalMod.PRIVACY_PAID_SECTION_STATUS.final = true
const launchMod = await import(`${REPO}/src/lib/billingLaunch.js`)
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('開示請求への対応体制・メール確認の動作確認が未完了なら申し込めない', r.statusCode === 409 && r.body.code === 'not_ready', r.body)
bizInfo.BUSINESS_INFO.disclosureProcessReady = true
launchMod.BILLING_LAUNCH_CHECKS.contractorEmailVerified = true
launchMod.BILLING_LAUNCH_CHECKS.supportedEnvironmentsVerified = true
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2, null, false)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('契約者のメールアドレスが未登録なら申し込めない', r.statusCode === 409 && r.body.code === 'email_required', r.body)
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2, 'b2@example.com', false)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('メールアドレスが未確認なら申し込めない', r.statusCode === 409 && r.body.code === 'email_required', r.body)
ent = await rest(`/rpc/get_team_entitlements`, userToken(U.U4, null, false), { method: 'POST', body: JSON.stringify({ p_team_id: B }) })
check('一般メンバーはメール登録なしで利用状況を確認できる', ent.status === 200 && Array.isArray(ent.data), ent)

// ===== 3. 申し込み(チームB) =====
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U1)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('チームBのメンバーでない人は申し込めない', r.statusCode === 403, r.body)
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2)}` }, body: { teamId: B, agreedTermsVersion: 'old', agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('最新の有料機能利用規約に同意していないと申し込めない', r.statusCode === 400 && r.body.code === 'terms_outdated', r.body)
r = await call(billing, { query: { action: 'checkout' }, headers: {}, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('ログイン情報なしでは申し込めない', r.statusCode === 401, r.body)
process.env.VERCEL_ENV = 'preview'
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('本番DBにつながったPreviewでは申し込みを拒否', r.statusCode === 403 && r.body.code === 'preview_readonly', r.body)
delete process.env.VERCEL_ENV
process.env.STRIPE_SECRET_KEY = 'sk_live_local'
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('本番キー × テスト用DBの組み合わせは拒否(モード不一致)', r.statusCode === 503 && r.body.code === 'mode_mismatch', r.body)
process.env.STRIPE_SECRET_KEY = 'sk_test_local'
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 180 } })
check('確認画面の料金が実際の料金と違う場合は申し込みを止める', r.statusCode === 409 && r.body.code === 'price_mismatch', r.body)
const [c1, c2] = await Promise.all([
  call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U2)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } }),
  call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U4)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } }),
])
const winner = c1.statusCode === 200 ? c1 : c2
const loser = c1.statusCode === 200 ? c2 : c1
check('2台から同時に申し込み: 1件だけ申し込み画面が作られる', winner.statusCode === 200 && loser.statusCode === 409 && Object.keys(st.sessions).length === 1, { c1: [c1.statusCode, c1.body], c2: [c2.statusCode, c2.body], sessions: Object.keys(st.sessions).length })
const ownerUser = c1.statusCode === 200 ? U.U2 : U.U4
const otherMember = ownerUser === U.U2 ? U.U4 : U.U2
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(ownerUser)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('同じ人がもう一度押すと同じ申し込み画面を返す', r.statusCode === 200 && r.body.url === winner.body.url && r.body.reused, r.body)
const session = Object.values(st.sessions)[0]
check('申し込み画面: チーム・機能・契約者のメタデータとPrice', session.form.metadata.team_id === B && session.form.subscription_data.metadata.owner_user_id === ownerUser && session.form.line_items['0'].price === priceId, session.form)
check('Stripeの顧客に確認済みの契約者メールアドレスを設定', Object.values(st.customers)[0]?.email?.endsWith('@example.com'), Object.values(st.customers)[0])
check('申し込み画面(Stripe Checkout): 対象チーム・月額・1年間の目安・自動更新・解約・返金を表示し、規約への同意が必須', ['対象チーム: TEAM B', '月額200円', '2,400円', '自動で更新', '解約', '返金'].every((k) => session.form.custom_text.submit.message.includes(k)) && session.form.consent_collection.terms_of_service === 'required' && session.form.custom_text.terms_of_service_acceptance.message.includes('/privacy-policy'), session.form.custom_text)
const checkoutRows = await rest(`/billing_checkout_sessions?select=*&team_id=eq.${B}`)
check('申し込みの同意した規約の版と日時を記録', checkoutRows.data[0].terms_version === PAID_TERMS_VERSION && checkoutRows.data[0].agreed_at, checkoutRows.data[0])
let del = await rest(`/teams?id=eq.${B}`, userToken(U.U2), { method: 'DELETE' })
check('申し込み手続き中のチームは削除できない(DB)', del.status >= 400 && /手続き中/.test(JSON.stringify(del.data)), del)

// ===== 4. 決済完了(Webhook) =====
const subId = 'sub_B1'
const custId = session.form.customer
st.subs[subId] = {
  id: subId, object: 'subscription', livemode: false, customer: custId, status: 'active', metadata: session.form.subscription_data.metadata,
  items: { data: [{ price: { id: priceId, unit_amount: 200 } }] }, current_period_start: now(), current_period_end: now() + 30 * 86400,
  cancel_at_period_end: false, cancel_at: null, canceled_at: null, ended_at: null, start_date: now(),
}
let ev = signedEvent('checkout.session.completed', { id: session.id, object: 'checkout.session', mode: 'subscription', client_reference_id: session.form.client_reference_id, subscription: subId, consent: { terms_of_service: 'accepted' } })
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
check('Webhook: 決済完了を受け付ける', r.statusCode === 200, r.body)
const consentRow = (await rest(`/billing_checkout_sessions?select=*&id=eq.${session.form.client_reference_id}`)).data?.[0]
check('同意記録: 規約・プライバシーポリシーの版、同意日時、Stripeでの同意が契約と結び付いて保存される', consentRow?.terms_version === PAID_TERMS_VERSION && consentRow?.privacy_version === PRIVACY_VERSION && consentRow?.agreed_at && consentRow?.stripe_subscription_id === subId && consentRow?.stripe_terms_consent === 'accepted', consentRow)
ent = await rest(`/rpc/get_team_entitlements`, userToken(otherMember), { method: 'POST', body: JSON.stringify({ p_team_id: B }) })
check('契約後: チームBの契約者以外のメンバーも利用可', ent.data?.[0]?.active === true && ent.data[0].source === 'subscription' && ent.data[0].is_owner === false, ent.data)
ent = await rest(`/rpc/get_team_entitlements`, userToken(ownerUser), { method: 'POST', body: JSON.stringify({ p_team_id: B }) })
check('契約後: 契約者にはis_owner=true', ent.data?.[0]?.is_owner === true, ent.data)
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
check('Webhook: 同じイベントの再送は重複として処理しない', r.statusCode === 200 && r.body.duplicate, r.body)
const tampered = ev.raw.replace('"subscription"', '"subscription" ')
r = await call(webhook, { raw: tampered, headers: ev.headers })
check('Webhook: 本文を改ざんすると署名検証で拒否', r.statusCode === 400, r.body)
const liveEv = signedEvent('customer.subscription.updated', { id: subId })
const liveRaw = liveEv.raw.replace('"livemode":false', '"livemode":true')
const t2 = now()
r = await call(webhook, { raw: liveRaw, headers: { 'stripe-signature': `t=${t2},v1=${createHmac('sha256', WEBHOOK_SECRET).update(`${t2}.${liveRaw}`).digest('hex')}` } })
check('Webhook: 本番モードのイベントはテスト環境で処理しない', r.statusCode === 400, r.body)

// 順序の逆転: 古い「解約」イベントが後から届いても、Stripeの最新状態(契約中)で保存される
ev = signedEvent('customer.subscription.updated', { id: subId, status: 'canceled' })
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
let sub = (await rest(`/team_subscriptions?select=*&stripe_subscription_id=eq.${subId}`)).data[0]
check('Webhook: 古い内容のイベントでも最新の状態(契約中)を取得して保存', r.statusCode === 200 && sub.status === 'active', sub)

// ===== 5. 請求・手数料・返金 =====
st.charges['ch_1'] = { id: 'ch_1', livemode: false, invoice: 'in_1', amount_refunded: 0, bt: { id: 'txn_1', fee: 7 } }
st.invoices['in_1'] = {
  id: 'in_1', livemode: false, subscription: subId, subscription_details: { metadata: session.form.subscription_data.metadata },
  status: 'paid', paid: true, attempt_count: 1, amount_paid: 200, currency: 'jpy', charge: 'ch_1',
  status_transitions: { paid_at: now() }, lines: { data: [{ period: { start: now(), end: now() + 30 * 86400 } }] },
}
ev = signedEvent('invoice.paid', { id: 'in_1', subscription: subId })
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
let pay = (await rest(`/billing_payments?select=*&stripe_invoice_id=eq.in_1`)).data[0]
check('請求: 支払い額と決済手数料(実績)を保存', r.statusCode === 200 && pay.amount_paid === 200 && pay.payments_fee === 7, pay)
// ===== 5b. 新規契約の受付を停止・受付条件を未完了に戻しても、既存契約の処理(Webhook・解約・返金・契約管理)は止まらない =====
await rest('/paid_features?key=eq.schedule', SERVICE, { method: 'PATCH', body: JSON.stringify({ accepting_new: false }) })
legalMod.PAID_TERMS_STATUS.final = false
launchMod.BILLING_LAUNCH_CHECKS.contractorEmailVerified = false
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U1)}` }, body: { teamId: A, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('受付停止中: 新規の申し込みは拒否される', r.statusCode === 409, r.body)
// 以降の返金・6〜9(支払い失敗・解約予定・二重契約・契約管理画面)は、受付停止・受付条件未完了のまま実行し、既存契約の処理が続くことを確認する
st.charges['ch_1'].amount_refunded = 200
st.charges['ch_1'].refunds = [{ id: 're_1', amount: 200, status: 'succeeded', created: now() }]
ev = signedEvent('charge.refunded', { id: 'ch_1' })
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
pay = (await rest(`/billing_payments?select=*&stripe_invoice_id=eq.in_1`)).data[0]
const refunds = (await rest(`/billing_refunds?select=*`)).data
check('返金: 返金額を保存(新規受付の停止中も)', r.statusCode === 200 && pay.refunded_amount === 200 && refunds.length === 1, { pay, refunds })

// ===== 6. 支払い失敗・解約予定・期限切れ =====
st.subs[subId].status = 'past_due'
ev = signedEvent('invoice.payment_failed', { id: 'in_1', subscription: subId })
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
ent = await rest(`/rpc/get_team_entitlements`, userToken(otherMember), { method: 'POST', body: JSON.stringify({ p_team_id: B }) })
check('支払い失敗(猶予期間内・新規受付の停止中もWebhookを処理): 利用可', ent.data?.[0]?.active === true && ent.data[0].subscription_status === 'past_due', ent.data)
st.subs[subId].status = 'active'
st.subs[subId].cancel_at_period_end = true
ev = signedEvent('customer.subscription.updated', { id: subId })
await call(webhook, { raw: ev.raw, headers: ev.headers })
ent = await rest(`/rpc/get_team_entitlements`, userToken(otherMember), { method: 'POST', body: JSON.stringify({ p_team_id: B }) })
check('解約予定: 期間終了まで利用可・解約予定が分かる', ent.data?.[0]?.active === true && ent.data[0].cancel_at_period_end === true, ent.data)
del = await rest(`/teams?id=eq.${B}`, userToken(U.U2), { method: 'DELETE' })
check('解約予定(利用期間が残っている)のチームは削除できない(DB)', del.status >= 400, del)

// ===== 7. 二重契約 =====
st.subs['sub_B2'] = { ...st.subs[subId], id: 'sub_B2', status: 'active', cancel_at_period_end: false, metadata: { ...st.subs[subId].metadata, owner_user_id: otherMember } }
ev = signedEvent('customer.subscription.created', { id: 'sub_B2' })
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
const dup = (await rest(`/team_subscriptions?select=*&stripe_subscription_id=eq.sub_B2`)).data[0]
check('二重契約: 2件目は二重契約として記録し、Stripe側で即時解約', r.statusCode === 200 && dup.is_duplicate && st.deleted.includes('sub_B2'), { dup, deleted: st.deleted })
const audit = (await rest(`/admin_audit_logs?select=action&action=eq.auto_cancel_duplicate_subscription`)).data
check('二重契約: 自動解約を操作履歴に記録', audit.length === 1, audit)

// ===== 8. 処理失敗と再処理 =====
st.subs['sub_bad'] = { ...st.subs[subId], id: 'sub_bad', items: { data: [{ price: { id: 'price_unknown', unit_amount: 999 } }] } }
ev = signedEvent('customer.subscription.updated', { id: 'sub_bad' })
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
let evRow = (await rest(`/stripe_webhook_events?select=*&id=eq.${ev.event.id}`)).data[0]
check('処理失敗: 知らないPriceの契約は保存せず500(Stripeが再送)・失敗として記録', r.statusCode === 500 && evRow.status === 'failed', evRow)
r = await call(webhook, { raw: ev.raw, headers: ev.headers })
evRow = (await rest(`/stripe_webhook_events?select=*&id=eq.${ev.event.id}`)).data[0]
check('処理失敗: 再送時は重複扱いせずに処理し直す', r.statusCode === 500 && evRow.attempts === 2, evRow)
const badSub = (await rest(`/team_subscriptions?select=id&stripe_subscription_id=eq.sub_bad`)).data
check('処理失敗: 権限は付与されない', badSub.length === 0, badSub)
st.subs['sub_bad'].items.data[0].price.id = priceId
st.subs['sub_bad'].status = 'canceled'
r = await call(admin, { query: { action: 'reprocess_event' }, headers: adminHeaders, body: { event_id: ev.event.id, reason: '原因を修正したので再処理' } })
evRow = (await rest(`/stripe_webhook_events?select=*&id=eq.${ev.event.id}`)).data[0]
check('管理: 失敗したイベントを再処理できる', r.statusCode === 200 && evRow.status === 'processed', { r: r.body, evRow })

// ===== 9. 契約管理画面(Customer Portal) =====
const subRow = (await rest(`/team_subscriptions?select=id&stripe_subscription_id=eq.${subId}`)).data[0]
r = await call(billing, { query: { action: 'portal' }, headers: { authorization: `Bearer ${userToken(otherMember)}` }, body: { subscriptionId: subRow.id } })
check('契約管理: 契約者でないメンバーは管理画面を開けない', r.statusCode === 403 && r.body.code === 'not_owner', r.body)
r = await call(billing, { query: { action: 'portal' }, headers: { authorization: `Bearer ${userToken(ownerUser, null, false)}` }, body: { subscriptionId: subRow.id } })
check('契約管理: メール確認のないセッションでは契約者でも開けない', r.statusCode === 409 && r.body.code === 'email_required', r.body)
r = await call(billing, { query: { action: 'portal' }, headers: { authorization: `Bearer ${userToken(ownerUser)}` }, body: { subscriptionId: subRow.id } })
check('契約管理: 契約者本人は自分の契約の管理画面を開ける(新規受付の停止中も)', r.statusCode === 200 && r.body.url.includes(custId), r.body)
const mine = await rest(`/rpc/get_my_billing_contracts`, userToken(ownerUser), { method: 'POST', body: '{}' })
check('契約者: 自分の契約一覧(チーム名つき)', mine.data?.length >= 1 && mine.data[0].team_name, mine.data)

// ===== 10. 管理画面の集計 =====
r = await call(admin, { method: 'POST', query: { action: 'sync_fees' }, headers: adminHeaders, body: { days: 30, reason: '手数料の取り込み' } })
check('管理: Stripe Billingの手数料を取り込む', r.statusCode === 200 && r.body.imported === 1, r.body)
r = await call(admin, { method: 'GET', query: { view: 'revenue' }, headers: { cookie: adminCookie } })
const rev = r.body
check('売上: 当月の売上・決済手数料・Billing手数料・返金・差引', rev.thisMonth.gross === 200 && rev.thisMonth.paymentsFee === 7 && rev.thisMonth.billingFee === 14 && rev.thisMonth.refunds === 200 && rev.thisMonth.net === 200 - 7 - 14 - 200, rev.thisMonth)
check('売上: MRR/ARRは有効な契約の月額から(二重契約・開発者チームを含まない)', rev.mrr === 200 && rev.arr === 2400 && rev.paidTeams === 1 && rev.developerOnlyTeams === 1, { mrr: rev.mrr, paid: rev.paidTeams, dev: rev.developerOnlyTeams })
r = await call(admin, { method: 'GET', query: { view: 'contracts' }, headers: { cookie: adminCookie } })
const states = r.body.rows.map((x) => x.state).sort()
check('契約一覧: 解約予定・二重契約・開発者無料開放などを区別', states.includes('cancel_scheduled') && states.includes('duplicate') && states.includes('developer'), states)
r = await call(admin, { method: 'GET', query: { view: 'teams', q: 'TEAM' }, headers: { cookie: adminCookie } })
check('チーム検索: 名前で検索し、利用中の機能が分かる', r.body.teams?.length === 2 && r.body.teams.find((t) => t.id === A).activeFeatures.includes('schedule'), r.body.teams?.map((t) => [t.name, t.activeFeatures]))
r = await call(admin, { method: 'GET', query: { view: 'teams', q: A }, headers: { cookie: adminCookie } })
check('チーム検索: team IDで1件に特定できる', r.body.teams?.length === 1, r.body.teams?.length)
r = await call(admin, { method: 'GET', query: { view: 'webhooks' }, headers: { cookie: adminCookie } })
check('決済連携: 受信履歴と最終同期日時', r.body.recent.length > 0 && r.body.lastSubscriptionSync, { n: r.body.recent.length, last: r.body.lastSubscriptionSync })
r = await call(admin, { method: 'GET', query: { view: 'audit' }, headers: { cookie: adminCookie } })
check('操作履歴: 理由・変更前後つきで記録', r.body.logs.some((l) => l.action === 'grant_developer' && l.reason === '開発者チーム' && l.after_value), r.body.logs.slice(0, 2))
r = await call(admin, { method: 'GET', query: { view: 'revenue' }, headers: {} })
check('管理API: 未ログインは拒否', r.statusCode === 401, r.body)

// 無料開放の解除 → 有料契約があるBは影響なし / Aは利用不可
const grantRow = (await rest(`/team_feature_grants?select=id&team_id=eq.${A}`)).data[0]
r = await call(admin, { query: { action: 'revoke_grant' }, headers: adminHeaders, body: { grant_id: grantRow.id, reason: 'テスト解除' } })
ent = await rest(`/rpc/get_team_entitlements`, userToken(U.U1), { method: 'POST', body: JSON.stringify({ p_team_id: A }) })
check('管理: 無料開放を解除するとチームAは利用不可', r.statusCode === 200 && ent.data?.[0]?.active === false, ent.data)


// ===== 11. 開発・テスト専用チームと集計の切り替え =====
r = await call(admin, { query: { action: 'set_test_team' }, headers: adminHeaders, body: { team_id: A, is_test_team: true, reason: 'Tokyo Comets相当: 開発・テスト専用' } })
check('管理: チームAを開発・テスト専用に指定', r.statusCode === 200, r.body)
r = await call(admin, { method: 'GET', query: { view: 'teams', q: A }, headers: { cookie: adminCookie } })
check('チーム権限: テスト専用の区分が分かる', r.body.teams?.[0]?.is_test_team === true, r.body.teams?.[0])
const revEx = (await call(admin, { method: 'GET', query: { view: 'revenue' }, headers: { cookie: adminCookie } })).body
const revIn = (await call(admin, { method: 'GET', query: { view: 'revenue', includeTest: '1' }, headers: { cookie: adminCookie } })).body
check('売上: テスト専用チームを除外するとチーム数が1減る(売上・MRRは変わらない)', revEx.totalTeams === revIn.totalTeams - 1 && revEx.mrr === revIn.mrr && revEx.testTeams === 1 && revEx.excludeTest && !revIn.excludeTest, { ex: [revEx.totalTeams, revEx.mrr], in: [revIn.totalTeams, revIn.mrr] })
const dashboard = (await import(`${REPO}/api/admin/dashboard.js`)).default
const dEx = (await call(dashboard, { method: 'GET', query: {}, headers: { cookie: adminCookie } })).body
const dIn = (await call(dashboard, { method: 'GET', query: { includeTest: '1' }, headers: { cookie: adminCookie } })).body
check('概要: テスト専用チームを除外/含めるを切り替えられる', dEx.testFilter?.available && dEx.testFilter.excludedTestTeams === 1 && dEx.usage.totalTeams === dIn.usage.totalTeams - 1 && dEx.content.totalPlayers < dIn.content.totalPlayers, { ex: [dEx.testFilter, dEx.usage?.totalTeams, dEx.content?.totalPlayers], in: [dIn.usage?.totalTeams, dIn.content?.totalPlayers] })
check('概要: 前月比・前30日比の基準値(MAU・アクティブチーム数)が算出される(032の関数が無い本番と同じ状態でも)', Number.isInteger(dEx.usage.mauPrev) && Number.isInteger(dEx.usage.activeTeams30dPrev) && Number.isInteger(dIn.usage.mauPrev), dEx.usage)
const series = (await import(`${REPO}/api/admin/series.js`)).default
const sEx = (await call(series, { method: 'GET', query: { period: '30d' }, headers: { cookie: adminCookie } })).body
check('推移グラフ: 除外設定で取得できる', sEx.excludeTest === true && Array.isArray(sEx.activeUsers), { ex: sEx.excludeTest })
r = await call(admin, { query: { action: 'set_test_team' }, headers: adminHeaders, body: { team_id: A, is_test_team: false, reason: '解除テスト' } })
const auditT = (await rest(`/admin_audit_logs?select=action,before_value,after_value&action=in.(set_test_team,unset_test_team)&order=created_at`)).data
check('管理: 指定・解除を変更前後つきで操作履歴に記録', auditT.length === 2 && auditT[1].before_value.is_test_team === true && auditT[1].after_value.is_test_team === false, auditT)

// ===== 12. 本番DBにつながったPreviewからの管理操作 =====
process.env.VERCEL_ENV = 'preview'
r = await call(admin, { query: { action: 'grant' }, headers: adminHeaders, body: { team_id: A, feature_key: 'schedule', grant_type: 'developer', reason: 'Previewからの付与(Tokyo Comets検証)' } })
const lastAudit = (await rest(`/admin_audit_logs?select=actor,action&order=created_at.desc&limit=1`)).data[0]
check('Preview: 無料開放の付与はでき、操作履歴に admin(preview) と残る', r.statusCode === 200 && lastAudit.actor === 'admin(preview)', { r: r.body, lastAudit })
r = await call(admin, { query: { action: 'grant' }, headers: adminHeaders, body: { team_id: 'not-a-uuid', feature_key: 'schedule', grant_type: 'developer', reason: '失敗の記録の確認' } })
const failLog = (await rest(`/admin_audit_logs?select=*&result=eq.error&order=created_at.desc&limit=1`)).data[0]
check('失敗した管理操作: 参照IDを返し、操作履歴に失敗として参照ID・ステータス・種類だけを残す', r.statusCode === 400 && /^[0-9a-f]{8}$/.test(r.body.ref) && failLog?.action === 'grant' && failLog.after_value.error_ref === r.body.ref && failLog.after_value.status === 400 && failLog.target_team_id === null && failLog.actor === 'admin(preview)' && !JSON.stringify(failLog).includes('Supabase'), { body: r.body, failLog })
r = await call(admin, { query: { action: 'no_such_action' }, headers: adminHeaders, body: { reason: '存在しない操作' } })
const cnt = (await rest(`/admin_audit_logs?select=id&action=eq.no_such_action`)).data.length
check('存在しない操作名は操作履歴に記録しない', r.statusCode === 400 && cnt === 0, { status: r.statusCode, cnt })
process.env.STRIPE_SECRET_KEY = 'sk_test_local'
const savedMode = (await rest('/billing_settings?select=entitlement_mode')).data[0].entitlement_mode
await rest('/billing_settings?id=eq.true', SERVICE, { method: 'PATCH', body: JSON.stringify({ entitlement_mode: 'live' }) })
r = await call(admin, { query: { action: 'create_price' }, headers: adminHeaders, body: { key: 'schedule', unit_amount: 300, reason: 'Previewから料金作成', requestId: randomUUID() } })
check('Preview(テストキー)× 本番DB(live): Stripeに関わる料金作成は拒否', r.statusCode === 503 && r.body.code === 'mode_mismatch', r.body)
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${userToken(U.U1)}` }, body: { teamId: A, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION, expectedAmount: 200 } })
check('Preview: 申し込みは拒否(本番DBに書き込まない)', r.statusCode === 403 && r.body.code === 'preview_readonly', r.body)
await rest('/billing_settings?id=eq.true', SERVICE, { method: 'PATCH', body: JSON.stringify({ entitlement_mode: savedMode }) })
delete process.env.VERCEL_ENV
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((x) => x.startsWith('FAIL')).length}`)
