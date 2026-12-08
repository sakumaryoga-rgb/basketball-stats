// 共有リンクのセキュリティ検証(画面・ビルド・PWA の層)。ローカルの PostgreSQL・PostgREST だけを使い、本番には接続しない。
//   前提: Migration 036〜045 だけを適用したローカルDBで、先に node tests/security/share_links_api.mjs を実行していること(SECRET- の目印のデータ)
//   実行: node tests/security/share_links_ui.mjs
//   確認:
//     ・お知らせ(一覧・記事)・規約のページを、ログイン情報のないブラウザで、招待リンクのトークン(?t=)付きで開いても、
//       匿名ユーザーの作成・チームへの参加・トークンの保存・チームのAPIの呼び出しが起きない
//     ・チームに所属していない利用者・他チームのメンバーが、端末の activeTeamId を TEAM A に書き換えても、非公開のデータが画面・通信に出ない
//     ・本番用のビルド(JS・HTML・記事ごとの OGP・Service Worker のプリキャッシュ)に、秘密の値・テスト用の ID・トークンが含まれない
//     ・Service Worker のキャッシュに API(PostgREST・認証)の応答が保存されない
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { build } from 'vite'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const REST = 'http://127.0.0.1:3901'
const JWT_SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8' }).trim()
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (c) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u({ ...c, exp: Math.floor(Date.now() / 1000) + 3600 }); return `${h}.${p}.${createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest('base64url')}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 400)}`}`)
const info = (l, v) => results.push(`INFO | ${l}: ${v}`)

const A = 'aaaaaaaa-0000-0000-0000-000000000000'
const U1 = '00000000-0000-0000-0000-0000000000a1'
const U2 = '00000000-0000-0000-0000-0000000000b2'
const U3 = '00000000-0000-0000-0000-0000000000c3'
if (sql(`select name from teams where id = '${A}'`) !== 'SECRET-TEAM-A-NAME') { console.error('先に node tests/security/share_links_api.mjs を実行してください'); process.exit(2) }
const regen = await fetch(`${REST}/rpc/regenerate_share_token`, { method: 'POST', headers: { authorization: `Bearer ${jwt({ role: 'authenticated', sub: U1, aud: 'authenticated' })}`, 'content-type': 'application/json' }, body: JSON.stringify({ p_team_id: A }) })
const INVITE = JSON.parse(await regen.text())
const membersBefore = sql(`select count(*) from team_members`)
const usersBefore = sql(`select count(*) from auth.users`)

// ===== 本番用のビルド(Preview 用の設定・テスト記事なし) =====
const PORT = 5493
const envDir = mkdtempSync(path.join(tmpdir(), 'sec-env-'))
const ANON_KEY = jwt({ role: 'anon' })
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${ANON_KEY}\n`)
delete process.env.VERCEL_ENV
delete process.env.VITE_ANNOUNCEMENT_LIKES
const dist = mkdtempSync(path.join(tmpdir(), 'sec-dist-'))
await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), envDir, logLevel: 'error', build: { outDir: dist, emptyOutDir: true } })

