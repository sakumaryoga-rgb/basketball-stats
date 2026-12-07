// 第1段階(限定先行リリース)の確認: Stripeのキー・事業者情報・規約の確定がすべて未設定のまま、
// 無料開放チームだけがスケジュール機能を使え、一般チームは使えず、新規契約は受け付けないこと。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh
// setup_stack.sh は開発用に entitlement_mode=test にするため、本番と同じ live に戻してから確認する。
import { createHmac } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { PAID_TERMS_VERSION, PRIVACY_VERSION } from '../../src/lib/legal.js'

const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '')
const JWT_SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const SUPA = 'http://supabase.local'
const REST = 'http://127.0.0.1:3901'
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
function jwt(payload) {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const b = b64u({ exp: Math.floor(Date.now() / 1000) + 3600, ...payload })
  return `${h}.${b}.${createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url')}`
}
const SERVICE = jwt({ role: 'service_role' })
const A = 'aaaaaaaa-0000-0000-0000-000000000000' // 無料開放チーム(Tokyo Comets / WEST PALACE 相当)
const B = 'bbbbbbbb-0000-0000-0000-000000000000' // 一般チーム
const U1 = '00000000-0000-0000-0000-0000000000a1'
const U2 = '00000000-0000-0000-0000-0000000000b2'
const user = (id) => jwt({ role: 'authenticated', sub: id, email: `${id.slice(-2)}@example.com`, email_confirmed: true })

// 本番の第1段階と同じ: Stripe関連の環境変数は未設定
process.env.VITE_SUPABASE_URL = SUPA
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE
process.env.ADMIN_STATS_SECRET = 'admin-pass'
delete process.env.STRIPE_SECRET_KEY
delete process.env.STRIPE_WEBHOOK_SECRET
delete process.env.VERCEL_ENV

const realFetch = globalThis.fetch
let stripeCalls = 0
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url)
  if (u.origin === SUPA) {
    if (u.pathname === '/auth/v1/user') {
      const [, b] = (init.headers?.authorization || '').replace('Bearer ', '').split('.')
      const p = JSON.parse(Buffer.from(b, 'base64url'))
      return new Response(JSON.stringify({ id: p.sub, email: p.email, email_confirmed_at: new Date().toISOString() }), { status: 200 })
    }
    return realFetch(REST + u.pathname.replace(/^\/rest\/v1/, '') + u.search, init)
  }
  if (u.host === 'api.stripe.com') {
    stripeCalls++
    return new Response('{"error":{"message":"must not be called"}}', { status: 500 })
  }
  return realFetch(url, init)
}
async function rest(path, token = SERVICE, init = {}) {
  const r = await realFetch(REST + path, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers || {}) } })
  const t = await r.text()
  return { status: r.status, data: t ? JSON.parse(t) : null }
}
function mockRes() {
  const res = { statusCode: 200, body: null }
  res.status = (c) => ((res.statusCode = c), res)
  res.json = (b) => ((res.body = b), res)
  res.setHeader = () => {}
  return res
}
async function call(handler, { method = 'POST', query = {}, body, headers = {}, raw } = {}) {
  const req = { method, query, headers: { host: 'app.test', 'x-forwarded-proto': 'https', ...headers }, body }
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
const dashboard = (await import(`${REPO}/api/admin/dashboard.js`)).default
const shared = await import(`${REPO}/api/_lib/admin-shared.js`)
const cookie = `admin_session=${shared.createAdminSessionCookieValue().value}; admin_elevated=${shared.createElevatedCookieValue().value}`
const adminHeaders = { cookie, 'x-admin-request': '1', origin: 'https://app.test' }
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)

await rest('/billing_settings?id=eq.true', SERVICE, { method: 'PATCH', body: JSON.stringify({ entitlement_mode: 'live' }) })

