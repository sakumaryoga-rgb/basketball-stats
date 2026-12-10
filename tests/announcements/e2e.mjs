// お知らせ機能・改定後の利用規約/プライバシーポリシーの画面の確認(実際のブラウザ。ローカルの PostgreSQL・PostgREST だけを使い、本番には接続しない)
//   前提: ローカルの PostgREST(127.0.0.1:3901)・PostgreSQL(127.0.0.1:55432、DB stack)が動いていること
//   実行: node tests/announcements/e2e.mjs <スクリーンショットの保存先>
//   内容: 本番用・Preview 用のビルド(テスト記事を含む)を作り、メニューの赤いドット・一覧・詳細・未読/既読・再起動後の維持・
//         チームの切り替え・公開予定/下書き・画像・リンク・不正な HTML/URL・改定後の規約(版ごとのURL)と現行の規約の分離・同意の記録への影響・
//         ページ表示の記録(本番用は記録、Preview は記録しない)・スマートフォン/PC/ダークモードの表示・既存の画面 を確かめる
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { build } from 'vite'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'announcement-shots'))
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
const users = { member: 'f0000000-0000-0000-0000-0000000000e1', noTeam: 'f0000000-0000-0000-0000-0000000000e2', noConsent: 'f0000000-0000-0000-0000-0000000000e3', pv: 'f0000000-0000-0000-0000-0000000000e4', pc: 'f0000000-0000-0000-0000-0000000000e5' }
const ids = Object.values(users).map((u) => `'${u}'`).join(',')
sql(`insert into auth.users(id) values ${Object.values(users).map((u) => `('${u}')`).join(',')} on conflict do nothing;
     delete from team_members where user_id in (${ids}); delete from page_views where user_id in (${ids}); delete from client_errors where user_id in (${ids}); delete from user_consents where user_id in (${ids});
     insert into team_members(team_id, user_id) values ('${TEAM_A}', '${users.member}'), ('${TEAM_B}', '${users.member}'), ('${TEAM_A}', '${users.pv}'), ('${TEAM_A}', '${users.pc}')`)
const counts = (u) => ({ pv: Number(sql(`select count(*) from page_views where user_id = '${u}'`)), ce: Number(sql(`select count(*) from client_errors where user_id = '${u}'`)), uc: Number(sql(`select count(*) from user_consents where user_id = '${u}'`)) })
const { TERMS_VERSION, PRIVACY_VERSION } = await import(path.join(ROOT, 'src/lib/legal.js'))
// 正式リリース前(main: 現行の版 2026-09-08-2)と、正式リリース用のブランチ(feature/practice-schedule: 改定後の版 2026-12-07)の
// どちらでも実行できるよう、/terms・/privacy-policy に表示される版を判定する
const RELEASED = TERMS_VERSION === '2026-12-07'
// 記事 2026-12-08-update の実施済みの文面(v23.4.0 のリリースで finalize-release-announcement.mjs により確定。updatedAt あり)。
// 確定前(リリース前)の期待値は、確定前の記事を確かめるときのために残す
const ARTICLE_FINALIZED = /\nupdatedAt: /.test(readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../../src/content/announcements/2026-12-08-update.md'), 'utf8'))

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
const PROD_PORT = 5491, PV_PORT = 5492
const [distProd, distPv] = [await makeBuild(PROD_PORT, null), await makeBuild(PV_PORT, 'preview')]
const servers = [await serve(distProd, PROD_PORT), await serve(distPv, PV_PORT)]
const PROD = `http://localhost:${PROD_PORT}`, PV = `http://localhost:${PV_PORT}`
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
const readIds = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('announcementsRead.v1') ?? '[]'))
const menuButton = (page) => page.locator('header button[aria-label^="メニュー"]')
const unreadCards = (page) => page.locator('main ul li a:has(.bg-primary.rounded-full)')
const TITLE = 'プロ版リリースおよびアプリアップデートのお知らせ'
const ORDER = [TITLE, '【テスト記事】Markdownの表示確認(画像あり)', '【テスト記事】メンテナンスのお知らせ(画像なし)', '【テスト記事】セキュリティ情報の表示確認', '【テスト記事】不正なHTML・URLの無害化の確認']