// ===== ビルドの内容の確認(秘密の値・ID・トークン) =====
const walk = (d) => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
const files = walk(dist).filter((f) => /\.(js|html|json|webmanifest|css|txt|xml)$/.test(f))
const textAll = files.map((f) => [path.relative(dist, f), readFileSync(f, 'utf8')])
const forbidden = [
  ['JWT の署名鍵', JWT_SECRET], ['service_role', 'service_role'], ['Stripe の秘密鍵', /\b(sk|rk)_(live|test)_[0-9A-Za-z]{8,}/], ['Webhook の署名鍵', /whsec_[0-9A-Za-z]{8,}/],
  ['テスト用のチーム・選手・ユーザーの ID', /aaaaaaaa-0000-0000-0000|bbbbbbbb-0000-0000-0000|00000000-0000-0000-0000-0000000000[a-e][0-9]/], ['非公開データの目印', 'SECRET-'],
  ['招待リンクのトークン', INVITE], ['データベースの接続文字列', /postgres(ql)?:\/\/[^\s'"]+@/], ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'],
  ['管理者のパスワード等の環境変数名の値', /ADMIN_(PASSWORD|SECRET)\s*[:=]\s*['"][^'"]+/],
  ['未確定の文書(有料機能利用規約・特定商取引法に基づく表記)の本文', /この規約は確定前の案|販売事業者|有料機能は提供開始前です/],
]
for (const [label, pat] of forbidden) {
  const hits = textAll.filter(([, t]) => (typeof pat === 'string' ? t.includes(pat) : pat.test(t))).map(([f]) => f)
  check(`ビルド: ${label}を含まない(${files.length}ファイル)`, hits.length === 0, hits)
}
const ogp = textAll.filter(([f]) => /^announcements\/[^/]+\/index\.html$/.test(f))
check('OGP: 記事ごとの HTML は公開済みの記事だけで、内容はタイトル・概要・画像・正規のURLだけ(トークン・チームの情報なし)', ogp.length >= 1 && ogp.every(([, t]) => /og:url" content="https:\/\/basketball-stats-mu\.vercel\.app\/announcements\/[\w-]+"/.test(t) && !/[?&]t=|team_id|activeTeamId/.test(t)), ogp.map(([f]) => f))
const sw = readFileSync(path.join(dist, 'sw.js'), 'utf8')
const precache = [...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1])
check('PWA: プリキャッシュは静的なファイルだけ(API・認証・管理画面の API を含まない)', precache.length > 10 && precache.every((u) => !/rest\/v1|auth\/v1|^\/?api\//.test(u)), precache.filter((u) => /rest|auth|api/.test(u)))
check('PWA: API の応答を保存する実行時キャッシュ(runtimeCaching)を設定していない', !/registerRoute\([^)]*(rest|supabase|auth)/.test(sw) && !/NetworkFirst|StaleWhileRevalidate|CacheFirst/.test(sw), sw.match(/registerRoute\([^;]{0,120}/g))
info('PWA: プリキャッシュの件数', precache.length)

// ===== 配信(静的ファイル + /rest/v1 は PostgREST へ中継。認証 /auth/v1 は記録して 404) =====
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
let log = []
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost')
  let raw = ''
  for await (const c of req) raw += c
  if (u.pathname.startsWith('/rest/v1/') || u.pathname.startsWith('/auth/v1/')) {
    const entry = { method: req.method, path: u.pathname, search: u.search, body: raw, auth: req.headers.authorization ?? '' }
    log.push(entry)
    if (u.pathname.startsWith('/auth/v1/')) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}'); return }
    const headers = { ...req.headers }; delete headers.host; delete headers['content-length']
    const r = await fetch(REST + u.pathname.replace(/^\/rest\/v1/, '') + u.search, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw })
    const text = await r.text()
    entry.status = r.status; entry.response = text
    res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !['content-encoding', 'transfer-encoding', 'content-length'].includes(k))))
    res.end(text)
    return
  }
  const file = path.join(dist, decodeURIComponent(u.pathname))
  try {
    const st = statSync(file)
    const target = st.isDirectory() ? path.join(file, 'index.html') : file
    const data = await readFile(target)
    res.writeHead(200, { 'content-type': types[path.extname(target)] ?? 'application/octet-stream' }); res.end(data)
  } catch { res.writeHead(200, { 'content-type': 'text/html' }); res.end(await readFile(path.join(dist, 'index.html'))) }
})
await new Promise((r) => server.listen(PORT, r))
const ORIGIN = `http://localhost:${PORT}`
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const storageOf = (page) => page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }))

