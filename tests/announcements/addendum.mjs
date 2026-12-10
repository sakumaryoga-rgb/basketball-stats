// 既存の記事への追記と、未読の再表示のテスト(ローカルのみ。本番には接続しない)
//   実行: node tests/announcements/addendum.mjs [スクリーンショットの保存先]
//   前提: ローカルの DB(stack)に Migration 046 を適用済み(いいねの件数の変化で未読に戻らないことの確認に使う)
//   内容:
//     1. ビルドのプラグイン: 追記の読み込み・表示の条件(requires)・施行日の検査・置き換え、記事 2026-12-08-update の追記の内容
//     2. ブラウザ: 既読の記事に追記が公開されると未読に戻る(一覧・メニュー)/ 開くと既読 / 再読み込み後も既読 /
//        他の記事の既読は変わらない / いいねの件数の変化・いいねの操作では未読に戻らない / 記事の URL・OGP の維持
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { build } from 'vite'
import { chromium } from 'playwright-core'

process.env.VITE_ANNOUNCEMENT_LIKES = 'enabled'
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'addendum-shots'))
mkdirSync(SHOTS, { recursive: true })
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8' }).trim()
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (c) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u({ ...c, exp: 4200000000 }); return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}` }
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 400)}`}`)
const jstIso = (t) => new Date(t + 9 * 3600e3).toISOString().slice(0, 19) + '+09:00'

const REAL = '2026-12-08-update'
const ART = 'test-addendum-article'
const OTHER = 'test-addendum-other'
const USER = 'f2000000-0000-0000-0000-0000000000a1'
const OTHERS = ['f2000000-0000-0000-0000-0000000000b1', 'f2000000-0000-0000-0000-0000000000b2']

try {
  // ===== 1. ビルドのプラグイン =====
  const { announcementsPlugin } = await import(path.join(ROOT, 'vite-plugins/announcements.js'))
  const runPlugin = async (contentDir, { env = {}, privacyNext, command = 'build' } = {}) => {
    const p = announcementsPlugin({ contentDir, ...(privacyNext ? { privacyNext } : {}) })
    p.configResolved({ root: ROOT, command, env })
    const warns = []
    let error = null
    try {
      p.buildStart.call({ warn: (w) => warns.push(w), error: (e) => { throw new Error(e) }, addWatchFile() {} })
    } catch (e) {
      error = String(e.message)
    }
    if (error) return { error, warns }
    const mod = (code) => import(`data:text/javascript,${encodeURIComponent(code)}`)
    const index = await mod(p.load('\0virtual:announcements'))
    const body = await mod(p.load(`\0virtual:announcements/body/${REAL}`))
    return { warns, index: index.announcements, body }
  }
  const realMeta = (r) => r.index.find((a) => a.id === REAL)
  // 追記を公開した状態の記事フォルダ(一時的な複製。リポジトリのファイルは変えない)
  const publishedCopy = (publishedAt) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'addendum-content-'))
    cpSync(path.join(ROOT, 'src/content/announcements'), dir, { recursive: true })
    const f = path.join(dir, REAL, 'addenda', 'likes-privacy.md')
    writeFileSync(f, readFileSync(f, 'utf8').replace(/^status:.*$/m, 'status: "published"').replace(/^publishedAt:.*$/m, `publishedAt: "${publishedAt}"`))
    return dir
  }
  const PN = { version: '2026-12-20-1', path: '/privacy-policy/2026-12-20-1', effectiveLabel: '2026年12月20日' }
  const FLAGS = { VITE_PRIVACY_NEXT: 'enabled', VITE_ANNOUNCEMENT_LIKES: 'enabled' }

  {
    const r = await runPlugin('src/content/announcements', { env: FLAGS, privacyNext: PN })
    check('追記(下書き): 本番用のビルドには含めない(条件を満たすビルドでも)', !r.error && realMeta(r).addenda.length === 0 && Object.keys(r.body.addenda).length === 0, r.error ?? realMeta(r))
    const dir = publishedCopy('2026-12-20T10:00:00+09:00')
    const ok = await runPlugin(dir, { env: FLAGS, privacyNext: PN })
    const text = ok.body?.addenda?.['likes-privacy'] ?? ''
    check('追記(公開): 新版の施行・いいねの有効化のビルドでは、記事の追記として含める(公開日時付き)', !ok.error && JSON.stringify(realMeta(ok).addenda) === JSON.stringify([{ key: 'likes-privacy', publishedAt: '2026-12-20T10:00:00+09:00' }]), ok.error ?? realMeta(ok))
    check('追記の内容: いいね機能の追加とプライバシーポリシーの改定(新版のURL・施行日を lib/legalNext.js の値で置き換える)', text.includes('### お知らせへのいいね機能の追加') && text.includes('お知らせ記事に「いいね」機能を追加しました。記事一覧および記事詳細画面からご利用いただけます。') && text.includes('### プライバシーポリシーの改定') && text.includes('(/privacy-policy/2026-12-20-1)') && text.includes('施行日: 2026年12月20日') && !text.includes('{{'), text)
    check('追記の内容: スケジュール共有の改善・内部の技術情報(DB・Migration・RPC)を書かない', !/共有|スケジュール|Migration|RPC|データベース|DB/.test(text), text)
    check('追記の内容: 改定後のプライバシーポリシーへの同意(再同意)を案内する', text.includes('同意'))
    const noPrivacy = await runPlugin(dir, { env: { VITE_ANNOUNCEMENT_LIKES: 'enabled' }, privacyNext: PN })
    check('追記: 新版を施行していないビルド(VITE_PRIVACY_NEXT なし)では表示しない(警告を出す)', !noPrivacy.error && realMeta(noPrivacy).addenda.length === 0 && noPrivacy.warns.some((w) => w.includes('privacy-next')), noPrivacy)
    const noLikes = await runPlugin(dir, { env: { VITE_PRIVACY_NEXT: 'enabled' }, privacyNext: PN })
    check('追記: いいねを有効にしていないビルドでは表示しない', !noLikes.error && realMeta(noLikes).addenda.length === 0)
    const undecided = await runPlugin(dir, { env: FLAGS, privacyNext: { ...PN, effectiveLabel: '' } })
    check('追記: 新版の施行日が未定のまま公開しようとするとビルドを止める', /施行日.*未定/.test(undecided.error ?? ''), undecided.error)
    const early = await runPlugin(publishedCopy('2026-12-19T23:59:00+09:00'), { env: FLAGS, privacyNext: PN })
    check('追記: 施行日より前の公開日時はビルドを止める(施行の前に「改定しました」と表示しない)', /施行日.*より前/.test(early.error ?? ''), early.error)
    // 新版の施行日は 2026年12月10日 に確定済み(lib/legalNext.js)。検査(--check)だけを行い、リポジトリの追記は書き換えない
    const runScript = (at) => { try { return execFileSync(process.execPath, ['scripts/publish-announcement-addendum.mjs', REAL, 'likes-privacy', '--published-at', at, '--check'], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) } catch (e) { return String(e.stderr) } }
    const repoEarly = runScript('2026-12-09T23:59:00+09:00')
    check('公開のスクリプト: 施行日(2026年12月10日)より前の公開日時は拒否する', /施行日.*より前/.test(repoEarly), repoEarly)
    const repoOk = runScript('2026-12-20T10:00:00+09:00')
    check('公開のスクリプト: 施行日以降の公開日時は検査を通る(--check はリポジトリの追記を下書きのまま残す)', /検査のみ: OK/.test(repoOk) && /status: "draft"/.test(readFileSync(path.join(ROOT, 'src/content/announcements', REAL, 'addenda/likes-privacy.md'), 'utf8')), repoOk)
    const bad = mkdtempSync(path.join(tmpdir(), 'addendum-bad-'))
    cpSync(path.join(ROOT, 'src/content/announcements'), bad, { recursive: true })
    writeFileSync(path.join(bad, REAL, 'addenda', 'x.md'), '---\nstatus: "published"\npublishedAt: "2026-12-20T10:00:00+09:00"\n---\n\n## 見出し\n\n---\n\n{{UNKNOWN}}\n')
    const badR = await runPlugin(bad, { env: FLAGS, privacyNext: PN })
    check('追記の検査: 「##」の見出し・区切り線・未知の置き換えはビルドを止める(見出しと区切り線は自動で付ける)', ['###', '区切り線', '{{UNKNOWN}}'].every((s) => (badR.error ?? '').includes(s)), badR.error)
  }

  // ===== 記事の情報の維持(main と比べる) =====
  {
    const f = `src/content/announcements/${REAL}.md`
    check('記事: 本文・タイトル・ID・publishedAt・updatedAt・サムネイル・リンク(記事のファイル)は main から変更なし', git('diff', '--name-only', 'origin/main', '--', f).trim() === '')
    check('記事: カバー画像・OGP 画像(public/announcements/2026-12-08-update)は main から変更なし', git('diff', '--name-only', 'origin/main', '--', `public/announcements/${REAL}`).trim() === '')
  }

  // ===== 2. ブラウザ =====
  if (sql(`select to_regprocedure('public.set_announcement_like(text, boolean)') is not null`) !== 't') throw new Error('Migration 046 をローカルの DB(stack)に適用してから実行してください')
  const { TERMS_VERSION, PRIVACY_VERSION } = await import(path.join(ROOT, 'src/lib/legal.js'))
  const all = [USER, ...OTHERS]
  sql(`insert into auth.users(id) values ${all.map((u) => `('${u}')`).join(',')} on conflict do nothing;
       insert into announcement_like_targets(announcement_id, published_at) values ('${ART}', now() - interval '1 day'), ('${OTHER}', now() - interval '2 day') on conflict do nothing;
       delete from announcement_likes where announcement_id in ('${ART}', '${OTHER}'); delete from announcement_like_calls where user_id in (${all.map((u) => `'${u}'`).join(',')});
       delete from user_consents where user_id = '${USER}';
       insert into user_consents(user_id, terms_version, privacy_version) values ('${USER}', '${TERMS_VERSION}', '${PRIVACY_VERSION}');
       update announcement_like_settings set writes_enabled = true, required_terms_version = '${TERMS_VERSION}', required_privacy_version = '${PRIVACY_VERSION}'`)
  const likeCount = (n) => sql(`delete from announcement_likes where announcement_id = '${ART}' and user_id <> '${USER}'; ${n ? `insert into announcement_likes(announcement_id, user_id) select '${ART}', u from unnest(array[${OTHERS.slice(0, n).map((u) => `'${u}'::uuid`).join(',')}]) u` : 'select 1'}`)

  // テスト用の記事(一時的なフォルダ): 追記のある記事と、追記のない記事。追記の公開日時はビルドの20分後
  const T0 = Date.now()
  const ADD_AT = jstIso(T0 + 20 * 60e3)
  const fx = mkdtempSync(path.join(tmpdir(), 'addendum-fx-'))
  const article = (id, title, daysAgo) => `---\nid: "${id}"\ntitle: "${title}"\ndescription: "追記と未読の確認用のテスト記事です。"\ncategory: "NEWS"\npublishedAt: "${jstIso(T0 - daysAgo * 86400e3)}"\nstatus: "published"\n---\n\nもとの本文です。\n`
  writeFileSync(path.join(fx, `${ART}.md`), article(ART, '【テスト記事】追記のある記事', 1))
  writeFileSync(path.join(fx, `${OTHER}.md`), article(OTHER, '【テスト記事】追記のない記事', 2))
  mkdirSync(path.join(fx, ART, 'addenda'), { recursive: true })
  writeFileSync(path.join(fx, ART, 'addenda', 'a1.md'), `---\nstatus: "published"\npublishedAt: "${ADD_AT}"\n---\n\n### 追記のテスト\n\n追記の本文です。\n`)

  const PORT = 5495
  const envDir = mkdtempSync(path.join(tmpdir(), 'addendum-env-'))
  writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n`)
  const outDir = mkdtempSync(path.join(tmpdir(), 'addendum-dist-'))
  process.env.ANNOUNCEMENTS_EXTRA_DIR = fx
  await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), envDir, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  delete process.env.ANNOUNCEMENTS_EXTRA_DIR

  // 記事の URL・OGP(ビルドした記事のページ)
  {
    const html = readFileSync(path.join(outDir, 'announcements', REAL, 'index.html'), 'utf8')
    const meta = (p) => (new RegExp(`<meta property="${p}" content="([^"]*)"`).exec(html) ?? [])[1]
    const jpg = readFileSync(path.join(ROOT, 'public/announcements', REAL, 'cover.jpg'))
    const hash = (await import('node:crypto')).createHash('sha256').update(jpg).digest('hex').slice(0, 10)
    check('記事の URL・OGP: 正規の URL・タイトル・OGP 画像(カバー画像の JPEG から作る同じファイル名)を維持', meta('og:url') === `https://basketball-stats-mu.vercel.app/announcements/${REAL}` && meta('og:title') === 'プロ版リリースおよびアプリアップデートのお知らせ' && meta('og:image') === `https://basketball-stats-mu.vercel.app/og/announcements/${REAL}-${hash}.jpg`, { url: meta('og:url'), title: meta('og:title'), image: meta('og:image') })
  }

  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost')
    let raw = ''
    for await (const c of req) raw += c
    if (u.pathname.startsWith('/rest/v1/')) {
      const headers = { ...req.headers }; delete headers.host; delete headers['content-length']
      const r = await fetch(REST + u.pathname.replace(/^\/rest\/v1/, '') + u.search, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw })
      res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !['content-encoding', 'transfer-encoding', 'content-length'].includes(k))))
      res.end(Buffer.from(await r.arrayBuffer()))
      return
    }
    let file = path.join(outDir, decodeURIComponent(u.pathname))
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html')
    try { const data = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }); res.end(data) } catch { res.writeHead(200, { 'content-type': 'text/html' }); res.end(await readFile(path.join(outDir, 'index.html'))) }
  })
  await new Promise((r) => server.listen(PORT, r))
  const BASE = `http://localhost:${PORT}`
  const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
  try {
    const token = jwt({ role: 'authenticated', sub: USER, aud: 'authenticated' })
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    // 時計を進める(localStorage の __clockOffset ミリ秒)。追記の公開日時の前後を、同じビルド・同じ端末の既読状態で確かめる
    await ctx.addInitScript(({ token, user, consent }) => {
      const off = Number(localStorage.getItem('__clockOffset') || 0)
      if (off) {
        const R = Date
        class D extends R { constructor(...a) { super(...(a.length ? a : [R.now() + off])) } static now() { return R.now() + off } }
        window.Date = D
      }
      if (localStorage.getItem('__seeded')) return
      localStorage.setItem('__seeded', '1')
      localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: 4200000000, user: { id: user, aud: 'authenticated', role: 'authenticated', is_anonymous: true } }))
      localStorage.setItem('termsAndPrivacyConsent', JSON.stringify(consent))
    }, { token, user: USER, consent: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, agreedAt: new Date().toISOString() } })
    await ctx.route('**/auth/v1/user', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: USER, aud: 'authenticated', role: 'authenticated', is_anonymous: true }) }))
    await ctx.route('**/auth/v1/token**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: 4200000000, refresh_token: 'local', user: { id: USER } }) }))
    await ctx.route('**/auth/v1/signup**', (r) => r.abort())
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
    const menuLabel = () => page.locator('button[aria-label^="メニュー"]').first().getAttribute('aria-label')
    const unreadIn = async () => page.locator('main ul li a').evaluateAll((els) => els.filter((a) => a.querySelector('h2 .rounded-full, h2 [class*="rounded-full"]')).map((a) => a.getAttribute('href').split('/').pop()))
    const openList = async () => { await page.goto(`${BASE}/announcements`); await page.locator('main ul li').first().waitFor({ timeout: 20000 }); await page.waitForTimeout(300) }
    const openArticle = async (id) => { await page.goto(`${BASE}/announcements/${id}`); await page.locator('.announcement-body').waitFor({ timeout: 20000 }); await page.waitForTimeout(500) }
    const readStore = () => page.evaluate(() => JSON.parse(localStorage.getItem('announcementsRead.v1') || '[]'))

    // 追記の公開前: すべての記事を読む
    await openList()
    for (const id of [REAL, ART, OTHER]) await openArticle(id)
    await openList()
    check('公開前: 3件とも読むと未読なし(メニュー・一覧)', (await unreadIn()).length === 0 && (await menuLabel()) === 'メニュー', { unread: await unreadIn(), menu: await menuLabel() })
    await openArticle(ART)
    check('公開前: 追記は表示しない(区切り線・「追記」の見出しなし)', !(await page.locator('.announcement-body').innerText()).includes('追記') && (await page.locator('.announcement-body hr').count()) === 0)
    const storeBefore = await readStore()

    // 追記の公開後(時計を30分進める)
    await page.evaluate(() => localStorage.setItem('__clockOffset', String(30 * 60e3)))
    await openList()
    check('追記の公開後: 既読だった記事が未読に戻る(一覧の赤いドット)', JSON.stringify(await unreadIn()) === JSON.stringify([ART]), await unreadIn())
    check('追記の公開後: メニューの未読のお知らせの件数に反映する(1件)', (await menuLabel()) === 'メニュー(未読のお知らせが1件あります)', await menuLabel())
    check('追記の公開後: 一覧の見出しの「未読 1件」', (await page.locator('main').innerText()).includes('未読 1件'))
    check('他の記事(追記のない記事・2026-12-08-update)の既読は変わらない', !(await unreadIn()).includes(OTHER) && !(await unreadIn()).includes(REAL))
    await page.screenshot({ path: path.join(SHOTS, 'addendum_01_一覧_追記後に未読.png') })

    // いいねの件数の変化では未読のまま・既読に戻らない
    likeCount(2)
    await openList()
    check('いいねの件数が変わっても、未読の状態は変わらない(未読のまま)', JSON.stringify(await unreadIn()) === JSON.stringify([ART]), await unreadIn())

    // 記事を開くと既読
    await openArticle(ART)
    const body = await page.locator('.announcement-body').innerText()
    check('記事: 本文の末尾に区切り線と「追記(公開日)」の見出し・追記の本文を表示する(もとの本文の後)', (await page.locator('.announcement-body hr').count()) === 1 && /追記（\d{4}年\d{1,2}月\d{1,2}日）/.test(body) && body.indexOf('もとの本文です。') < body.indexOf('追記（') && body.trim().endsWith('追記の本文です。'), body)
    check('記事: 更新日(追記の公開日)を表示する', (await page.locator('article header').innerText()).includes('更新'))
    await page.screenshot({ path: path.join(SHOTS, 'addendum_02_記事_追記.png'), fullPage: true })
    await openList()
    check('閲覧後: 未読のバッジが消える(一覧・メニュー)', (await unreadIn()).length === 0 && (await menuLabel()) === 'メニュー', { unread: await unreadIn(), menu: await menuLabel() })
    await page.reload()
    await page.locator('main ul li').first().waitFor()
    await page.waitForTimeout(300)
    check('再読み込み後も既読を維持する', (await unreadIn()).length === 0 && (await menuLabel()) === 'メニュー')
    const storeAfter = await readStore()
    check('既読の保存: 従来の記事IDの一覧に「記事ID#追記のキー」を加えるだけ(他の記事の記録は変わらない)', JSON.stringify(storeAfter) === JSON.stringify([...storeBefore, `${ART}#a1`]), { storeBefore, storeAfter })

    // いいね: 件数の変化・自分のいいねの操作でも既読のまま
    likeCount(1)
    await openArticle(ART)
    const btn = page.getByTestId('announcement-like')
    await btn.waitFor({ timeout: 15000 })
    const before = await btn.getAttribute('aria-pressed')
    await btn.tap()
    await page.waitForFunction(() => document.querySelector('[data-testid="announcement-like"]')?.getAttribute('aria-busy') !== 'true')
    await page.waitForTimeout(800)
    const dbMine = sql(`select count(*) from announcement_likes where announcement_id = '${ART}' and user_id = '${USER}'`)
    check('いいね: 追記のある記事でもいいねを登録できる(件数・状態はサーバーの記録どおり)', before === 'false' && (await btn.getAttribute('aria-pressed')) === 'true' && dbMine === '1' && (await page.getByTestId('announcement-like-count').textContent()).trim() === '2', { before, dbMine })
    likeCount(0)
    await openList()
    check('いいねの登録・件数の変化の後も既読のまま(未読に戻らない)', (await unreadIn()).length === 0 && (await menuLabel()) === 'メニュー')
    check('いいねの記録は記事IDのまま(追記の前後で同じ記事のいいね)', sql(`select string_agg(distinct announcement_id, ',') from announcement_likes where user_id = '${USER}'`) === ART)
    check('画面のエラーなし', errors.length === 0, errors)
    await ctx.close()
  } finally {
    await browser.close()
    server.close()
    sql(`delete from announcement_likes where announcement_id in ('${ART}', '${OTHER}'); delete from announcement_like_targets where announcement_id in ('${ART}', '${OTHER}'); delete from announcement_like_calls where user_id in (${all.map((u) => `'${u}'`).join(',')}); delete from user_consents where user_id = '${USER}'; update announcement_like_settings set writes_enabled = false`)
  }
} catch (e) {
  check('テストが最後まで完了する', false, String(e?.stack ?? e).slice(0, 600))
}
for (const r of results) console.log(r)
const fails = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL: ${results.length - fails}/${results.length} PASS`)
process.exit(fails ? 1 : 0)
