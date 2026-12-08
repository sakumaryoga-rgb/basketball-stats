// アプリ全体の横方向のはみ出し・横スクロールの確認(実際のブラウザ。ローカルの PostgreSQL・PostgREST だけを使い、本番には接続しない)
//   前提: ローカルの PostgREST(127.0.0.1:3901)・PostgreSQL(127.0.0.1:55432、DB stack)が動いていること
//   実行: node tests/layout/horizontal_scroll.mjs <スクリーンショットの保存先>
//   内容: 主要なページ(お知らせの記事・テスト記事の長いURL/表/コード・GAMES など)を幅 320/390px・PC で開き、
//         ページ全体(文書・Layout のスクロール領域)が横に動かないこと、横スクロールを許可した部品(表・タブなど)だけが横に動き、
//         その部品の端まで動かしてもページ全体に横の動きが伝わらないことを確かめる
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { build } from 'vite'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'layout-shots'))
mkdirSync(SHOTS, { recursive: true })
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8' }).trim()
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
// 時刻を固定して(2026-12-08 21:00 JST・2099年)確認するため、トークンの有効期限は十分先にする
const jwt = (c) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u({ ...c, exp: 4200000000 }); return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 400)}`}`)
const info = (l, v) => results.push(`INFO | ${l}: ${v}`)

const TEAM_A = 'aaaaaaaa-0000-0000-0000-000000000000'
const TEAM_B = 'bbbbbbbb-0000-0000-0000-000000000000'
const users = { member: 'f0000000-0000-0000-0000-0000000000f1' }
const ids = Object.values(users).map((u) => `'${u}'`).join(',')
sql(`insert into auth.users(id) values ${Object.values(users).map((u) => `('${u}')`).join(',')} on conflict do nothing;
     delete from team_members where user_id in (${ids}); delete from page_views where user_id in (${ids}); delete from client_errors where user_id in (${ids}); delete from user_consents where user_id in (${ids});
     insert into team_members(team_id, user_id) values ('${TEAM_A}', '${users.member}')`)
const counts = (u) => ({ pv: Number(sql(`select count(*) from page_views where user_id = '${u}'`)), ce: Number(sql(`select count(*) from client_errors where user_id = '${u}'`)), uc: Number(sql(`select count(*) from user_consents where user_id = '${u}'`)) })
const { TERMS_VERSION, PRIVACY_VERSION } = await import(path.join(ROOT, 'src/lib/legal.js'))
// 正式リリース前(main: 現行の版 2026-09-08-2)と、正式リリース用のブランチ(feature/practice-schedule: 改定後の版 2026-12-07)の
// どちらでも実行できるよう、/terms・/privacy-policy に表示される版を判定する
const RELEASED = TERMS_VERSION === '2026-12-07'

