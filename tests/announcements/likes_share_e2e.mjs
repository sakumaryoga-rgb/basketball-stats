// お知らせのいいね・共有の確認(実際のブラウザ。ローカルの PostgreSQL・PostgREST だけを使い、本番には接続しない)
//   前提: ローカルの PostgREST(127.0.0.1:3901)・PostgreSQL(127.0.0.1:55432、DB stack)が動き、Migration 036〜046 を適用済みであること
//   実行: node tests/announcements/likes_share_e2e.mjs <スクリーンショットの保存先>
//   内容: いいねの登録・取り消し・件数・連打・再読み込み/再起動/チームの切り替え後の維持・チーム未所属・未ログイン・他の利用者・通信エラー時の復元・
//         Preview(アプリとサーバーの両方)・046 未適用/未登録の記事・共有(Web Share API・コピー・キャンセル・正規のURL・秘密情報を含まない)・
//         記事への直接アクセス(記事ごとの OGP)・チーム未所属/同意前の閲覧・スマートフォン/PC/ダークモードの表示
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { build } from 'vite'
import { chromium } from 'playwright-core'
// いいねは既定で無効(src/lib/featureFlags.js)。このテストは後続リリースの確認のため、有効にしたビルドで行う
process.env.VITE_ANNOUNCEMENT_LIKES = 'enabled'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'likes-share-shots'))
mkdirSync(SHOTS, { recursive: true })
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8' }).trim()
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (c) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u({ ...c, exp: 4200000000 }); return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 400)}`}`)

const AID = '2026-12-08-update'
const TITLE = 'プロ版リリースおよびアプリアップデートのお知らせ'
const CANONICAL = `https://basketball-stats-mu.vercel.app/announcements/${AID}`
const TEAM_A = 'aaaaaaaa-0000-0000-0000-000000000000'
const TEAM_B = 'bbbbbbbb-0000-0000-0000-000000000000'
const users = { member: 'f1000000-0000-0000-0000-0000000000a1', other: 'f1000000-0000-0000-0000-0000000000a2', noTeam: 'f1000000-0000-0000-0000-0000000000a3', pv: 'f1000000-0000-0000-0000-0000000000a4', oldConsent: 'f1000000-0000-0000-0000-0000000000a5' }
const ids = Object.values(users).map((u) => `'${u}'`).join(',')
const { TERMS_VERSION, PRIVACY_VERSION } = await import(path.join(ROOT, 'src/lib/legal.js'))
if (sql(`select to_regprocedure('public.set_announcement_like(text, boolean)') is not null`) !== 't') throw new Error('Migration 046 をローカルの DB(stack)に適用してから実行してください')
sql(`insert into auth.users(id) values ${Object.values(users).map((u) => `('${u}')`).join(',')} on conflict do nothing;
     delete from team_members where user_id in (${ids}); delete from announcement_likes;
     insert into team_members(team_id, user_id) values ('${TEAM_A}', '${users.member}'), ('${TEAM_B}', '${users.member}'), ('${TEAM_A}', '${users.other}'), ('${TEAM_A}', '${users.pv}'), ('${TEAM_A}', '${users.oldConsent}');
     delete from user_consents where user_id in (${ids});
     delete from announcement_like_calls; update announcement_like_settings set writes_enabled = false;
     insert into user_consents(user_id, terms_version, privacy_version) select u, '${TERMS_VERSION}', '${PRIVACY_VERSION}' from unnest(array['${users.member}', '${users.other}', '${users.noTeam}', '${users.pv}']::uuid[]) u`)
// 同意の記録: アプリの同意(consent.js)はサーバーの user_consents にも記録する。046 はこの記録(要求する版)を確かめてからいいねを保存する。
// oldConsent(古い版だけに同意)にはサーバーの記録を作らない
const dbCount = () => Number(sql(`select count(*) from announcement_likes where announcement_id = '${AID}'`))
const dbLiked = (u) => sql(`select count(*) from announcement_likes where announcement_id = '${AID}' and user_id = '${u}'`) === '1'

