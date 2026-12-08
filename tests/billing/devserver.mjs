// ビルド済みのアプリ(dist)と、実際のAPIハンドラー(api/*)を1つのサーバーで動かす(ローカルの管理画面確認用)。
// Supabaseはローカルの PostgREST、StripeはフェイクAPIへ振り向ける(e2e.mjsと同じ仕組み)
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { createHmac } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '')
const JWT_SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const head = b64u({ alg: 'HS256', typ: 'JWT' })
const body = b64u({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 86400 })
const SERVICE = `${head}.${body}.${createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64url')}`
// REAL_STRIPE=1 のときは、StripeのテストモードのAPIをそのまま呼ぶ(STRIPE_SECRET_KEY=sk_test_... と、
// stripe listen が表示する STRIPE_WEBHOOK_SECRET を環境変数で渡す)。それ以外はフェイクのStripeを使う
const REAL_STRIPE = process.env.REAL_STRIPE === '1'
if (REAL_STRIPE && !String(process.env.STRIPE_SECRET_KEY).startsWith('sk_test_')) throw new Error('REAL_STRIPE=1 にはテストモードのキー(sk_test_)が必要です')
Object.assign(process.env, {
  VITE_SUPABASE_URL: 'http://supabase.local',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE,
  STRIPE_SECRET_KEY: REAL_STRIPE ? process.env.STRIPE_SECRET_KEY : 'sk_test_local',
  STRIPE_WEBHOOK_SECRET: REAL_STRIPE ? process.env.STRIPE_WEBHOOK_SECRET : 'whsec_test_local',
  ADMIN_STATS_SECRET: process.env.ADMIN_STATS_SECRET || 'admin-pass',
})
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url)
  if (u.origin === 'http://supabase.local') return realFetch('http://127.0.0.1:3901' + u.pathname.replace(/^\/rest\/v1/, '') + u.search, init)
  if (u.host === 'api.stripe.com' && !REAL_STRIPE) return new Response(JSON.stringify({ data: [], has_more: false, id: 'fake', url: 'https://stripe.test' }), { status: 200 })
  return realFetch(url, init)
}
const handlers = {
  '/api/admin/login': (await import(`${REPO}/api/admin/login.js`)).default,
  '/api/admin/logout': (await import(`${REPO}/api/admin/logout.js`)).default,
  '/api/admin/billing': (await import(`${REPO}/api/admin/billing.js`)).default,
  '/api/billing': (await import(`${REPO}/api/billing.js`)).default,
  '/api/stripe-webhook': (await import(`${REPO}/api/stripe-webhook.js`)).default,
  '/api/admin/dashboard': (await import(`${REPO}/api/admin/dashboard.js`)).default,
  '/api/admin/series': (await import(`${REPO}/api/admin/series.js`)).default,
}
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost')
  const h = handlers[u.pathname]
  if (h) {
    let raw = ''
    for await (const c of req) raw += c
    const isWebhook = u.pathname === '/api/stripe-webhook'
    const vreq = { method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'https' }, query: Object.fromEntries(u.searchParams), body: isWebhook ? raw : raw ? JSON.parse(raw) : undefined }
    const vres = { statusCode: 200, h: {}, status(c) { this.statusCode = c; return this }, setHeader(k, v) { this.h[k] = v }, json(b) { res.writeHead(this.statusCode, { 'content-type': 'application/json', ...Object.fromEntries(Object.entries(this.h).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => x.replace('; Secure', '')) : String(v).replace('; Secure', '')])) }); res.end(JSON.stringify(b)) } }
    await h(vreq, vres)
    return
  }
  if (u.pathname.startsWith('/api/')) { res.writeHead(404); res.end('{}'); return }
  let file = path.join(REPO, 'dist', u.pathname)
  try {
    const data = await readFile(file)
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' })
    res.end(data)
  } catch {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(await readFile(path.join(REPO, 'dist/index.html')))
  }
}).listen(5300, () => console.log('devserver on 5300'))