// ===== ビルド(本番用・Preview 用。どちらもテスト記事を含める) =====
async function makeBuild(port, deployEnv) {
  const envDir = mkdtempSync(path.join(tmpdir(), 'ann-env-'))
  writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${port}\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n${deployEnv ? `VITE_DEPLOY_ENV=${deployEnv}\n` : ''}`)
  // feature/practice-schedule の vite.config.js は VITE_DEPLOY_ENV を VERCEL_ENV から設定する(Vercel のビルドと同じ)。
  // main は .env の VITE_DEPLOY_ENV を使う。どちらでも Preview 用のビルドになるよう両方を設定する
  if (deployEnv) process.env.VERCEL_ENV = deployEnv
  else delete process.env.VERCEL_ENV
  const outDir = mkdtempSync(path.join(tmpdir(), 'ann-dist-'))
  process.env.ANNOUNCEMENTS_EXTRA_DIR = path.join(ROOT, 'tests/announcements/fixtures')
  await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), envDir, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  delete process.env.ANNOUNCEMENTS_EXTRA_DIR
  return outDir
}
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
const requested = []
function serve(dir, port) {
  return new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://localhost')
      requested.push(u.pathname)
      let raw = ''
      for await (const c of req) raw += c
      if (u.pathname.startsWith('/rest/v1/')) {
        const headers = { ...req.headers }; delete headers.host; delete headers['content-length']
        const r = await fetch(REST + u.pathname.replace(/^\/rest\/v1/, '') + u.search, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw })
        res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !['content-encoding', 'transfer-encoding', 'content-length'].includes(k))))
        res.end(Buffer.from(await r.arrayBuffer()))
        return
      }
      const file = path.join(dir, decodeURIComponent(u.pathname))
      try { const data = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }); res.end(data) } catch { res.writeHead(200, { 'content-type': 'text/html' }); res.end(await readFile(path.join(dir, 'index.html'))) }
    })
    s.listen(port, () => resolve(s))
  })
}
const PROD_PORT = 5495
const distProd = await makeBuild(PROD_PORT, null)
const servers = [await serve(distProd, PROD_PORT)]
const PROD = `http://localhost:${PROD_PORT}`
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const consentRec = { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, agreedAt: new Date().toISOString() }
const NIGHT = new Date('2026-12-08T21:00:00+09:00')
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const DESKTOP = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 }

async function device(user, { team = null, consent = true, view = MOBILE, dark = false, time = NIGHT, storageState } = {}) {
  const ctx = await browser.newContext({ ...view, storageState })
  await ctx.clock.setFixedTime(time)
  const token = jwt({ role: 'authenticated', sub: user, aud: 'authenticated' })
  await ctx.addInitScript(({ token, user, team, consent, dark }) => {
    if (dark) document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
    if (localStorage.getItem('__seeded')) return
    localStorage.setItem('__seeded', '1')
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: 4200000000, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    if (team) localStorage.setItem('activeTeamId', team)
    if (consent) localStorage.setItem('termsAndPrivacyConsent', JSON.stringify(consent))
  }, { token, user, team, consent: consent ? consentRec : null, dark })
  await ctx.route('**/auth/v1/user', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: user, aud: 'authenticated', role: 'authenticated' }) }))
  await ctx.route('**/auth/v1/token**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: 4200000000, refresh_token: 'local', user: { id: user, aud: 'authenticated', role: 'authenticated' } }) }))
  const page = await ctx.newPage()
  const logs = []
  const pageErrors = []
  const dialogs = []
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text().slice(0, 200)}`))
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)))
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}) })
  return { ctx, page, logs, pageErrors, dialogs }
}
const shot = (page, name, fullPage = false) => page.screenshot({ path: path.join(SHOTS, name), fullPage })
// Layout のスクロールは .app-shell 内(PullToRefresh)のため、全体のスクリーンショットは高さを一時的に広げて撮る
async function shotFull(page, name) {
  const h = await page.evaluate(() => {
    const sc = [...document.querySelectorAll('main *')].find((e) => e.scrollHeight > e.clientHeight + 10 && getComputedStyle(e).overflowY !== 'visible')
    return sc ? sc.scrollHeight + 260 : document.body.scrollHeight
  })
  const vp = page.viewportSize()
  await page.setViewportSize({ width: vp.width, height: Math.min(Math.max(h, vp.height), 6000) })
  await sleep(400)
  await shot(page, name)
  await page.setViewportSize(vp)
  await sleep(200)
}

// ページ全体の横方向の状態: 文書・Layout のスクロール領域の横のはみ出しと、横スクロールを許可していない場所で画面の外にはみ出した要素
const probe = (page) => page.evaluate(() => {
  const vw = document.documentElement.clientWidth
  const isScrollerX = (el) => { const s = getComputedStyle(el); return (s.overflowX === 'auto' || s.overflowX === 'scroll') && el !== document.scrollingElement }
  const shell = document.querySelector('.app-shell main [class*="overflow-y-auto"]')
  const offenders = []
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0 || getComputedStyle(el).position === 'fixed') continue
    if (r.right <= vw + 1 && r.left >= -1) continue
    // 横スクロールを許可した部品の中、または内側を切り取る要素の中ははみ出しに数えない
    let p = el.parentElement, inside = false
    while (p && p !== document.body) {
      const s = getComputedStyle(p)
      if (isScrollerX(p) || ((s.overflowX === 'hidden' || s.overflowX === 'clip') && p !== shell)) { inside = true; break }
      p = p.parentElement
    }
    if (!inside) offenders.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} [${Math.round(r.left)},${Math.round(r.right)}]`)
  }
  const shellStyle = shell && getComputedStyle(shell)
  return {
    vw,
    docScroll: document.scrollingElement.scrollWidth - vw,
    shellOverflowX: shellStyle?.overflowX ?? null,
    shellScrollable: shell ? shell.scrollWidth - shell.clientWidth : 0,
    shellUserScrollable: shell ? (shellStyle.overflowX === 'auto' || shellStyle.overflowX === 'scroll') && shell.scrollWidth > shell.clientWidth : false,
    offenders: offenders.slice(0, 6),
  }
})
// 横方向のスワイプ(タッチ)。画面の中央付近を左右に動かす
async function swipe(page, x, y, dx) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 8, y: y + i }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(400)
  await cdp.detach()
}
const pageOffsets = (page) => page.evaluate(() => {
  const shell = document.querySelector('.app-shell main [class*="overflow-y-auto"]')
  return { winX: window.scrollX, docX: document.scrollingElement.scrollLeft, shellX: shell?.scrollLeft ?? 0 }
})
const still = (o) => o.winX === 0 && o.docX === 0 && o.shellX === 0

