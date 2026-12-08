// Stripeのテストモードを使った実際の連携の確認(ローカルDBに対して実行する。本番DB・本番Stripeは使わない)。
//
// 準備(3つのターミナル):
//   1) bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh && npm run build
//   2) stripe listen --forward-to http://localhost:5300/api/stripe-webhook
//        → 表示される whsec_... を控える
//   3) REAL_STRIPE=1 STRIPE_SECRET_KEY=sk_test_... STRIPE_WEBHOOK_SECRET=whsec_... node tests/billing/devserver.mjs
// 実行:
//   STRIPE_SECRET_KEY=sk_test_... node tests/billing/real-stripe.mjs
//
// 確認すること: 料金の作成 → 契約の開始と決済(Webhook受信・DB反映・手数料の実績) → 解約予定 → 返金 →
//               テストクロックで1か月進めたときの支払い失敗(past_due・猶予期間中は利用可)
// Checkoutの画面そのもの(Stripeが提供)は通さず、同じメタデータで契約をAPIから作る。
import { createHmac } from 'node:crypto'

const KEY = process.env.STRIPE_SECRET_KEY || ''
if (!KEY.startsWith('sk_test_')) {
  console.error('テストモードのキー(sk_test_...)を STRIPE_SECRET_KEY に指定してください。本番キーでは実行しません')
  process.exit(1)
}
const BASE = 'http://localhost:5300'
const REST = 'http://127.0.0.1:3901'
const JWT_SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const TEAM_B = 'bbbbbbbb-0000-0000-0000-000000000000'
const TEAM_A = 'aaaaaaaa-0000-0000-0000-000000000000'
const OWNER = '00000000-0000-0000-0000-0000000000b2'

const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const head = b64u({ alg: 'HS256', typ: 'JWT' })
const body = b64u({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 3600 })
const SERVICE = `${head}.${body}.${createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64url')}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function form(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue
    const name = prefix ? `${prefix}[${k}]` : k
    if (typeof v === 'object' && !Array.isArray(v)) form(v, name, out)
    else if (Array.isArray(v)) v.forEach((x, i) => (typeof x === 'object' ? form(x, `${name}[${i}]`, out) : out.push(`${encodeURIComponent(`${name}[${i}]`)}=${encodeURIComponent(x)}`)))
    else out.push(`${encodeURIComponent(name)}=${encodeURIComponent(v)}`)
  }
  return out
}
async function stripe(method, path, params) {
  const init = { method, headers: { authorization: `Bearer ${KEY}`, 'stripe-version': '2024-06-20' } }
  let url = `https://api.stripe.com/v1${path}`
  if (params && method === 'GET') url += `?${form(params).join('&')}`
  else if (params) {
    init.headers['content-type'] = 'application/x-www-form-urlencoded'
    init.body = form(params).join('&')
  }
  const r = await fetch(url, init)
  const j = await r.json()
  if (!r.ok) throw new Error(`Stripe ${method} ${path}: ${j.error?.message}`)
  return j
}
async function rest(path) {
  const r = await fetch(REST + path, { headers: { authorization: `Bearer ${SERVICE}` } })
  return r.json()
}
async function waitFor(label, fn, timeoutMs = 90000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const v = await fn()
    if (v) return v
    await sleep(2000)
  }
  throw new Error(`タイムアウト: ${label}`)
}
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)