try {
  // ===== 1. スマートフォン(本番用のビルド・チームに所属している利用者) =====
  const before = counts(users.member)
  let state
  {
    const { ctx, page, pageErrors, dialogs, logs } = await device(users.member, { team: TEAM_A })
    await page.goto(`${PROD}/games`)
    await page.getByRole('link', { name: 'GAMES' }).waitFor({ timeout: 20000 })
    await sleep(800)
    const label = await menuButton(page).getAttribute('aria-label')
    check('メニュー: 未読があると、閉じたメニューのアイコンに赤いドットを表示する', label === 'メニュー(未読のお知らせが5件あります)' && (await menuButton(page).locator('.bg-primary.rounded-full').count()) === 1, label)
    await shot(page, '01_スマホ_GAMES_メニューの赤いドット.png')

    await menuButton(page).tap()
    await page.getByRole('dialog').waitFor()
    await sleep(500)
    const first = await page.locator('[role="dialog"] nav > *').first().innerText()
    check('メニュー: 「お知らせ」をメニューの一番上に表示し、未読の赤いドットを付ける', first.startsWith('お知らせ') && (await page.locator('[role="dialog"] nav > a').first().locator('.bg-primary.rounded-full').count()) === 1, first)
    check('メニュー: ベルのアイコン', (await page.locator('[role="dialog"] nav > a').first().locator('svg.lucide-bell').count()) === 1)
    check('メニュー: 関連サイト(note)のリンクは残っている', (await page.getByText('関連サイト').count()) === 1)
    check('メニュー: 未確定の文書(特定商取引法に基づく表記・有料機能利用規約)への導線を出さない・利用規約とプライバシーポリシーは表示', (await page.locator('[role="dialog"] a[href="/legal/tokushoho"], [role="dialog"] a[href="/legal/paid-terms"]').count()) === 0 && (await page.locator('[role="dialog"] a[href="/terms"]').count()) === 1 && (await page.locator('[role="dialog"] a[href="/privacy-policy"]').count()) === 1)
    await shot(page, '02_スマホ_メニュー_お知らせ_未読.png')

    await page.locator('[role="dialog"] nav > a').first().tap()
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor()
    await sleep(500)
    const titles = await page.locator('main ul li h2 span.line-clamp-2').allInnerTexts()
    check('一覧: 公開日時の新しい順に表示する', JSON.stringify(titles.map((t) => t.trim())) === JSON.stringify(ORDER), titles)
    check('一覧: 下書き・公開予定の記事は表示しない', !titles.some((t) => /下書き|公開予定/.test(t)))
    check('一覧: すべて未読(5件に赤いドット)', (await unreadCards(page).count()) === 5)
    const cardImgs = await page.locator('main ul li').evaluateAll((lis) => lis.map((li) => li.querySelectorAll('img').length))
    check('一覧: 画像のない記事は画像の枠を出さず、画像のある記事だけサムネイルを表示する', JSON.stringify(cardImgs) === '[1,1,0,0,1]', cardImgs)
    await page.evaluate(async () => { for (const img of document.querySelectorAll('main ul li img')) { img.loading = 'eager'; if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r }) } })
    const thumb = await page.locator('main ul li').first().locator('img').evaluate((img) => ({ src: img.getAttribute('src'), nw: img.naturalWidth, nh: img.naturalHeight, w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, fit: getComputedStyle(img).objectFit, cardW: img.closest('a').getBoundingClientRect().width }))
    check('一覧: 記事のカバー画像(WebP)を、切り抜かずに元の縦横比のまま、カードの幅いっぱいに表示する', thumb.src === '/announcements/2026-12-08-update/cover.webp' && thumb.nw === 1733 && thumb.fit !== 'cover' && Math.abs(thumb.w / thumb.h - thumb.nw / thumb.nh) < 0.01 * (thumb.nw / thumb.nh) && thumb.w >= thumb.cardW - 3, thumb)
    const cats = await page.locator('main ul li a > div > div > div > span:first-child').allInnerTexts()
    check('一覧: カテゴリ(UPDATE・NEWS・MAINTENANCE・SECURITY・IMPORTANT)と公開日を表示する', cats.join(',') === 'UPDATE,NEWS,MAINTENANCE,SECURITY,IMPORTANT' && (await page.locator('main ul li time').first().innerText()) === '2026年12月8日', cats)
    await shotFull(page, '03_スマホ_一覧_未読.png')

    // 記事(プロ版リリースおよびアプリアップデートのお知らせ)
    await page.getByText(TITLE).tap()
    await page.getByRole('heading', { name: TITLE, level: 1 }).waitFor()
    await page.getByRole('heading', { name: 'アップデート実施日時' }).waitFor()
    await sleep(500)
    check('詳細: 本文を表示した時点でその記事を既読にする', JSON.stringify(await readIds(page)) === '["2026-12-08-update"]')
    check('詳細: 戻るボタン・カテゴリ・公開日・タイトル・本文・関連リンク', (await page.getByRole('link', { name: 'お知らせ一覧' }).count()) === 1 && (await page.locator('article header').innerText()).includes('UPDATE') && (await page.locator('article header').innerText()).includes('2026年12月8日') && (await page.getByRole('heading', { name: '関連リンク' }).count()) === 1)
    await page.evaluate(async () => { for (const img of document.querySelectorAll('article img')) { img.loading = 'eager'; if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r }) } })
    await sleep(300)
    const art = await page.locator('article img').evaluateAll((list) => list.map((img) => ({ src: img.getAttribute('src'), nw: img.naturalWidth, nh: img.naturalHeight, w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, alt: img.alt, parentW: img.closest('article').getBoundingClientRect().width })))
    check('詳細: メインビジュアル(カバー画像)と機能紹介の画像4枚を表示する', art.length === 5 && art[0].src === '/announcements/2026-12-08-update/cover.webp' && art[0].alt === 'BASKETBALL STATS UPDATE アップデートのお知らせ' && art.every((i) => i.nw > 0 && i.alt), art)
    check('詳細: 画像は元の縦横比のまま・記事の幅に収まる', art.every((i) => Math.abs(i.w / i.h - i.nw / i.nh) < 0.02 * (i.nw / i.nh) && i.w <= i.parentW + 0.5), art)
    check('詳細: 機能紹介の画像のキャプション(開発中の画面イメージ)', (await page.locator('article figcaption').allInnerTexts()).filter((t) => t.includes('開発中の画面イメージ')).length === 4)
    check(`詳細: 改定後の利用規約・プライバシーポリシー(版ごとのURL)へのリンク${ARTICLE_FINALIZED ? '(実施済みの文面: 施行した版 2026-12-07-3 と、事前にお知らせした版 2026-12-07-2)' : ''}`, (await page.locator('article a[href="/terms/2026-12-07"]').count()) >= 2 && (ARTICLE_FINALIZED ? (await page.locator('article a[href="/privacy-policy/2026-12-07-3"]').count()) >= 2 && (await page.locator('article a[href="/privacy-policy/2026-12-07-2"]').count()) >= 1 : (await page.locator('article a[href="/privacy-policy/2026-12-07-2"]').count()) >= 2) && (await page.locator('article a[href*="upcoming"]').count()) === 0)
    const tables = await page.locator('article table').evaluateAll((list) => list.map((t) => ({ tw: t.scrollWidth, ww: t.parentElement.clientWidth, heads: [...t.querySelectorAll('th')].map((th) => th.innerText.trim()).join('/') })))
    // 実施済みの文面では日時の表がなく、比較表の見出しに版の日付が付く(改定前(2026年9月8日の版)/改定後(2026年12月9日施行の版))
    const cmpTables = ARTICLE_FINALIZED ? tables : tables.slice(1)
    check(`詳細: 表(${ARTICLE_FINALIZED ? '' : '日時・'}利用規約・プライバシーポリシーの比較表)はスマートフォンの幅に収まる(横スクロールなし)`, tables.length === (ARTICLE_FINALIZED ? 2 : 3) && tables.every((t) => t.tw <= t.ww + 1) && cmpTables.length === 2 && cmpTables.every((t) => /^改定項目\/改定前[^/]*\/改定後[^/]*$/.test(t.heads)), tables)
    const articleText = await page.locator('article').innerText()
    if (ARTICLE_FINALIZED) check('詳細(実施済みの文面): 実施日と施行日を表示し、「予告版」「本日夜」・実施前の予定の表記がない', articleText.includes('2026年12月9日(日本時間)にアップデートを実施しました') && articleText.includes('施行日: 2026年12月9日') && !/予告版|本日夜|予定しているアップデート/.test(articleText))
    else check('詳細: 指定の文言・日時(12/8 23:59まで・12/9 0:00から)を表示し、「予告版」「本日夜」の表記がない', articleText.includes('改定後の利用規約およびプライバシーポリシーは、2026年12月9日0:00に予定しているアップデートの実施後から適用されます。アップデート実施前までは、現行の利用規約およびプライバシーポリシーが適用されます。') && articleText.includes('2026年12月8日23:59まで') && articleText.includes('2026年12月9日0:00から') && !/予告版|本日夜/.test(articleText))
    check('詳細: 横にはみ出さない(横スクロールが出ない)', (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390)
    if (ARTICLE_FINALIZED) check('詳細(実施済みの文面): updatedAt があるので更新日を表示する', (await page.locator('article header').innerText()).includes('更新'))
    else check('詳細: 更新日は updatedAt がないときは表示しない', !(await page.locator('article header').innerText()).includes('更新'))
    await shotFull(page, '04_スマホ_詳細_記事_プロ版リリース.png')
    // 全体のスクリーンショットは高さに上限があるため、記事の後半(規約の改定・料金)と比較表は別に撮る
    await page.getByRole('heading', { name: '利用規約・プライバシーポリシーの改定' }).scrollIntoViewIfNeeded()
    const T0 = ARTICLE_FINALIZED ? 0 : 1 // 比較表の位置(実施済みの文面では日時の表がない)
    await page.locator('article table').nth(T0).screenshot({ path: path.join(SHOTS, '04b_スマホ_比較表_利用規約.png') })
    await page.locator('article table').nth(T0 + 1).screenshot({ path: path.join(SHOTS, '04c_スマホ_比較表_プライバシーポリシー.png') })
    await page.locator('.announcement-body').screenshot({ path: path.join(SHOTS, '04d_スマホ_記事本文_全体.png') })

    await page.getByRole('link', { name: 'お知らせ一覧' }).tap()
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor()
    await sleep(300)
    check('一覧: 読んだ記事の赤いドットが消える(残り4件)', (await unreadCards(page).count()) === 4 && (await menuButton(page).getAttribute('aria-label')) === 'メニュー(未読のお知らせが4件あります)')

    // 画像のある記事
    await page.getByText('【テスト記事】Markdownの表示確認(画像あり)').tap()
    await page.getByText('本文の終わりです。').waitFor()
    const lazyAttrs = await page.locator('article img').evaluateAll((list) => list.map((img) => img.getAttribute('loading')))
    await page.evaluate(async () => { for (const img of document.querySelectorAll('article img')) { img.loading = 'eager'; if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r }) } })
    await sleep(300)
    const imgs = await page.locator('article img').evaluateAll((list) => list.map((img) => ({ src: img.getAttribute('src'), nw: img.naturalWidth, nh: img.naturalHeight, w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, loading: img.getAttribute('loading'), alt: img.alt, parentW: img.closest('article').getBoundingClientRect().width })))
    check('画像: メインビジュアルと本文中の画像(3枚)を表示する', imgs.length === 4 && imgs.every((i) => i.nw > 0), imgs)
    check('画像: 元の縦横比を保つ(誤差2%未満)', imgs.every((i) => Math.abs(i.w / i.h - i.nw / i.nh) < 0.02 * (i.nw / i.nh)), imgs)
    check('画像: 画面(記事の幅)からはみ出さない', imgs.every((i) => i.w <= i.parentW + 0.5), imgs)
    check('画像: 本文中の画像は遅延読み込み(loading="lazy")・代替テキストあり', lazyAttrs.slice(1).every((l) => l === 'lazy') && imgs.slice(1).every((i) => i.alt), lazyAttrs)
    check('画像: キャプションを表示する', (await page.locator('article figcaption').count()) === 2)
    check('詳細: 更新日(updatedAt)を表示する', (await page.locator('article header').innerText()).includes('更新: 2026年12月3日'))
    const tableBox = await page.locator('article table').evaluate((t) => ({ tw: t.getBoundingClientRect().width, ww: t.parentElement.getBoundingClientRect().width, overflow: getComputedStyle(t.parentElement).overflowX }))
    check('表: 長い表は枠の中で横にスクロールし、画面からはみ出さない', tableBox.overflow === 'auto' && tableBox.ww <= 390, tableBox)
    const ext = await page.locator('article a[href="https://example.com/"]').first().evaluate((a) => ({ target: a.target, rel: a.rel }))
    check('リンク: 外部リンクは新しいタブ・noopener noreferrer', ext.target === '_blank' && ext.rel === 'noopener noreferrer', ext)
    const docWidth = await page.evaluate(() => document.documentElement.scrollWidth)
    check('レイアウト: 横にはみ出さない(横スクロールが出ない)', docWidth <= 390, docWidth)
    await shotFull(page, '05_スマホ_詳細_画像あり_Markdown各種.png')

    // アプリ内リンク(画面を読み込み直さずに移動する)
    await page.evaluate(() => { window.__spa = 1 })
    await page.locator('article a[href="/terms/2026-12-07"]').first().tap()
    await page.getByText(RELEASED ? '2026年12月9日施行の利用規約' : '改定後の利用規約(アップデート実施後から適用)').waitFor()
    check('リンク: アプリ内リンクは画面を読み込み直さずに移動する', (await page.evaluate(() => window.__spa)) === 1)
    const termsText = await page.locator('main').innerText()
    const PRE_NOTE = '改定後の利用規約およびプライバシーポリシーは、2026年12月9日0:00に予定しているアップデートの実施後から適用されます。アップデート実施前までは、現行の利用規約およびプライバシーポリシーが適用されます。'
    if (RELEASED) check('版ごとの利用規約(正式リリース後): 施行日・施行済みの案内・同意にならないこと・最新の版へのリンクを表示し、「適用前」の案内を出さない', termsText.includes('版: 2026-12-07') && termsText.includes('施行日: 2026年12月9日') && termsText.includes('この版は、2026年12月9日のアップデートから施行されています。') && termsText.includes('同意したことにはなりません') && (await page.locator('main a[href="/terms"]').count()) >= 1 && !termsText.includes('アップデート実施後から適用') && !termsText.includes(PRE_NOTE) && !/予告版|施行予定|適用開始/.test(termsText), termsText.slice(0, 400))
    else check('改定後の利用規約: アップデート実施後から適用・それまでは現行の規約・同意が必要になること・現行の規約へのリンクを明記', termsText.includes(PRE_NOTE) && termsText.includes('版: 2026-12-07') && termsText.includes('適用開始: 2026年12月9日0:00') && termsText.includes('同意をお願いします') && termsText.includes('同意したことにはなりません') && (await page.locator('main a[href="/terms"]').count()) >= 1 && !/予告版|施行予定/.test(termsText))
    check('改定後の利用規約: 改定後の条文(第5条の2・スケジュール共有リンク)を表示する', termsText.includes('第5条の2(利用条件のある機能)') && termsText.includes('スケジュール共有リンク'))
    await shot(page, '06_スマホ_改定後_利用規約.png')
    const ss = await page.evaluate(() => ({ t: sessionStorage.getItem('viewedTermsVersion'), p: sessionStorage.getItem('viewedPrivacyVersion'), c: localStorage.getItem('termsAndPrivacyConsent') }))
    check('改定後の規約のページ: 開いても同意ポップアップの「確認済み」の印を付けない・同意の保存を変えない', ss.t === null && ss.p === null && JSON.parse(ss.c).termsVersion === TERMS_VERSION, ss)
    await page.goto(`${PROD}/privacy-policy/2026-12-07-2`)
    await page.getByText(RELEASED ? '事前にお知らせしたプライバシーポリシー(施行されていません)' : '改定後のプライバシーポリシー(アップデート実施後から適用)').waitFor()
    const privText = await page.locator('main').innerText()
    if (RELEASED) {
      check('事前にお知らせしたプライバシーポリシー(/privacy-policy/2026-12-07-2): URL・本文を維持し、施行されていない版である旨と施行した版(2026-12-07-3)へのリンクを表示', privText.includes('版: 2026-12-07-2') && privText.includes('施行されていません') && privText.includes('版 2026-12-07-3') && (await page.locator('main a[href="/privacy-policy/2026-12-07-3"]').count()) >= 1 && privText.includes('有料機能の契約者に関する記載') && privText.includes('(7) スケジュール調整・出欠管理の機能に関する情報') && !privText.includes('アップデート実施後から適用') && !privText.includes('施行日: 2026年12月9日'), privText.slice(0, 500))
      await page.goto(`${PROD}/privacy-policy/2026-12-07-3`)
      await page.getByText('2026年12月9日施行のプライバシーポリシー').waitFor()
      const p3 = await page.locator('main').innerText()
      check('施行する版のプライバシーポリシー(/privacy-policy/2026-12-07-3): 施行日・施行済みの案内・決済の記載なし・スケジュールの記載あり', p3.includes('版: 2026-12-07-3') && p3.includes('施行日: 2026年12月9日') && p3.includes('この版は、2026年12月9日のアップデートから施行されています。') && !/Stripe|確定前|有料機能の契約者/.test(p3) && p3.includes('(7) スケジュール調整・出欠管理の機能に関する情報') && !p3.includes('アップデート実施後から適用'), p3.slice(0, 400))
      const ss3 = await page.evaluate(() => ({ p: sessionStorage.getItem('viewedPrivacyVersion') }))
      check('版ごとのプライバシーポリシー(2026-12-07-2・2026-12-07-3): 開いても同意ポップアップの「確認済み」の印を付けない', ss3.p === null, ss3)
    }
    else check('改定後のプライバシーポリシー: アップデート実施後から適用されることを明記し、改定後の内容を表示する', privText.includes('改定後の利用規約およびプライバシーポリシーは、2026年12月9日0:00に予定しているアップデートの実施後から適用されます。アップデート実施前までは、現行の利用規約およびプライバシーポリシーが適用されます。') && privText.includes('版: 2026-12-07-2') && privText.includes('現行のプライバシーポリシー') && privText.includes('有料機能の契約者に関する記載') && privText.includes('(7) スケジュール調整・出欠管理の機能に関する情報') && !/予告版|施行予定/.test(privText))
    await shot(page, '07_スマホ_改定後_プライバシーポリシー.png')
    for (const old of ['/terms/upcoming', '/privacy-policy/upcoming']) {
      await page.goto(`${PROD}${old}`)
      await sleep(1500)
      const t = await page.locator('body').innerText()
      check(`旧URL ${old}: 予告版・改定後のページを表示しない(ルートを削除済み)`, !t.includes('予告版') && !t.includes('アップデート実施後から適用') && !t.includes('第5条の2'), t.slice(0, 120))
    }
    await page.goto(`${PROD}/terms`)
    await page.getByRole('heading', { name: '利用規約' }).waitFor()
    const cur = await page.locator('main').innerText()
    if (RELEASED) check('利用規約(正式リリース用のブランチ): /terms は改定後の版・「アップデート実施後から適用」の案内を含まない', cur.includes('第5条の2') && !cur.includes('予告版') && !cur.includes('アップデート実施後から適用'))
    else check('現行の利用規約: 現行の版(最終更新日 2026年9月8日)のまま・改定後の条文や案内を含まない', cur.includes('最終更新日: 2026年9月8日') && !cur.includes('第5条の2') && !cur.includes('予告版') && !cur.includes('アップデート実施後から適用'))
    await page.goto(`${PROD}/privacy-policy`)
    await page.getByRole('heading', { name: 'プライバシーポリシー' }).waitFor()
    { const t = await page.locator('main').innerText()
      if (RELEASED) check('プライバシーポリシー(正式リリース用のブランチ): /privacy-policy は改定後の版・「アップデート実施後から適用」の案内を含まない', t.includes('(7) スケジュール調整') && !t.includes('予告版') && !t.includes('アップデート実施後から適用'))
      else check('現行のプライバシーポリシー: 現行の版(最終更新日 2026年9月8日)のまま・改定後の内容や案内を含まない', t.includes('最終更新日: 2026年9月8日') && !t.includes('予告版') && !t.includes('アップデート実施後から適用') && !t.includes('(7) スケジュール調整')) }

    // 不正な HTML・URL
    await page.goto(`${PROD}/announcements/test-unsafe-content`)
    await page.getByText('SAFE_TAIL_MARKER', { exact: false }).waitFor()
    await sleep(800)
    const unsafe = await page.evaluate(() => ({
      xss: window.__xss ?? null,
      scripts: document.querySelectorAll('article script, article iframe, article style').length,
      bad: [...document.querySelectorAll('article a')].map((a) => a.getAttribute('href')).filter((h) => !/^\/(?!\/)/.test(h ?? '')),
      hidden: getComputedStyle(document.body).display,
    }))
    check('無害化: 本文のスクリプト・HTML は実行・表示しない(alert・window の書き換えなし)', unsafe.xss === null && unsafe.scripts === 0 && dialogs.length === 0 && unsafe.hidden !== 'none', { unsafe, dialogs })
    check('無害化: javascript:・data:・vbscript:・//… のリンクは作らない', unsafe.bad.length === 0, unsafe.bad)
    await shotFull(page, '08_スマホ_詳細_不正なHTML_URLの無害化.png')

    // 残りの記事を読む → すべて既読
    for (const id of ['test-text-only', 'test-security-notice']) {
      await page.goto(`${PROD}/announcements/${id}`)
      await page.locator('.announcement-body').waitFor()
      await sleep(300)
    }
    await shotFull(page, '09_スマホ_詳細_画像なし_テスト記事.png')
    await page.goto(`${PROD}/games`)
    await page.getByRole('link', { name: 'GAMES' }).waitFor()
    await sleep(500)
    check('既読: すべて読むとメニューのアイコンの赤いドットが消える', (await menuButton(page).getAttribute('aria-label')) === 'メニュー' && (await menuButton(page).locator('.bg-primary.rounded-full').count()) === 0)
    await menuButton(page).tap()
    await page.getByRole('dialog').waitFor()
    await sleep(400)
    check('既読: メニュー内の「お知らせ」の赤いドットも消える', (await page.locator('[role="dialog"] nav > a').first().locator('.bg-primary.rounded-full').count()) === 0)
    await shot(page, '10_スマホ_メニュー_すべて既読.png')
    await page.keyboard.press('Escape')

    // 存在しない・公開前・下書き
    for (const id of ['test-draft', 'test-scheduled', 'no-such-article']) {
      await page.goto(`${PROD}/announcements/${id}`)
      await page.getByText('お知らせが見つかりません').waitFor({ timeout: 8000 }).catch(() => {})
      check(`存在しない記事: /announcements/${id} は「お知らせが見つかりません」と表示する`, (await page.getByText('お知らせが見つかりません').count()) === 1)
    }
    await shot(page, '11_スマホ_記事が見つからない.png')

    // 既存の画面(回帰)
    const seen = []
    for (const [p, name] of [['/games', 'GAMES'], ['/practice', 'PRACTICE'], ['/players', 'PLAYERS'], ['/leaders', 'LEADERS'], ['/team', 'TEAM']]) {
      await page.goto(`${PROD}${p}`)
      await page.getByRole('link', { name, exact: true }).waitFor()
      await sleep(700)
      if (page.url().endsWith(p)) seen.push(name)
    }
    check('既存の画面: GAMES・PRACTICE・PLAYERS・LEADERS・TEAM を表示できる(エラーなし)', seen.length === 5 && pageErrors.length === 0, { seen, pageErrors })
    // ローカルには Realtime のサーバーがないため、その接続エラー(既存の画面が使うもの)だけは除く
    const consoleErrors = logs.filter((l) => l.startsWith('error') && !/realtime\/v1\/websocket/.test(l))
    info('コンソール: ローカルに Realtime のサーバーがないことによる接続エラー(除外)', logs.filter((l) => /realtime\/v1\/websocket/.test(l)).length + '件')
    check('コンソールにエラーが出ていない(ローカルの Realtime の接続エラーを除く)', consoleErrors.length === 0, consoleErrors)
    state = await ctx.storageState()
    await ctx.close()
  }

  // ===== 2. ブラウザの再起動・チームの切り替え =====
  {
    const { ctx, page, pageErrors } = await device(users.member, { team: TEAM_A, storageState: state })
    await page.goto(`${PROD}/games`)
    await page.getByRole('link', { name: 'GAMES' }).waitFor()
    await sleep(600)
    check('再起動後: 既読の状態を保ち、赤いドットは出ない', (await menuButton(page).getAttribute('aria-label')) === 'メニュー' && (await readIds(page)).length === 5)
    await page.goto(`${PROD}/team`)
    await page.getByRole('button', { name: /チームを切り替える/ }).tap()
    await page.getByText('TEAM B', { exact: true }).last().tap()
    await sleep(1500)
    const active = await page.evaluate(() => localStorage.getItem('activeTeamId'))
    check('チームの切り替え: TEAM B に切り替わる', active === TEAM_B, active)
    check('チームの切り替え: 既読の状態は変わらない(赤いドットは出ない)', (await menuButton(page).getAttribute('aria-label')) === 'メニュー' && (await readIds(page)).length === 5)
    await page.goto(`${PROD}/announcements`)
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor()
    await sleep(300)
    check('チームの切り替え: 一覧の未読の印も出ない', (await unreadCards(page).count()) === 0 && pageErrors.length === 0, pageErrors)
    state = await ctx.storageState()
    await ctx.close()
  }

  // ===== 3. 公開予定の記事が公開日時を迎えたとき =====
  {
    const { ctx, page } = await device(users.member, { team: TEAM_B, storageState: state, time: new Date('2099-01-01T00:00:10+09:00') })
    await page.goto(`${PROD}/games`)
    await page.getByRole('link', { name: 'GAMES' }).waitFor()
    await sleep(600)
    check('公開予定: 公開日時を過ぎると一覧に加わり、新着として赤いドットを表示する', (await menuButton(page).getAttribute('aria-label')) === 'メニュー(未読のお知らせが1件あります)')
    await page.goto(`${PROD}/announcements`)
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor()
    check('公開予定: 公開後は一番上(新しい順)に表示する', (await page.locator('main ul li h2 span.line-clamp-2').first().innerText()).includes('公開予定'))
    await ctx.close()
  }

  // ===== 4. 記録・同意への影響 =====
  {
    const after = counts(users.member)
    const paths = sql(`select string_agg(distinct path, ',' order by path) from page_views where user_id = '${users.member}'`)
    info('ページ表示の記録(本番用のビルド)', paths)
    check('記録: 本番用のビルドではお知らせの表示もページ表示として記録する(パスは /announcements/:id の形。記事IDを含めない。改定後の規約は版ごとのパス)', paths.includes('/announcements') && paths.includes('/announcements/:id') && paths.includes('/terms/2026-12-07') && paths.includes('/privacy-policy/2026-12-07-2') && !/test-|2026-12-08-update|no-such/.test(paths), paths)
    check('同意の記録: お知らせ・改定後の規約のページの閲覧で user_consents を作らない', after.uc === before.uc, { before, after })
    check('エラーの記録: client_errors を作らない', after.ce === before.ce, { before, after })
  }

  // ===== 5. チームに所属していない利用者・同意前の利用者 =====
  {
    const { ctx, page, pageErrors } = await device(users.noTeam, { team: null })
    await page.goto(`${PROD}/announcements`)
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor({ timeout: 15000 })
    await page.getByText(TITLE).tap()
    await page.getByRole('heading', { name: 'アップデート実施日時' }).waitFor()
    check('チームに所属していなくてもお知らせを閲覧できる(新たな認証・チームへの所属は不要)', pageErrors.length === 0, pageErrors)
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.noConsent, { team: null, consent: false })
    await page.goto(`${PROD}/announcements/2026-12-08-update`)
    await page.getByRole('heading', { name: 'アップデート実施日時' }).waitFor({ timeout: 15000 })
    await page.goto(`${PROD}/terms/2026-12-07`)
    await page.getByText(RELEASED ? '2026年12月9日施行の利用規約' : '改定後の利用規約(アップデート実施後から適用)').waitFor()
    await page.goto(`${PROD}/privacy-policy/2026-12-07-2`)
    await page.getByText(RELEASED ? '事前にお知らせしたプライバシーポリシー(施行されていません)' : '改定後のプライバシーポリシー(アップデート実施後から適用)').waitFor()
    await sleep(1500)
    const c = counts(users.noConsent)
    const ls = await page.evaluate(() => ({ consent: localStorage.getItem('termsAndPrivacyConsent'), t: sessionStorage.getItem('viewedTermsVersion') }))
    check('同意前の利用者: お知らせ・改定後の規約のページを開いても同意の記録(user_consents・端末の同意)を作らない', c.uc === 0 && ls.consent === null && ls.t === null, { c, ls })
    await ctx.close()
  }

  // ===== 6. Preview 用のビルド(記録の抑止を維持) =====
  {
    const b = counts(users.pv)
    const { ctx, page, logs } = await device(users.pv, { team: TEAM_A })
    await page.goto(`${PV}/games`)
    await page.getByRole('link', { name: 'GAMES' }).waitFor()
    await page.goto(`${PV}/announcements`)
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor()
    await page.getByText(TITLE).tap()
    await page.getByRole('heading', { name: 'アップデート実施日時' }).waitFor()
    await page.goto(`${PV}/terms/2026-12-07`)
    await page.getByText(RELEASED ? '2026年12月9日施行の利用規約' : '改定後の利用規約(アップデート実施後から適用)').waitFor()
    await sleep(1500)
    const a = counts(users.pv)
    check('Preview: お知らせ・改定後の規約のページを開いてもページ表示・同意・エラーを本番DBに記録しない', a.pv === b.pv && a.uc === b.uc && a.ce === b.ce, { b, a })
    check('Preview: 記録しないことをコンソールに出す(既存の処理のまま)', logs.some((l) => l.includes('[preview]')), logs.slice(-5))
    await ctx.close()
  }

  // ===== 7. PC・ダークモードの表示 =====
  {
    const { ctx, page } = await device(users.pc, { team: TEAM_A, view: DESKTOP })
    await page.goto(`${PROD}/announcements`)
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor()
    await sleep(500)
    await shotFull(page, '12_PC_一覧.png')
    await page.goto(`${PROD}/announcements/test-markdown-showcase`)
    await page.getByText('本文の終わりです。').waitFor()
    await page.evaluate(async () => { for (const img of document.querySelectorAll('article img')) { img.loading = 'eager'; if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r }) } })
    const w = await page.locator('.announcement-body').evaluate((e) => e.getBoundingClientRect().width)
    check('PC: 本文が横に広がりすぎない(本文の幅 520px 以下)', w <= 520, w)
    await shotFull(page, '13_PC_詳細_画像あり.png')
    await page.goto(`${PROD}/announcements/2026-12-08-update`)
    await page.getByRole('heading', { name: 'アップデート実施日時' }).waitFor()
    await page.evaluate(async () => { for (const img of document.querySelectorAll('article img')) { img.loading = 'eager'; if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r }) } })
    const pc = await page.evaluate(() => ({ body: document.querySelector('.announcement-body').getBoundingClientRect().width, cover: document.querySelector('article > img').getBoundingClientRect().width, doc: document.documentElement.scrollWidth, vw: innerWidth, tables: [...document.querySelectorAll('article table')].every((t) => t.scrollWidth <= t.parentElement.clientWidth + 1) }))
    check('PC: 記事の本文・カバー画像は読みやすい幅に収まり、表も横にはみ出さない', pc.body <= 520 && pc.cover <= 560 && pc.doc <= pc.vw && pc.tables, pc)
    await shotFull(page, '14_PC_詳細_記事_プロ版リリース.png')
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.pc, { team: TEAM_A, dark: true })
    await page.goto(`${PROD}/announcements`)
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor()
    await sleep(500)
    const bg = await page.evaluate(() => ({ dark: document.documentElement.classList.contains('dark'), bg: getComputedStyle(document.querySelector('.app-shell')).backgroundColor, fg: getComputedStyle(document.querySelector('main h1')).color }))
    info('ダークモードの配色(.dark クラス)', JSON.stringify(bg))
    check('ダークモード: 既存の配色(.dark)で背景が暗く、文字が明るい', bg.dark && /oklch\(0\.[0-3]|rgb\((\d|[1-5]\d),/.test(bg.bg) && !/oklch\(0\.[0-3]/.test(bg.fg), bg)
    await shotFull(page, '15_ダーク_一覧.png')
    await page.goto(`${PROD}/announcements/test-markdown-showcase`)
    await page.getByText('本文の終わりです。').waitFor()
    await page.evaluate(async () => { for (const img of document.querySelectorAll('article img')) { img.loading = 'eager'; if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r }) } })
    await shotFull(page, '16_ダーク_詳細_画像あり.png')
    await page.goto(`${PROD}/terms/2026-12-07`)
    await page.getByText(RELEASED ? '2026年12月9日施行の利用規約' : '改定後の利用規約(アップデート実施後から適用)').waitFor()
    await shot(page, '17_ダーク_改定後_利用規約.png')
    await page.goto(`${PROD}/announcements/2026-12-08-update`)
    await page.getByRole('heading', { name: 'アップデート実施日時' }).waitFor()
    await page.evaluate(async () => { for (const img of document.querySelectorAll('article img')) { img.loading = 'eager'; if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r }) } })
    await shotFull(page, '18_ダーク_詳細_記事_プロ版リリース.png')
    await page.locator('article table').nth(ARTICLE_FINALIZED ? 1 : 2).screenshot({ path: path.join(SHOTS, '18b_ダーク_比較表_プライバシーポリシー.png') })
    await ctx.close()
  }
  check('画像: 外部の画像は読み込まない(このサーバー以外への画像の取得なし)', !requested.some((p) => /evil/.test(p)))
  // ===== いいね(既定で無効。Migration 046 は未適用)=====
  {
    const { ctx, page, logs, pageErrors } = await device(users.member, { team: TEAM_A })
    const rpcs = []
    page.on('request', (r) => { if (/announcement_like/.test(r.url())) rpcs.push(r.url()) })
    const notFound = []
    page.on('response', (r) => { if (r.status() === 404 && /rest\/v1/.test(r.url())) notFound.push(r.url()) })
    await page.goto(`${PROD}/announcements/2026-12-08-update`)
    await page.getByTestId('announcement-share').waitFor()
    await sleep(1500)
    check('いいね(無効): ハートを表示しない・いいねの RPC を呼ばない・404 にならない', (await page.getByTestId('announcement-like').count()) === 0 && rpcs.length === 0 && notFound.length === 0, { rpcs, notFound })
    check('いいね(無効): 記事の本文と共有ボタンは通常どおり表示する・エラーのログがない', (await page.locator('main h1').count()) === 1 && await page.getByTestId('announcement-share').isVisible() && pageErrors.length === 0 && !logs.some((l) => l.startsWith('error') && /like|404/i.test(l)), { pageErrors, logs: logs.filter((l) => l.startsWith('error')) })
    const ib = await page.getByTestId('announcement-share-header').boundingBox()
    const hb = await page.locator('main h1').boundingBox()
    const noOverlap = ib.x >= hb.x + hb.width - 1 || ib.y >= hb.y + hb.height
    check('共有アイコン(右上・スマートフォン): aria-label・44px 以上・タイトルと重ならない', (await page.getByTestId('announcement-share-header').getAttribute('aria-label')) === 'この記事を共有' && ib.width >= 44 && ib.height >= 44 && noOverlap, { ib, hb })
    await page.screenshot({ path: path.join(SHOTS, '19_スマホ_記事の右上の共有アイコン.png') })
    await page.goto(`${PROD}/announcements`)
    await page.locator('main li').first().waitFor()
    await sleep(1200)
    check('いいね(無効): お知らせの一覧にもハート・件数を表示しない・いいねの RPC を呼ばない', (await page.getByTestId('announcement-list-like').count()) === 0 && (await page.getByTestId('announcement-list-message').count()) === 0 && rpcs.length === 0, rpcs)
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, view: DESKTOP })
    await page.goto(`${PROD}/announcements/2026-12-08-update`)
    await page.getByTestId('announcement-share-header').waitFor()
    const ib = await page.getByTestId('announcement-share-header').boundingBox()
    const hb = await page.locator('main h1').boundingBox()
    check('共有アイコン(右上・PC): タイトルと重ならない', ib.x >= hb.x + hb.width - 1 || ib.y >= hb.y + hb.height, { ib, hb })
    await page.screenshot({ path: path.join(SHOTS, '20_PC_記事の右上の共有アイコン.png') })
    await ctx.close()
  }
} catch (e) {
  check('テストの実行', false, String(e?.stack ?? e))
} finally {
  await browser.close()
  for (const s of servers) s.close()
}

for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL: ${results.filter((r) => !r.startsWith('INFO')).length - fail}/${results.filter((r) => !r.startsWith('INFO')).length} PASS`)
process.exit(fail ? 1 : 0)