try {
  // ----- 1. ログイン情報のないブラウザで、お知らせ・規約を招待リンクのトークン付きで開く -----
  {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    log = []
    const urls = [`/announcements?t=${INVITE}`, `/announcements/2026-12-08-update?t=${INVITE}`, `/announcements/2026-12-08-update#${INVITE}`, `/terms?t=${INVITE}`, `/privacy-policy/2026-12-07-2?t=${INVITE}`, '/announcements']
    for (const u of urls) { await page.goto(ORIGIN + u); await sleep(1200) }
    const store = await storageOf(page)
    const teamApi = log.filter((e) => /\/rest\/v1\/(rpc\/)?(team|teams|team_members|players|games|redeem_share_token|create_team|regenerate|get_team|event_attendance|player_availability|practice|schedule|tournaments|stat_events|user_consents)/.test(e.path))
    check('未ログイン: お知らせ・規約を開いても匿名ユーザーを作成しない(認証の API を呼ばない)', !log.some((e) => e.path.startsWith('/auth/v1/signup')) && sql(`select count(*) from auth.users`) === usersBefore, log.filter((e) => e.path.startsWith('/auth')).map((e) => e.path))
    check('未ログイン: チーム・選手・試合・予定などのチームの API を呼ばない(参加の RPC を含む)', teamApi.length === 0, teamApi.map((e) => e.path))
    check('未ログイン: チームへの参加(team_members)が増えない', sql(`select count(*) from team_members`) === membersBefore)
    check('未ログイン: 招待リンクのトークンを端末(localStorage・sessionStorage)に保存しない', !store.includes(INVITE), store.slice(0, 300))
    check('未ログイン: 招待リンクのトークンを通信(API の URL・本文)に含めない', !log.some((e) => (e.search + e.body + e.path).includes(INVITE)))
    check('未ログイン: お知らせの記事は表示できる(公開情報)', (await page.goto(`${ORIGIN}/announcements/2026-12-08-update`), await page.locator('main h1').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false)))
    // PWA のキャッシュ(Service Worker が有効になった後)
    await page.reload(); await sleep(2500)
    const cached = await page.evaluate(async () => { const out = []; for (const k of await caches.keys()) { const c = await caches.open(k); for (const r of await c.keys()) out.push(r.url) } return out })
    info('PWA: キャッシュの件数(Service Worker の登録後)', cached.length)
    check('PWA: Service Worker のキャッシュに API(rest/auth)の応答・トークン付きの URL がない', cached.every((u) => !/rest\/v1|auth\/v1|[?&#]t=/.test(u)) && !cached.join(' ').includes(INVITE), cached.filter((u) => /rest|auth|t=/.test(u)))
    await ctx.close()
  }

  // ----- 2. activeTeamId を TEAM A に書き換えた利用者(チーム未所属・他チームのメンバー) -----
  for (const [who, uid] of [['チーム未所属の匿名ユーザー', U3], ['他チームのメンバー', U2]]) {
    const token = jwt({ role: 'authenticated', sub: uid, aud: 'authenticated' })
    const ctx = await browser.newContext()
    await ctx.addInitScript(({ token, uid, A }) => {
      localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated' } }))
      localStorage.setItem('activeTeamId', A)
      localStorage.setItem('teamShareUrls', JSON.stringify({ [A]: 'https://example.invalid/t/x' }))
    }, { token, uid, A })
    await ctx.route('**/auth/v1/user', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: uid, aud: 'authenticated', role: 'authenticated' }) }))
    const page = await ctx.newPage()
    log = []
    for (const p of ['/', '/games', '/players', '/schedule', '/team', '/practice', `/announcements/2026-12-08-update`, `/s#${'x'.repeat(43)}`]) { await page.goto(ORIGIN + p); await sleep(1500) }
    const bodyText = await page.locator('body').innerText()
    info(`${who}: 呼ばれた API(TEAM A を指定したもの)`, [...new Set(log.filter((e) => (e.search + e.body).includes(A)).map((e) => `${e.path}→${e.status}:${(e.response ?? '').slice(0, 20)}`))].join(' / ') || 'なし')
    const leaked = log.filter((e) => /SECRET-/.test(e.response ?? ''))
    check(`${who}(activeTeamId を TEAM A に改ざん): API の応答に TEAM A の非公開データが含まれない(${log.length}件の通信)`, leaked.length === 0 && log.length > 0, leaked.map((e) => e.path))
    check(`${who}(activeTeamId を TEAM A に改ざん): 画面に TEAM A の非公開データを表示しない`, !/SECRET-/.test(bodyText) && !/SECRET-/.test(await page.content()))
    check(`${who}: チームへの所属が増えない`, sql(`select count(*) from team_members where user_id = '${uid}' and team_id = '${A}'`) === '0')
    await ctx.close()
  }
} catch (e) {
  check('テストの実行', false, String(e?.stack ?? e))
} finally {
  await browser.close()
  server.close()
}
for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL ${results.filter((r) => !r.startsWith('INFO')).length} / FAIL ${fail}`)
process.exit(fail ? 1 : 0)