async function makeBuild(port, deployEnv) {
  const envDir = mkdtempSync(path.join(tmpdir(), 'ls-env-'))
  writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${port}\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n${deployEnv ? `VITE_DEPLOY_ENV=${deployEnv}\n` : ''}`)
  if (deployEnv) process.env.VERCEL_ENV = deployEnv
  else delete process.env.VERCEL_ENV
  const outDir = mkdtempSync(path.join(tmpdir(), 'ls-dist-'))
  process.env.ANNOUNCEMENTS_EXTRA_DIR = path.join(ROOT, 'tests/announcements/fixtures')
  await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), envDir, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  delete process.env.ANNOUNCEMENTS_EXTRA_DIR
  delete process.env.VERCEL_ENV
  return outDir
}
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
const rpcCalls = []
// Vercel と同じ順序で返す: 静的ファイル → ディレクトリの index.html → SPA(index.html)
function serve(dir, port) {
  return new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://localhost')
      let raw = ''
      for await (const c of req) raw += c
      if (u.pathname.startsWith('/rest/v1/')) {
        if (u.pathname.startsWith('/rest/v1/rpc/')) rpcCalls.push({ port, fn: u.pathname.slice(13), body: raw })
        const headers = { ...req.headers }; delete headers.host; delete headers['content-length']
        const r = await fetch(REST + u.pathname.replace(/^\/rest\/v1/, '') + u.search, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw })
        res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !['content-encoding', 'transfer-encoding', 'content-length'].includes(k))))
        res.end(Buffer.from(await r.arrayBuffer()))
        return
      }
      let file = path.join(dir, decodeURIComponent(u.pathname))
      if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html')
      try { const data = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }); res.end(data) } catch { res.writeHead(200, { 'content-type': 'text/html' }); res.end(await readFile(path.join(dir, 'index.html'))) }
    })
    s.listen(port, () => resolve(s))
  })
}
const PROD_PORT = 5493, PV_PORT = 5494
const [distProd, distPv] = [await makeBuild(PROD_PORT, null), await makeBuild(PV_PORT, 'preview')]
const servers = [await serve(distProd, PROD_PORT), await serve(distPv, PV_PORT)]
const PROD = `http://localhost:${PROD_PORT}`, PV = `http://localhost:${PV_PORT}`
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const DESKTOP = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 }
const consentRec = { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, agreedAt: new Date().toISOString() }

// user = null: ログインしていない(匿名アカウントのない)端末
async function device(user, { team = null, consent = consentRec, view = MOBILE, dark = false, share = 'none', storageState } = {}) {
  const ctx = await browser.newContext({ ...view, storageState, permissions: ['clipboard-read', 'clipboard-write'] })
  const token = user && jwt({ role: 'authenticated', sub: user, aud: 'authenticated' })
  await ctx.addInitScript(({ token, user, team, consent, dark, share }) => {
    if (dark) document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
    // Web Share API: 'none' = 非対応、'ok' = 共有の完了、'cancel' = 利用者のキャンセル(AbortError)
    window.__shared = []
    if (share === 'none') { try { delete Navigator.prototype.share; delete Navigator.prototype.canShare } catch { /* 無視 */ } }
    else navigator.share = async (data) => { window.__shared.push(data); if (share === 'cancel') throw new DOMException('cancelled', 'AbortError') }
    if (localStorage.getItem('__seeded')) return
    localStorage.setItem('__seeded', '1')
    if (token) localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: 4200000000, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    if (team) localStorage.setItem('activeTeamId', team)
    if (consent) localStorage.setItem('termsAndPrivacyConsent', JSON.stringify(consent))
  }, { token, user, team, consent, dark, share })
  if (user) {
    await ctx.route('**/auth/v1/user', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: user, aud: 'authenticated', role: 'authenticated' }) }))
    await ctx.route('**/auth/v1/token**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: 4200000000, refresh_token: 'local', user: { id: user, aud: 'authenticated', role: 'authenticated' } }) }))
  }
  // 匿名アカウントの作成(signup)は呼ばれないこと
  const signups = []
  await ctx.route('**/auth/v1/signup**', (r) => { signups.push(r.request().url()); r.abort() })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)))
  return { ctx, page, pageErrors, signups }
}
const likeBtn = (page) => page.getByTestId('announcement-like')
const likeState = (page) => page.evaluate(() => {
  const b = document.querySelector('[data-testid="announcement-like"]')
  if (!b) return null
  return { count: b.querySelector('[data-testid="announcement-like-count"]').textContent, pressed: b.getAttribute('aria-pressed'), filled: b.querySelector('svg').classList.contains('fill-red-500'), disabled: b.disabled }
})
const message = (page) => page.getByTestId('announcement-action-message').textContent()
async function openArticle(page, base = PROD, suffix = '') {
  await page.goto(`${base}/announcements/${AID}${suffix}`)
  await page.getByRole('heading', { name: 'アップデート実施日時' }).waitFor({ timeout: 20000 })
  await page.getByTestId('announcement-share').waitFor()
}
async function waitCount(page, count) {
  // 押した直後は表示を先に変える(保存中は aria-busy)。保存の完了まで待つ
  await page.waitForFunction((c) => {
    const b = document.querySelector('[data-testid="announcement-like"]')
    return b?.querySelector('[data-testid="announcement-like-count"]')?.textContent === String(c) && b.getAttribute('aria-busy') === 'false'
  }, count, { timeout: 10000 }).catch(() => {})
}