// 管理画面のログイン(ローカルのdevserver。パスワードは ADMIN_STATS_SECRET、既定 admin-pass)
async function adminCookies() {
  const headers = { 'content-type': 'application/json', 'x-admin-request': '1', origin: BASE }
  const pw = process.env.ADMIN_STATS_SECRET || 'admin-pass'
  const login = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers, body: JSON.stringify({ password: pw }) })
  const elevate = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { ...headers, cookie: login.headers.get('set-cookie') }, body: JSON.stringify({ password: pw, elevate: true }) })
  const pick = (h) => h.headers.get('set-cookie').split(';')[0]
  return `${pick(login)}; ${pick(elevate)}`
}
async function adminPost(cookie, action, payload) {
  const r = await fetch(`${BASE}/api/admin/billing?action=${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-request': '1', origin: BASE, cookie },
    body: JSON.stringify({ reason: 'Stripeテストモードの結合確認', ...payload }),
  })
  return { status: r.status, body: await r.json() }
}

const cookie = await adminCookies()
const price = await adminPost(cookie, 'create_price', { key: 'schedule', unit_amount: 200, requestId: crypto.randomUUID() })
check('管理: Stripe(テストモード)に料金を作成', price.status === 200 && price.body.stripe_price_id, price.body)
const priceId = price.body.stripe_price_id
const meta = (team) => ({ team_id: team, feature_key: 'schedule', owner_user_id: OWNER, checkout_id: 'real-stripe-test' })

// 1. 契約の開始と決済
const customer = await stripe('POST', '/customers', { email: 'contractor@example.com', payment_method: 'pm_card_visa', invoice_settings: { default_payment_method: 'pm_card_visa' }, metadata: { team_id: TEAM_B } })
const sub = await stripe('POST', '/subscriptions', { customer: customer.id, items: [{ price: priceId }], metadata: meta(TEAM_B) })
const row = await waitFor('契約がDBに反映される', async () => (await rest(`/team_subscriptions?select=*&stripe_subscription_id=eq.${sub.id}`))[0])
check('Webhook経由で契約がDBに反映(active・利用期限あり)', row.status === 'active' && row.access_until, row)
const pay = await waitFor('決済がDBに反映される', async () => (await rest(`/billing_payments?select=*&stripe_subscription_id=eq.${sub.id}&status=eq.paid`))[0])
check('決済額と決済手数料(実績)をDBに保存', pay.amount_paid === 200 && pay.payments_fee != null, pay)

// 2. 解約予定
await stripe('POST', `/subscriptions/${sub.id}`, { cancel_at_period_end: 'true' })
const canceled = await waitFor('解約予定が反映される', async () => {
  const r = (await rest(`/team_subscriptions?select=*&stripe_subscription_id=eq.${sub.id}`))[0]
  return r?.cancel_at_period_end ? r : null
})
check('解約予定: 期間の終わりまで利用可', canceled.access_until === canceled.current_period_end, canceled)

// 3. 返金
const inv = await stripe('GET', `/invoices/${pay.stripe_invoice_id}`)
await stripe('POST', '/refunds', { charge: inv.charge })
const refunded = await waitFor('返金が反映される', async () => (await rest(`/billing_refunds?select=*&stripe_charge_id=eq.${inv.charge}`))[0])
check('返金をDBに保存', refunded.amount === 200, refunded)

// 4. テストクロック: 1か月進めて支払い失敗
const clock = await stripe('POST', '/test_helpers/test_clocks', { frozen_time: Math.floor(Date.now() / 1000), name: 'basketball-stats past_due' })
const c2 = await stripe('POST', '/customers', { email: 'contractor2@example.com', test_clock: clock.id, payment_method: 'pm_card_visa', invoice_settings: { default_payment_method: 'pm_card_visa' } })
const sub2 = await stripe('POST', '/subscriptions', { customer: c2.id, items: [{ price: priceId }], metadata: meta(TEAM_A) })
await waitFor('2件目の契約が反映される', async () => (await rest(`/team_subscriptions?select=id&stripe_subscription_id=eq.${sub2.id}`))[0])
const failing = await stripe('POST', '/payment_methods/pm_card_chargeCustomerFail/attach', { customer: c2.id }).catch(async () => stripe('POST', '/payment_methods', { type: 'card', card: { token: 'tok_chargeCustomerFail' } }))
await stripe('POST', `/customers/${c2.id}`, { invoice_settings: { default_payment_method: failing.id } })
await stripe('POST', `/test_helpers/test_clocks/${clock.id}/advance`, { frozen_time: Math.floor(Date.now() / 1000) + 32 * 86400 })
const pastDue = await waitFor('支払い失敗(past_due)が反映される', async () => {
  const r = (await rest(`/team_subscriptions?select=*&stripe_subscription_id=eq.${sub2.id}`))[0]
  return r?.status === 'past_due' ? r : null
}, 180000)
check('テストクロック: 更新時の支払い失敗が past_due として反映され、猶予期間の利用期限が設定される', !!pastDue.access_until, pastDue)

// 後片付け(テストモードのデータ)
await stripe('DELETE', `/subscriptions/${sub.id}`).catch(() => {})
await stripe('DELETE', `/test_helpers/test_clocks/${clock.id}`).catch(() => {})

console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