let r = await call(admin, { query: { action: 'grant' }, headers: adminHeaders, body: { team_id: A, feature_key: 'schedule', grant_type: 'developer', reason: '第1段階: 開発者チーム' } })
check('Stripe未設定でも管理画面から無料開放を付与できる', r.statusCode === 200, r.body)
r = await call(admin, { query: { action: 'set_test_team' }, headers: adminHeaders, body: { team_id: A, is_test_team: true, reason: '第1段階: 開発・テスト専用' } })
check('Stripe未設定でも開発・テスト専用の指定ができる', r.statusCode === 200, r.body)
let ent = await rest('/rpc/get_team_entitlements', user(U1), { method: 'POST', body: JSON.stringify({ p_team_id: A }) })
check('無料開放チーム: 利用可', ent.data?.[0]?.active === true && ent.data[0].source === 'developer', ent.data)
let w = await rest('/player_availability', user(U1), { method: 'POST', body: JSON.stringify([{ team_id: A, player_id: 'aaaaaaaa-0000-0000-0000-0000000000a1', date: '2026-12-20', hour_mask: 255 }]) })
check('無料開放チーム: 参加可能日時を保存できる', w.status === 201, w)
ent = await rest('/rpc/get_team_entitlements', user(U2), { method: 'POST', body: JSON.stringify({ p_team_id: B }) })
check('一般チーム: 非公開(初期値)なので機能自体が表示されない', ent.status === 200 && ent.data.length === 0, ent.data)
const feat = (await rest('/paid_features?select=is_public,accepting_new&key=eq.schedule')).data[0]
check('初期値: 非公開・新規受付停止', feat.is_public === false && feat.accepting_new === false, feat)
w = await rest('/player_availability', user(U2), { method: 'POST', body: JSON.stringify([{ team_id: B, player_id: 'bbbbbbbb-0000-0000-0000-0000000000b1', date: '2026-12-20', hour_mask: 255 }]) })
check('一般チーム: Data APIから直接保存しようとしても拒否', w.status === 403, w)
const read = await rest('/player_availability?select=*', user(U2))
check('一般チーム: 既存の参加可能日時も読めない', read.status === 200 && read.data.length === 0, read)
r = await call(billing, { query: { action: 'checkout' }, headers: { authorization: `Bearer ${user(U2)}` }, body: { teamId: B, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION } })
check('一般チーム: 申し込みAPIは拒否(決済未設定)', r.statusCode === 503 && r.body.code === 'stripe_not_configured', r.body)
r = await call(admin, { query: { action: 'update_feature' }, headers: adminHeaders, body: { key: 'schedule', accepting_new: true, reason: '受付開始の試み' } })
check('新規受付はオンにできない(決済・事業者情報・規約が未完了)', r.statusCode >= 400, r.body)
r = await call(webhook, { raw: '{}', headers: { 'stripe-signature': 't=1,v1=00' } })
check('Webhookは受け付けない(503)', r.statusCode === 503, r.body)
for (const view of ['features', 'contracts', 'revenue', 'teams', 'webhooks', 'audit']) {
  r = await call(admin, { method: 'GET', query: { view }, headers: { cookie } })
  check(`管理画面「${view}」はStripe未設定でも表示できる`, r.statusCode === 200 && !r.body.notMigrated, r.body)
}
r = await call(admin, { method: 'GET', query: { view: 'features' }, headers: { cookie } })
check('管理画面: 準備状況で未完了の項目(事業者情報・規約・Stripe)が分かる', r.body.readiness.schedule.ready === false && ['business_info', 'paid_terms', 'stripe_key', 'webhook_secret'].every((k) => !r.body.readiness.schedule.checks.find((c) => c.key === k).ok), r.body.readiness)
r = await call(dashboard, { method: 'GET', query: {}, headers: { cookie } })
check('概要: テスト専用チームを除外した集計が使える', r.statusCode === 200 && r.body.testFilter?.available && r.body.testFilter.excludedTestTeams === 1, r.body.testFilter)
const del = await rest(`/teams?id=eq.${B}`, user(U2), { method: 'DELETE' })
check('一般チーム: 契約がなければ従来どおり削除できる(既存機能に影響なし)', del.status === 204, del)
check('この間、Stripe APIは一度も呼ばれない', stripeCalls === 0, stripeCalls)

console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((x) => x.startsWith('FAIL')).length}`)