try {
  // ===== 0. Migration 046 の適用直後: 受付は停止(writes_enabled = false)。アプリの設定(VITE_ANNOUNCEMENT_LIKES=enabled)にかかわらず保存されない =====
  {
    check('適用直後の受付スイッチは無効(writes_enabled = false)', sql(`select writes_enabled from announcement_like_settings`) === 'f')
    const { ctx, page } = await device(users.member, { team: TEAM_A })
    await openArticle(page)
    await waitCount(page, 0)
    await likeBtn(page).tap()
    await page.getByText('いいねの受付を停止しています', { exact: false }).first().waitFor({ timeout: 10000 }).catch(() => {})
    await sleep(500)
    const s = await likeState(page)
    check('適用直後: 押しても保存されず「受付を停止しています」と表示し、元の表示(未いいね・0件)に戻す', (await page.getByText('いいねの受付を停止しています', { exact: false }).count()) > 0 && s.count === '0' && s.pressed === 'false' && dbCount() === 0 && sql(`select count(*) from announcement_like_calls`) === '0', s)
    await ctx.close()
  }
  sql(`update announcement_like_settings set writes_enabled = true`) // 以降は受付中(運営者の承認後の状態)で確認する

  // ===== 1. いいねの登録・取り消し(スマートフォン・チームに所属) =====
  let storage
  {
    const { ctx, page, pageErrors, signups } = await device(users.member, { team: TEAM_A })
    await openArticle(page)
    await waitCount(page, 0)
    let s = await likeState(page)
    check('件数が0のときも、アウトラインのハートと「0」を表示する', s?.count === '0' && s.pressed === 'false' && !s.filled, s)
    const box = await likeBtn(page).boundingBox()
    const sbox = await page.getByTestId('announcement-share').boundingBox()
    check('いいね・共有のボタンはスマートフォンで押しやすい大きさ(高さ 44px 以上)で、同じ行に並ぶ', box.height >= 44 && sbox.height >= 44 && Math.abs(box.y - sbox.y) < 2 && sbox.x > box.x, { box, sbox })
    await page.getByTestId('announcement-like').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOTS, '01_スマートフォン_いいね前.png') })
    await likeBtn(page).tap()
    await waitCount(page, 1)
    s = await likeState(page)
    check('初回のいいね: 赤の塗りつぶしのハート・件数 1・DB に1件', s.count === '1' && s.pressed === 'true' && s.filled && dbCount() === 1 && dbLiked(users.member), { s, db: dbCount() })
    await page.screenshot({ path: path.join(SHOTS, '02_スマートフォン_いいね後.png') })
    await likeBtn(page).tap()
    await waitCount(page, 0)
    s = await likeState(page)
    check('もう一度押すと取り消し: アウトライン・件数 0・DB から削除', s.count === '0' && s.pressed === 'false' && !s.filled && dbCount() === 0, { s, db: dbCount() })

    // 連打: 保存中は次の操作を受け付けない
    const before = rpcCalls.filter((c) => c.fn === 'set_announcement_like').length
    await page.evaluate(() => { const b = document.querySelector('[data-testid="announcement-like"]'); for (let i = 0; i < 6; i++) b.click() })
    await sleep(1500)
    const sent = rpcCalls.filter((c) => c.fn === 'set_announcement_like').length - before
    s = await likeState(page)
    check('連打(6回): 保存は1回だけ送られ、表示と DB が一致する(いいね済み・1件)', sent === 1 && s.count === '1' && s.pressed === 'true' && dbCount() === 1, { sent, s, db: dbCount() })
    // 再読み込み
    await page.reload()
    await page.getByTestId('announcement-share').waitFor({ timeout: 20000 })
    await waitCount(page, 1)
    s = await likeState(page)
    check('再読み込み後もいいねの状態と件数を維持する', s.count === '1' && s.pressed === 'true' && s.filled, s)
    // チームの切り替え(同じ匿名アカウントで、表示中のチームを B に)
    await page.evaluate((t) => localStorage.setItem('activeTeamId', t), TEAM_B)
    await page.reload()
    await page.getByTestId('announcement-share').waitFor({ timeout: 20000 })
    await waitCount(page, 1)
    s = await likeState(page)
    check('チームを切り替えても、いいねの状態と件数は変わらない', s.count === '1' && s.pressed === 'true', s)
    check('いいねの操作で匿名アカウントを新しく作らない・ページのエラーなし', signups.length === 0 && pageErrors.length === 0, { signups, pageErrors })
    const ls = await page.evaluate(() => Object.keys(localStorage).filter((k) => /like/i.test(k)))
    check('いいねの状態は端末(localStorage)に保存しない(サーバーの状態を表示する)', ls.length === 0, ls)
    storage = await ctx.storageState()
    await ctx.close()
  }
  // ブラウザ・PWA の再起動(保存されたログイン状態だけを引き継ぐ)
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, storageState: storage })
    await openArticle(page)
    await waitCount(page, 1)
    const s = await likeState(page)
    check('ブラウザ・PWA を再起動しても状態を維持する', s.count === '1' && s.pressed === 'true', s)
    await ctx.close()
  }

  // ===== 2. 複数の利用者・チーム未所属・未ログイン =====
  {
    const { ctx, page, signups } = await device(users.noTeam, { team: null })
    await openArticle(page)
    await waitCount(page, 1)
    let s = await likeState(page)
    check('チーム未所属の利用者: 合計(1件)を表示し、自分は未いいね', s.count === '1' && s.pressed === 'false', s)
    await likeBtn(page).tap()
    await waitCount(page, 2)
    s = await likeState(page)
    check('チーム未所属の利用者もいいねできる(合計 2件)', s.count === '2' && s.pressed === 'true' && dbLiked(users.noTeam) && signups.length === 0, { s, signups })
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.other, { team: TEAM_A, view: DESKTOP })
    await openArticle(page)
    await waitCount(page, 2)
    const s = await likeState(page)
    check('他の利用者から見た合計は 2件・自分の状態は未いいね(他の利用者の状態を表示しない)', s.count === '2' && s.pressed === 'false', s)
    await ctx.close()
  }
  {
    const { ctx, page, signups, pageErrors } = await device(null, { consent: null })
    await openArticle(page)
    await waitCount(page, 2)
    let s = await likeState(page)
    check('未ログイン(匿名アカウントなし)・チーム未所属・同意前でも、記事といいね数を表示する', s?.count === '2' && pageErrors.length === 0, { s, pageErrors })
    const before = rpcCalls.filter((c) => c.fn === 'set_announcement_like').length
    await likeBtn(page).tap()
    await sleep(800)
    s = await likeState(page)
    const msg = await message(page)
    check('未ログインで押すと案内を表示し、匿名アカウントを作らず・保存もしない', msg.includes('チームに参加または作成すると') && signups.length === 0 && rpcCalls.filter((c) => c.fn === 'set_announcement_like').length === before && s.count === '2' && dbCount() === 2, { msg, signups, s })
    await ctx.close()
  }

  // ===== 3. 通信エラー時の表示の復元・046 未適用・未登録の記事 =====
  {
    const { ctx, page } = await device(users.other, { team: TEAM_A })
    await page.route('**/rest/v1/rpc/set_announcement_like', (r) => r.abort('failed'))
    await openArticle(page)
    await waitCount(page, 2)
    await likeBtn(page).tap()
    await sleep(1200)
    const s = await likeState(page)
    const msg = await message(page)
    check('通信エラー: 押す前の表示(未いいね・2件)に戻し、保存できなかったことを表示する', s.count === '2' && s.pressed === 'false' && !s.filled && !s.disabled && msg.includes('いいねを保存できませんでした') && dbCount() === 2, { s, msg })
    await page.screenshot({ path: path.join(SHOTS, '03_通信エラー時.png') })
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.other, { team: TEAM_A })
    await page.route('**/rest/v1/rpc/set_announcement_like', (r) => r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'permission denied for function set_announcement_like' }) }))
    await openArticle(page)
    await waitCount(page, 2)
    await likeBtn(page).tap()
    await sleep(1000)
    const s = await likeState(page)
    check('サーバーが拒否(緊急停止中など)した場合も元の表示に戻す', s.count === '2' && s.pressed === 'false', s)
    await ctx.close()
  }
  {
    // 回数の上限(サーバーの戻り値 status = rate_limited): 元の表示に戻し、時間をおくよう案内する(DB は変わらない)
    const { ctx, page } = await device(users.other, { team: TEAM_A })
    sql(`update announcement_like_calls set calls = 30, window_start = now() where user_id = '${users.other}'; insert into announcement_like_calls(user_id, window_start, calls) select '${users.other}', now(), 30 where not exists (select 1 from announcement_like_calls where user_id = '${users.other}')`)
    await openArticle(page)
    await waitCount(page, 2)
    await likeBtn(page).tap()
    await page.getByText('短い時間に多くの操作がありました', { exact: false }).first().waitFor({ timeout: 10000 }).catch(() => {})
    const s = await likeState(page)
    check('回数の上限: 元の表示(2件)に戻し、時間をおくよう案内する(回数は増えない)', (await page.getByText('短い時間に多くの操作がありました', { exact: false }).count()) > 0 && s.count === '2' && s.pressed === 'false' && dbCount() === 2 && sql(`select calls from announcement_like_calls where user_id = '${users.other}'`) === '30', s)
    sql(`delete from announcement_like_calls where user_id = '${users.other}'`)
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.other, { team: TEAM_A })
    await page.route(/\/rest\/v1\/rpc\/get_announcement_likes?(\?|$)/, (r) => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.get_announcement_like(p_announcement_id) in the schema cache' }) }))
    await openArticle(page)
    await sleep(1200)
    check('Migration 046 の適用前: いいねの欄を表示せず、共有ボタンと記事は表示する', (await likeBtn(page).count()) === 0 && (await page.getByTestId('announcement-share').isVisible()), null)
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.other, { team: TEAM_A })
    await page.goto(`${PROD}/announcements`)
    await page.getByRole('heading', { name: 'お知らせ', level: 1 }).waitFor({ timeout: 20000 })
    await page.getByText('【テスト記事】メンテナンスのお知らせ(画像なし)').click()
    await page.getByTestId('announcement-share').waitFor()
    await sleep(1200)
    check('いいねの対象に登録されていない記事: いいねの欄を表示しない(共有は表示)', (await likeBtn(page).count()) === 0, null)
    await ctx.close()
  }

  // ===== 4. Preview(本番DBにつながっている)からの変更の防止 =====
  {
    const { ctx, page, signups } = await device(users.pv, { team: TEAM_A })
    await openArticle(page, PV)
    await waitCount(page, 2)
    const before = rpcCalls.filter((c) => c.fn === 'set_announcement_like').length
    await likeBtn(page).tap()
    await sleep(1000)
    const s = await likeState(page)
    const msg = await message(page)
    check('Preview: いいね数は表示するが、押しても保存の通信をせず「保存しません」と表示・DB は変わらない', s.count === '2' && s.pressed === 'false' && msg.includes('Preview') && rpcCalls.filter((c) => c.fn === 'set_announcement_like').length === before && dbCount() === 2 && !dbLiked(users.pv) && signups.length === 0, { s, msg })
    await page.screenshot({ path: path.join(SHOTS, '04_Preview_保存しない.png') })
    await ctx.close()
  }
  {
    // アプリの制限を通らずに(直接)送った場合も、サーバーが Origin で拒否する
    const token = jwt({ role: 'authenticated', sub: users.pv, aud: 'authenticated' })
    const send = (origin) => fetch(`${REST}/rpc/set_announcement_like`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, origin }, body: JSON.stringify({ p_announcement_id: AID, p_liked: true }) })
    const r1 = await send('https://basketball-stats-k3x9z2abc-sakumaryoga-rgbs-projects.vercel.app')
    const t1 = await r1.text()
    check('サーバー: Preview の Origin からの登録は拒否(status = preview。誤操作の防止にすぎず、環境の分離ではない)・DB は変わらない', r1.status === 200 && JSON.parse(t1)[0]?.status === 'preview' && !dbLiked(users.pv), { status: r1.status, t1 })
    const r2 = await send('https://basketball-stats-mu.vercel.app')
    const t2 = await r2.json()
    check('サーバー: 本番の Origin からは登録できる(同じ手順で Preview だけを拒否していることの確認)', r2.status === 200 && t2[0]?.status === 'ok' && dbLiked(users.pv), t2)
    await fetch(`${REST}/rpc/set_announcement_like`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, origin: 'https://basketball-stats-mu.vercel.app' }, body: JSON.stringify({ p_announcement_id: AID, p_liked: false }) })
    const anon = await fetch(`${REST}/rpc/set_announcement_like`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt({ role: 'anon' })}` }, body: JSON.stringify({ p_announcement_id: AID, p_liked: true }) })
    check('サーバー: 未ログイン(anon)からの登録は拒否', anon.status === 401 || anon.status === 403, anon.status)
    const direct = await fetch(`${REST}/announcement_likes?select=user_id`, { headers: { authorization: `Bearer ${token}` } })
    check('サーバー: いいねのテーブルを直接読めない(他の利用者の user_id を取得できない)', direct.status === 401 || direct.status === 403, direct.status)
    const forged = await fetch(`${REST}/announcement_likes`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ announcement_id: AID, user_id: users.other }) })
    check('サーバー: 他の利用者の user_id でいいねを登録できない', (forged.status === 401 || forged.status === 403) && !dbLiked(users.other), forged.status)
    const bad = await fetch(`${REST}/rpc/set_announcement_like`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, origin: 'https://basketball-stats-mu.vercel.app' }, body: JSON.stringify({ p_announcement_id: 'random-spam-id', p_liked: true }) })
    const badBody = await bad.json()
    check('サーバー: 登録されていない記事IDは拒否(status = unavailable)', bad.status === 200 && badBody[0]?.status === 'unavailable' && badBody[0]?.like_count === null && dbCount() === 2, badBody)
  }

  // ===== 5. 共有 =====
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, share: 'ok' })
    // 招待トークン・クエリ・# を含む URL で開いても、共有するのは正規のURLだけ
    await openArticle(page, PROD, '?t=SECRET_INVITE_TOKEN&team=aaaa#section')
    await page.getByTestId('announcement-share').tap()
    await sleep(500)
    const shared = await page.evaluate(() => window.__shared)
    const d = shared[0] ?? {}
    check('Web Share API: OS の共有メニューに、記事タイトル・概要・本番の正規のURLを渡す', shared.length === 1 && d.title === TITLE && d.text?.match(/^(12月9日0:00|2026年12月9日)のアップデートで/) && d.url === CANONICAL, shared)
    check('共有するURLに招待トークン・チームID・クエリ・認証情報を含まない', /^https:\/\/basketball-stats-mu\.vercel\.app\/announcements\/[a-z0-9-]+$/.test(d.url ?? '') && !/SECRET|team|token|aaaaaaaa|eyJ/.test(d.url ?? ''), d.url)
    check('共有の完了時は、コピーのメッセージを出さない', (await message(page)) === '', await message(page))
    await ctx.close()
  }
  {
    const { ctx, page, pageErrors } = await device(users.member, { team: TEAM_A, share: 'cancel' })
    await openArticle(page)
    await page.getByTestId('announcement-share').tap()
    await sleep(600)
    const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
    check('共有のキャンセル: エラーにせず、メッセージもコピーもしない', (await message(page)) === '' && pageErrors.length === 0 && clip !== CANONICAL, { msg: await message(page), clip })
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, share: 'none', view: DESKTOP })
    await openArticle(page, PV)
    const hasShare = await page.evaluate(() => typeof navigator.share)
    await page.getByTestId('announcement-share').click()
    await sleep(600)
    const clip = await page.evaluate(() => navigator.clipboard.readText())
    const msg = await message(page)
    check('Web Share API 非対応(PC): 記事のURLをコピーし「リンクをコピーしました」と表示する', hasShare === 'undefined' && clip === CANONICAL && msg === 'リンクをコピーしました', { hasShare, clip, msg })
    check('Preview で開いていても、共有・コピーするのは本番の正規のURL(Preview のURLを共有しない)', clip.startsWith('https://basketball-stats-mu.vercel.app/') && !clip.includes('localhost'), clip)
    await page.getByTestId('announcement-like').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOTS, '05_PC_コピー後.png') })
    await ctx.close()
  }

  // ===== 6. 記事への直接アクセス・OGP・同意前の閲覧 =====
  {
    const html = await (await fetch(`${PROD}/announcements/${AID}`)).text()
    const meta = (p) => html.match(new RegExp(`<meta (?:property|name)="${p}" content="([^"]*)"`))?.[1]
    check('記事のURLへの直接アクセス: 記事ごとの OGP(タイトル・概要・URL・画像)を返す', meta('og:title') === TITLE && meta('og:url') === CANONICAL && meta('og:type') === 'article' && /^(12月9日0:00|2026年12月9日)/.test(meta('og:description') ?? '') && /^https:\/\/basketball-stats-mu\.vercel\.app\/og\/announcements\/2026-12-08-update-[0-9a-f]{10}\.jpg$/.test(meta('og:image') ?? '') && meta('twitter:title') === TITLE, { t: meta('og:title'), u: meta('og:url'), i: meta('og:image') })
    const img = await fetch(`${PROD}${new URL(meta('og:image')).pathname}`)
    check('OGP の画像(JPEG)が配信される', img.status === 200 && (await img.arrayBuffer()).byteLength > 10000, img.status)
    const other = await (await fetch(`${PROD}/announcements/no-such-article`)).text()
    check('記事のない URL は通常の index.html(サイト共通の OGP)を返す', other.includes('<meta property="og:title" content="BASKETBALL STATS"'), null)
    const fixture = await (await fetch(`${PROD}/announcements/test-text-only`)).text()
    check('テスト記事・下書きの OGP ページは作らない', !fixture.includes('【テスト記事】'), null)
  }
  {
    const old = { termsVersion: '2026-09-08', privacyVersion: '2026-09-08-2', agreedAt: '2026-09-10T00:00:00.000Z' }
    const { ctx, page } = await device(users.oldConsent, { team: TEAM_A, consent: old })
    await openArticle(page)
    await sleep(800)
    const dialogOnArticle = await page.getByRole('alertdialog').count()
    // サーバー側の同意の確認(046): 最新の版に同意していない匿名アカウントのいいねは保存されず、案内を表示する
    await page.getByTestId('announcement-like').first().tap()
    await page.getByText('最新の利用規約・プライバシーポリシーへの同意が必要です', { exact: false }).first().waitFor({ timeout: 10000 }).catch(() => {})
    check('最新の版に未同意: いいねはサーバーで拒否され、同意が必要と案内する(DB に保存しない)', (await page.getByText('最新の利用規約・プライバシーポリシーへの同意が必要です', { exact: false }).count()) > 0 && !dbLiked(users.oldConsent))
    await page.goto(`${PROD}/terms/2026-12-07`)
    await sleep(1200)
    const dialogOnRevised = await page.getByRole('alertdialog').count()
    await page.goto(`${PROD}/games`)
    await sleep(2000)
    const dialogOnGames = await page.getByRole('alertdialog').count()
    check('改定後の規約への同意前: 記事(共有されたURL)・版ごとの規約のページは同意の画面なしで読める', dialogOnArticle === 0 && dialogOnRevised === 0, { dialogOnArticle, dialogOnRevised })
    check('同意前: 他の画面(GAMES)では、これまでどおり再同意の画面を表示する', dialogOnGames === 1, dialogOnGames)
    await ctx.close()
  }

  // ===== 7. ダークモード・PC の表示 =====
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, dark: true })
    await openArticle(page)
    await waitCount(page, 2)
    await page.getByTestId('announcement-like').scrollIntoViewIfNeeded()
    await sleep(300)
    const colors = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="announcement-like"]')
      return { dark: document.documentElement.classList.contains('dark'), bg: getComputedStyle(b).backgroundColor, fg: getComputedStyle(b).color, heart: getComputedStyle(b.querySelector('svg')).fill }
    })
    check('ダークモード: ボタンは暗い背景・明るい文字、いいね済みのハートは赤', colors.dark && colors.heart !== 'none' && colors.bg !== colors.fg, colors)
    await page.screenshot({ path: path.join(SHOTS, '06_ダークモード_いいね済み.png') })
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.other, { team: TEAM_A, view: DESKTOP })
    await openArticle(page)
    await waitCount(page, 2)
    await page.getByTestId('announcement-like').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOTS, '07_PC_いいね前.png') })
    await ctx.close()
  }
  // ===== 8. 記事の右上の共有アイコン =====
  const overlap = (a, b) => !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y)
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, share: 'ok' })
    await openArticle(page, PROD, '?t=SECRET_INVITE_TOKEN#x')
    const icon = page.getByTestId('announcement-share-header')
    const label = await icon.getAttribute('aria-label')
    const ib = await icon.boundingBox()
    const hb = await page.locator('main h1').boundingBox()
    const style = await icon.evaluate((b) => ({ bg: getComputedStyle(b).backgroundColor, text: b.textContent.trim(), svg: b.querySelector('svg')?.classList.contains('lucide-share2') || b.querySelector('svg')?.classList.contains('lucide-share-2') }))
    check('共有アイコン(右上): Share2 のアイコンだけ(文字なし・背景の塗りつぶしなし)・aria-label・タップできる範囲 44px 以上', label === 'この記事を共有' && style.text === '' && style.svg && /rgba\(0, 0, 0, 0\)|transparent/.test(style.bg) && ib.width >= 44 && ib.height >= 44, { label, style, ib })
    check('共有アイコン(右上・スマートフォン): 記事タイトルと重ならず、タイトルの右側(画面の右端の内側)にある', !overlap(ib, hb) && ib.x >= hb.x + hb.width - 1 && ib.x + ib.width <= 390 && ib.y < hb.y + hb.height, { ib, hb })
    await page.screenshot({ path: path.join(SHOTS, '08_スマートフォン_記事の右上の共有アイコン.png') })
    await icon.tap()
    await sleep(500)
    const shared = await page.evaluate(() => window.__shared)
    check('共有アイコン(右上): 記事の下の共有ボタンと同じ処理(タイトル・概要・本番の正規のURL。トークン・クエリを含まない)', shared.length === 1 && shared[0].title === TITLE && shared[0].url === CANONICAL && shared[0].text?.match(/^(12月9日0:00|2026年12月9日)のアップデートで/), shared)
    check('共有アイコン(右上): 記事の下の共有ボタンも引き続き表示される', await page.getByTestId('announcement-share').isVisible())
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, share: 'none', view: DESKTOP })
    await openArticle(page, PV)
    const ib = await page.getByTestId('announcement-share-header').boundingBox()
    const hb = await page.locator('main h1').boundingBox()
    check('共有アイコン(右上・PC): 記事タイトルと重ならない', !overlap(ib, hb) && ib.x >= hb.x + hb.width - 1, { ib, hb })
    await page.getByTestId('announcement-share-header').click()
    await sleep(600)
    const clip = await page.evaluate(() => navigator.clipboard.readText())
    const headerMsg = await page.getByTestId('announcement-share-header-message').textContent()
    check('共有アイコン(右上・Web Share API 非対応): 本番の正規のURLをコピーし、アイコンの近くに「リンクをコピーしました」(記事の下には出さない)', clip === CANONICAL && headerMsg === 'リンクをコピーしました' && (await message(page)) === '', { clip, headerMsg })
    await page.screenshot({ path: path.join(SHOTS, '09_PC_記事の右上の共有アイコン_コピー後.png') })
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A, view: { ...MOBILE, viewport: { width: 320, height: 640 } } })
    await openArticle(page)
    const ib = await page.getByTestId('announcement-share-header').boundingBox()
    const hb = await page.locator('main h1').boundingBox()
    const scrollX = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    check('共有アイコン(右上・幅 320px): タイトルと重ならず、横にはみ出さない', !overlap(ib, hb) && ib.x + ib.width <= 320 && scrollX, { ib, hb, scrollX })
    await ctx.close()
  }

  // ===== 9. お知らせの一覧のいいね =====
  {
    const { ctx, page, pageErrors } = await device(users.other, { team: TEAM_A })
    const start = rpcCalls.length
    await page.goto(`${PROD}/announcements`)
    const card = page.locator(`[data-testid="announcement-list-like"][data-announcement-id="${AID}"]`)
    await card.waitFor({ timeout: 20000 })
    await page.waitForFunction(() => document.querySelector('[data-testid="announcement-list-like"]')?.getAttribute('aria-busy') === 'false' && document.querySelector('[data-testid="announcement-list-like-count"]')?.textContent !== '')
    const calls = rpcCalls.slice(start).filter((c) => c.port === PROD_PORT)
    const cards = await page.locator('main li').count()
    const hearts = await page.getByTestId('announcement-list-like').count()
    check('一覧: いいねの取得は一覧全体で1回(get_announcement_likes)・記事ごとの取得(get_announcement_like)はしない', calls.filter((c) => c.fn === 'get_announcement_likes').length === 1 && calls.filter((c) => c.fn === 'get_announcement_like').length === 0 && cards > 1, { calls: calls.map((c) => c.fn), cards })
    check('一覧: いいねを受け付ける記事(登録済み)のカードだけにハートを表示する(未登録のテスト記事には出さない)', hearts === 1, hearts)
    const st = () => page.evaluate((id) => { const b = document.querySelector(`[data-testid="announcement-list-like"][data-announcement-id="${id}"]`); return { count: b.querySelector('[data-testid="announcement-list-like-count"]').textContent, pressed: b.getAttribute('aria-pressed'), filled: b.querySelector('svg').classList.contains('fill-red-500'), outlineGray: b.querySelector('svg').classList.contains('text-muted-foreground') } }, AID)
    let s0 = await st()
    const n0 = Number(s0.count)
    const cb = await card.boundingBox()
    const lb = await page.locator('main li').first().boundingBox()
    check('一覧: カードの右下にハートと件数(未登録はグレーのアウトライン)・タップできる範囲 44px 以上', s0.pressed === 'false' && !s0.filled && s0.outlineGray && String(n0) === String(dbCount()) && cb.height >= 44 && cb.x + cb.width > lb.x + lb.width - 24 && cb.y + cb.height > lb.y + lb.height - 24, { s0, cb, lb })
    await page.screenshot({ path: path.join(SHOTS, '10_スマートフォン_一覧のいいね前.png') })
    await card.tap()
    await page.waitForFunction((id) => document.querySelector(`[data-testid="announcement-list-like"][data-announcement-id="${id}"]`)?.getAttribute('aria-busy') === 'false', AID)
    await sleep(300)
    const s1 = await st()
    check('一覧: ハートを押してもページを移動しない・いいね済み(赤の塗りつぶし)・件数 +1・DB に反映', new URL(page.url()).pathname === '/announcements' && s1.pressed === 'true' && s1.filled && Number(s1.count) === n0 + 1 && dbLiked(users.other), { url: page.url(), s1 })
    await page.screenshot({ path: path.join(SHOTS, '11_スマートフォン_一覧のいいね後.png') })
    // 一覧 → 詳細: 同じ件数・状態
    await page.locator(`main li a[href="/announcements/${AID}"]`).click()
    await page.getByRole('heading', { name: 'アップデート実施日時' }).waitFor({ timeout: 20000 })
    await waitCount(page, n0 + 1)
    const d1 = await likeState(page)
    check('一覧 → 詳細: 詳細のいいね数・いいね済みの状態が一覧と同じ', d1.count === String(n0 + 1) && d1.pressed === 'true' && d1.filled, d1)
    // 詳細で取り消し → 一覧に戻る: 一覧も同じ状態
    await likeBtn(page).tap()
    await waitCount(page, n0)
    await page.goBack()
    await card.waitFor()
    await page.waitForFunction((id) => document.querySelector(`[data-testid="announcement-list-like"][data-announcement-id="${id}"]`)?.getAttribute('aria-pressed') === 'false', AID, { timeout: 10000 }).catch(() => {})
    const s2 = await st()
    check('詳細 → 一覧: 詳細での取り消しが一覧に反映される(件数・未いいね)', s2.pressed === 'false' && Number(s2.count) === n0 && !dbLiked(users.other), s2)
    check('一覧: エラーのログがない', pageErrors.length === 0, pageErrors)
    await ctx.close()
  }
  {
    const { ctx, page } = await device(null, { consent: null })
    await page.goto(`${PROD}/announcements`)
    const card = page.locator(`[data-testid="announcement-list-like"][data-announcement-id="${AID}"]`)
    await card.waitFor({ timeout: 20000 })
    await page.waitForFunction(() => document.querySelector('[data-testid="announcement-list-like"]')?.disabled === false)
    await card.tap()
    await sleep(500)
    check('一覧(ログインしていない): いいねせず「チームに参加または作成すると利用できます」と案内・ページを移動しない', (await page.getByTestId('announcement-list-message').textContent()).includes('チームに参加または作成すると') && new URL(page.url()).pathname === '/announcements', await page.getByTestId('announcement-list-message').textContent())
    await ctx.close()
  }
  {
    const { ctx, page } = await device(users.member, { team: TEAM_A })
    await page.goto(`${PV}/announcements`)
    const card = page.locator(`[data-testid="announcement-list-like"][data-announcement-id="${AID}"]`)
    await card.waitFor({ timeout: 20000 })
    await page.waitForFunction(() => document.querySelector('[data-testid="announcement-list-like"]')?.disabled === false)
    const before = dbCount()
    await card.tap()
    await sleep(500)
    check('一覧(Preview): いいね数は表示するが保存しない(案内を表示)', dbCount() === before && (await page.getByTestId('announcement-list-message').textContent()).includes('Preview'), dbCount())
    await ctx.close()
  }
  for (const [name, opts] of [['12_PC_一覧のいいね.png', { view: DESKTOP }], ['13_ダークモード_一覧のいいね.png', { dark: true }]]) {
    const { ctx, page } = await device(users.member, { team: TEAM_A, ...opts })
    await page.goto(`${PROD}/announcements`)
    await page.locator(`[data-testid="announcement-list-like"][data-announcement-id="${AID}"]`).waitFor({ timeout: 20000 })
    await page.waitForFunction(() => document.querySelector('[data-testid="announcement-list-like-count"]')?.textContent !== '')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    check(`一覧の表示(${opts.view ? 'PC' : 'ダークモード'}): 横にはみ出さない`, overflow)
    await page.screenshot({ path: path.join(SHOTS, name) })
    await ctx.close()
  }
  check('最終: DB のいいね数(2件)と表示が一致し、重複がない', dbCount() === 2 && sql(`select count(distinct user_id) from announcement_likes where announcement_id = '${AID}'`) === '2', dbCount())
} catch (e) {
  check('テストが最後まで実行できる', false, String(e?.stack ?? e).slice(0, 600))
} finally {
  await browser.close()
  for (const s of servers) s.close()
  sql(`delete from announcement_likes where user_id in (${ids}); delete from announcement_like_calls where user_id in (${ids})`)
}
for (const r of results) console.log(r)
const pass = results.filter((r) => r.startsWith('PASS')).length
console.log(`TOTAL: ${pass}/${results.length} PASS`)
process.exit(pass === results.length ? 0 : 1)