const AID = '2026-12-08-update'
const PAGES = [
  ['お知らせ一覧', '/announcements', 'main ul li'],
  ['記事(プロ版リリース)', `/announcements/${AID}`, 'main h1'],
  ['テスト記事(表・長いURL・コード)', '/announcements/test-markdown-showcase', 'main h1'],
  ['テスト記事(不正なHTML・長い文字列)', '/announcements/test-unsafe-content', 'main h1'],
  ['GAMES', '/games', 'main'],
  ['PRACTICE', '/practice', 'main'],
  ['PLAYERS', '/players', 'main'],
  ['LEADERS', '/leaders', 'main'],
  ['TEAM', '/team', 'main'],
  ['利用規約', '/terms', 'main h1'],
  ['プライバシーポリシー', '/privacy-policy', 'main h1'],
]

try {
  for (const [vname, view] of [['390px', MOBILE], ['320px', { ...MOBILE, viewport: { width: 320, height: 640 } }], ['PC', DESKTOP]]) {
    const { ctx, page, pageErrors } = await device(users.member, { team: TEAM_A, view })
    for (const [name, url, sel] of PAGES) {
      await page.goto(PROD + url)
      await page.locator(sel).first().waitFor({ timeout: 20000 })
      await sleep(700)
      const p = await probe(page)
      check(`${vname} ${name}: ページ全体に横のはみ出しがない(文書・スクロール領域とも横に動かせない)`, p.docScroll <= 0 && !p.shellUserScrollable && p.offenders.length === 0, p)
    }
    check(`${vname}: エラーのログがない`, pageErrors.length === 0, pageErrors)
    await ctx.close()
  }

  // ===== 記事を横にスワイプしてもページ全体が動かない(スマートフォン) =====
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A })
    for (const url of [`/announcements/${AID}`, '/announcements/test-markdown-showcase']) {
      await page.goto(PROD + url)
      await page.locator('main h1').waitFor({ timeout: 20000 })
      await sleep(600)
      await swipe(page, 300, 420, -220)
      const a = await pageOffsets(page)
      await swipe(page, 80, 420, 220)
      const b = await pageOffsets(page)
      // プログラムからの横スクロールも受け付けない(はみ出しがない)
      const c = await page.evaluate(() => { const s = document.querySelector('.app-shell main [class*="overflow-y-auto"]'); s.scrollLeft = 200; window.scrollTo(200, window.scrollY); return { shellX: s.scrollLeft, winX: window.scrollX } })
      check(`記事(${url}): 左右にスワイプしても、ページ全体が横に動かない`, still(a) && still(b) && c.shellX === 0 && c.winX === 0, { a, b, c })
    }
    // 縦のスクロールは従来どおり
    await page.goto(`${PROD}/announcements/${AID}`)
    await page.locator('main h1').waitFor()
    await sleep(500)
    const y0 = await page.evaluate(() => document.querySelector('.app-shell main [class*="overflow-y-auto"]').scrollTop)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.synthesizeScrollGesture', { x: 200, y: 600, yDistance: -500, speed: 1200, gestureSourceType: 'touch' })
    await cdp.detach()
    await sleep(500)
    const y1 = await page.evaluate(() => document.querySelector('.app-shell main [class*="overflow-y-auto"]').scrollTop)
    check('記事: 縦のスクロールは従来どおりできる', y1 > y0 + 100, { y0, y1 })
    await shot(page, '01_スマートフォン_記事_縦スクロール後.png')
    await ctx.close()
  }

  // ===== 横スクロールを許可した部品(記事の表): 部品の中だけ横に動き、端まで動かしてもページ全体は動かない =====
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, view: { ...MOBILE, viewport: { width: 320, height: 640 } } })
    await page.goto(`${PROD}/announcements/test-markdown-showcase`)
    await page.locator('main h1').waitFor({ timeout: 20000 })
    const scroller = page.locator('.announcement-body div.overflow-x-auto, .announcement-body pre').filter({ has: page.locator('table, code') })
    const n = await scroller.count()
    let wideIdx = -1
    for (let i = 0; i < n; i++) if (await scroller.nth(i).evaluate((e) => e.scrollWidth > e.clientWidth + 4)) { wideIdx = i; break }
    if (wideIdx < 0 && n > 0) {
      // テスト記事の表が幅 320px に収まるときは、表の枠(横スクロールの部品)に横長の行を足して、横に長いスタッツの表と同じ状態にする
      await scroller.first().evaluate((e) => { const d = document.createElement('div'); d.style.cssText = 'width:900px;height:48px;background:linear-gradient(90deg,#fee,#eef)'; d.textContent = '横に長い表の行(テスト用)'; e.appendChild(d) })
      wideIdx = 0
      info('横に長い表', 'テスト記事の表の枠に、幅 900px の行を追加して確認')
    }
    if (wideIdx < 0) check('記事の表・コードの部品がある', false, n)
    else {
      const el = scroller.nth(wideIdx)
      await el.scrollIntoViewIfNeeded()
      const box = await el.boundingBox()
      const style = await el.evaluate((e) => getComputedStyle(e).overscrollBehaviorX)
      for (let k = 0; k < 3; k++) await swipe(page, box.x + box.width - 20, box.y + box.height / 2, -260)
      const inner = await el.evaluate((e) => e.scrollLeft)
      const o = await pageOffsets(page)
      check('記事の横に長い表・コード: 部品の中は横にスクロールでき、端まで動かしてもページ全体は横に動かない(overscroll-behavior-x: contain)', inner > 0 && still(o) && style === 'contain', { inner, o, style })
      await shot(page, '02_幅320px_表の横スクロール後.png')
    }
    await ctx.close()
  }

  // ===== 既存の横スクロールの部品(試合・選手の画面): 部品の中だけ横に動き、ページ全体は動かない =====
  {
    const gid = sql(`select id from games where team_id = '${TEAM_A}' order by created_at limit 1`)
    const pid = sql(`select id from players where team_id = '${TEAM_A}' order by created_at limit 1`)
    const { ctx, page, pageErrors } = await device(users.member, { team: TEAM_A, view: { ...MOBILE, viewport: { width: 320, height: 640 } } })
    let scrolled = 0
    for (const [name, url] of [['試合の詳細', `/games/${gid}`], ['選手の一覧', '/players'], ['選手の詳細', `/players/${pid}`]]) {
      await page.goto(PROD + url)
      await page.locator('main').waitFor()
      await sleep(1500)
      const p = await probe(page)
      check(`幅320px ${name}: ページ全体に横のはみ出しがない`, p.docScroll <= 0 && !p.shellUserScrollable && p.offenders.length === 0, p)
      const scrollers = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => getComputedStyle(e).overflowX === 'auto' && !e.matches('[class*="overflow-y-auto"]')).map((e, i) => { e.dataset.hsIdx = String(i); const r = e.getBoundingClientRect(); return { i, wide: e.scrollWidth > e.clientWidth + 4, ob: getComputedStyle(e).overscrollBehaviorX, x: r.x, y: r.y, w: r.width, h: r.height } }))
      check(`幅320px ${name}: 横スクロールの部品はすべて overscroll-behavior-x: contain`, scrollers.every((x) => x.ob === 'contain'), scrollers)
      if (!scrollers.some((x) => x.wide) && scrollers.length) {
        // データが少なく部品が画面に収まるときは、部品に横長の要素を足して、横にはみ出す状態で確認する
        await page.evaluate((i) => { const e = document.querySelector(`[data-hs-idx="${i}"]`); const d = document.createElement('div'); d.style.cssText = 'flex:none;min-width:900px;height:32px'; e.appendChild(d) }, scrollers[0].i)
        scrollers[0].wide = true
        Object.assign(scrollers[0], await page.evaluate((i) => { const e = document.querySelector(`[data-hs-idx="${i}"]`); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }, scrollers[0].i))
      }
      for (const sc of scrollers.filter((x) => x.wide && x.h > 20 && x.y > 0 && x.y + x.h / 2 < 600)) {
        await swipe(page, sc.x + sc.w - 15, sc.y + sc.h / 2, -200)
        await swipe(page, sc.x + sc.w - 15, sc.y + sc.h / 2, -200)
        const inner = await page.evaluate((i) => document.querySelector(`[data-hs-idx="${i}"]`).scrollLeft, sc.i)
        const o = await pageOffsets(page)
        check(`幅320px ${name}: 横スクロールの部品(${sc.i})は部品の中で横に動き、端まで動かしてもページ全体は動かない`, inner > 0 && still(o), { inner, o })
        scrolled++
      }
      await shot(page, `03_幅320px_${name}.png`)
    }
    info('横に動かして確認した部品の数', scrolled)
    check('試合・選手の画面: エラーのログがない', pageErrors.length === 0, pageErrors)
    await ctx.close()
  }

  // ===== 既存の横スクロールの部品: 部品の中だけで動かす設定(overscroll-behavior-x: contain)になっている =====
  {
    const files = execFileSync('git', ['grep', '-n', 'overflow-x-auto', '--', 'src'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').filter((l) => !l.startsWith('src/components/ui/'))
    const missing = files.filter((l) => !/overscroll-x-contain/.test(l))
    check('既存の横スクロールの部品(overflow-x-auto)はすべて overscroll-x-contain を付けている(ページ全体に横の動きを伝えない)', missing.length === 0, missing)
  }
} catch (e) {
  check('テストが最後まで実行できる', false, String(e?.stack ?? e).slice(0, 800))
} finally {
  await browser.close()
  for (const s of servers) s.close()
}
for (const r of results) console.log(r)
const fails = results.filter((r) => r.startsWith('FAIL')).length
const pass = results.filter((r) => r.startsWith('PASS')).length
console.log(`TOTAL: ${pass}/${pass + fails} PASS`)
process.exit(fails === 0 ? 0 : 1)
