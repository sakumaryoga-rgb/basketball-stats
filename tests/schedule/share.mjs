// スケジュール共有リンク(/s#トークン)の画面を、実際のアプリ(index.html)とローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh(036〜039を適用)
//   実行: node tests/schedule/share.mjs
//   確認: ログイン情報のないブラウザ・LINE内ブラウザ相当で開いても、匿名ユーザー・チーム所属が増えず、オンボーディングへ移らないこと。
//         共有された内容だけの表示、選んだメンバー1人分の回答、保存の範囲、SCHEDULEとの同期、連続操作・低速通信・取り直しとの競合、
//         無効化(送信待ちの変更を含む)・期限切れ・不正なトークン、トークンが通信のURL・端末に残らないこと
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PGPORT = process.env.PGPORT || '55432'
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const U1 = '00000000-0000-0000-0000-0000000000a1'
const P1 = 'aaaaaaaa-0000-0000-0000-0000000000a1' // A選手
const P2 = 'aaaaaaaa-0000-0000-0000-0000000000a2' // A選手2
const LINE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.5.0'
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const p = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`
}
const SERVICE = jwt({ role: 'service_role' })
const USER = jwt({ role: 'authenticated', sub: U1, aud: 'authenticated' })
const ANON = jwt({ role: 'anon' })
const rest = async (p, init = {}, token = SERVICE) => {
  const r = await fetch(REST + p, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', prefer: 'return=representation', ...(init.headers ?? {}) } })
  const text = await r.text()
  return { status: r.status, data: text ? JSON.parse(text) : null }
}
const PSQL = process.env.PSQL || (existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql')
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', PGPORT, '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8', env: { ...process.env, PGTZ: 'Asia/Tokyo' } }).trim()
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const bits = (...h) => h.reduce((m, x) => m | (1 << x), 0)

// --- 通信を操作できる中継(ブラウザ → この中継 → PostgREST)。共有用の関数の保存だけ遅延・失敗させる ---
const ctl = { writeDelays: [], seen: [] }
const isShareWrite = (url) => /rpc\/save_shared_/.test(url)
const proxy = http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = Buffer.concat(chunks)
  ctl.seen.push({ url: req.url, body: body.toString() })
  if (isShareWrite(req.url)) await sleep(ctl.writeDelays.length ? ctl.writeDelays.shift() : 0)
  const headers = { ...req.headers }
  delete headers.host
  const upstream = await fetch(REST + req.url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body })
  const text = await upstream.text()
  const out = {}
  upstream.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding'].includes(k)) out[k] = v })
  res.writeHead(upstream.status, out)
  res.end(text)
})
await new Promise((r) => proxy.listen(5399, r))

// --- テスト用データ ---
const jst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const D = jst()
const D1 = addDays(D, 1)
const D2 = addDays(D, 2)
await rest('/team_feature_grants', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, feature_key: 'schedule', grant_type: 'developer', reason: '共有テスト' }]) })
await rest(`/player_availability?team_id=eq.${TEAM}`, { method: 'DELETE' })
await rest(`/event_attendance?team_id=eq.${TEAM}`, { method: 'DELETE' })
await rest(`/games?team_id=eq.${TEAM}&opponent_name=like.share*`, { method: 'DELETE' })
sql(`delete from schedule_shares where team_id = '${TEAM}'`)
const game = (await rest('/games', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, game_type: 'practice', opponent_name: 'share練習', game_date: D1, status: 'scheduled', start_time: '06:00', end_time: '07:00', location: '区民体育館' }]) })).data[0]
// ほかのメンバー(A選手2)の回答。共有画面には出ないこと
// スクリメージは同じ日の練習(親)にまとまる(DBのトリガー)。予定・出欠は練習単位
const SID = game.practice_session_id
await rest(`/practice_sessions?id=eq.${SID}`, { method: 'PATCH', body: JSON.stringify({ start_time: '06:00', end_time: '07:00', location: '区民体育館' }) })
await rest('/event_attendance', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, event_kind: 'practice', event_id: SID, player_id: P2, response: 'yes', schedule_key: sql(`select app_private.practice_session_key(s) from practice_sessions s where id = '${SID}'`) }]) })
await rest('/player_availability', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, player_id: P2, date: D1, hour_mask: bits(18, 19) }]) })
const create = async (body) => (await rest('/rpc/create_schedule_share', { method: 'POST', body: JSON.stringify({ p_team_id: TEAM, p_title: '', p_event_ids: null, p_deadline: null, ...body }) }, USER)).data[0]
const share = await create({ p_kinds: ['availability', 'attendance'], p_start: D, p_end: D2, p_title: 'テスト', p_deadline: D1 })
const roShare = await create({ p_kinds: ['events'], p_start: D, p_end: D2 })
const dbMask = async (date = D1, player = P1) => (await rest(`/player_availability?select=hour_mask&player_id=eq.${player}&date=eq.${date}`)).data[0]?.hour_mask ?? null
const dbResponse = async () => (await rest(`/event_attendance?select=response,schedule_key&event_kind=eq.practice&event_id=eq.${SID}&player_id=eq.${P1}`)).data[0] ?? null
const counts = () => sql(`select (select count(*) from auth.users) || '/' || (select count(*) from team_members)`)
const before = counts()

const envDir = mkdtempSync(path.join(tmpdir(), 'share-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:5314\nVITE_SUPABASE_ANON_KEY=${ANON}\n`)
const vite = await createServer({
  envDir,
  logLevel: 'error',
  server: { port: 5314, strictPort: true, proxy: { '/rest/v1': { target: 'http://127.0.0.1:5399', rewrite: (p) => p.replace(/^\/rest\/v1/, '') }, '/auth/v1': { target: 'http://127.0.0.1:5399' } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const authRequests = []
const allUrls = []

// 何も保存されていないブラウザ(LINE内ブラウザ相当)で共有リンクを開く
async function openShare(token, { ua = LINE_UA, init } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ua })
  if (init) await ctx.addInitScript(init.fn, init.arg)
  const page = await ctx.newPage()
  page.on('request', (r) => {
    allUrls.push(r.url())
    if (r.url().includes('/auth/v1/')) authRequests.push(r.url())
  })
  await page.goto(`http://localhost:5314/s#${token}`)
  return page
}
const block = (page, date, b) => page.locator(`[data-block="${date}|${b}"]`)
const pressed = async (page, date, b) => (await block(page, date, b).getAttribute('aria-pressed')) === 'true'
const saved = (page) => page.getByText('保存済み').first().waitFor({ timeout: 15000 })
// SHARE_SHOTS=<フォルダ> を指定すると、画面のスクリーンショットを保存する(見た目の確認用)
const shot = (page, name) => (process.env.SHARE_SHOTS ? page.screenshot({ path: path.join(process.env.SHARE_SHOTS, `${name}.png`), fullPage: true }) : null)
const visible = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

try {
  // ===== 1. 初めて開くブラウザ(LINE内ブラウザのUser-Agent・ログイン情報なし) =====
  const a = await openShare(share.token)
  await a.getByTestId('shared-team').waitFor({ timeout: 20000 })
  check('ログイン情報のないLINE内ブラウザで開ける(標準ブラウザへの移動・オンボーディングに移らない)', (await a.getByTestId('shared-team').textContent()) === 'TEAM A' && new URL(a.url()).pathname === '/s')
  check('回答期限を表示する', (await a.getByTestId('shared-deadline').textContent()).includes('回答期限'))
  // メンバーが未選択なので、選択シートが開く
  await a.getByRole('dialog').getByText('A選手', { exact: true }).waitFor({ timeout: 10000 })
  check('メンバーの選択肢はゲストを含まない', (await a.getByRole('dialog').getByText('Aゲスト').count()) === 0)
  await a.getByRole('dialog').getByRole('checkbox', { name: /A選手$/ }).first().tap().catch(async () => a.getByRole('dialog').getByText('A選手', { exact: true }).tap())
  await a.getByTestId('shared-member').filter({ hasText: 'A選手' }).waitFor()
  await block(a, D1, 9).waitFor({ timeout: 15000 })
  await a.getByRole('dialog').waitFor({ state: 'hidden' })
  check('選んだメンバーを表示する', (await a.getByTestId('shared-member').textContent()).includes('A選手'))
  const html = await a.content()
  check('ほかのメンバーの回答・人数は表示しない(A選手2の参加可能時間・出欠が出ない)', !html.includes('A選手2') && !(await pressed(a, D1, 9)) && (await a.locator('[aria-pressed="true"][aria-label^="A選手"]').count()) === 0)
  check('対象期間外の日は入力できない', (await block(a, addDays(D, -1), 9).count()) === 0 || (await block(a, addDays(D, -1), 9).isDisabled()))
  check('対象期間内の日は入力できる', !(await block(a, D1, 9).isDisabled()))

  // ===== 2. 入力・保存(押した瞬間に反映、DBに保存) =====
  await a.evaluate((s) => {
    window.__log = []
    const push = () => window.__log.push(document.querySelector(s)?.getAttribute('aria-pressed'))
    push()
    new MutationObserver(push).observe(document.querySelector('[data-testid="week-grid"]'), { attributes: true, subtree: true, attributeFilter: ['aria-pressed'] })
  }, `[data-block="${D1}|9"]`)
  await block(a, D1, 9).tap()
  check('参加可能時間: 押した瞬間に表示される', await pressed(a, D1, 9))
  await saved(a)
  check('参加可能時間: DBに保存される(既存のテーブル)', (await dbMask()) === bits(18, 19), await dbMask())
  // 解除 → 選択 → 解除を連続で(最後は解除)、低速通信(保存2秒)・保存中の取り直しあり
  ctl.writeDelays = [2000, 2000, 2000]
  await block(a, D1, 9).tap(); await block(a, D1, 9).tap(); await block(a, D1, 9).tap()
  await block(a, D1, 10).tap()
  await sleep(800); await visible(a)
  await saved(a); await sleep(1500)
  const log = (await a.evaluate(() => window.__log)).filter((v, i, arr) => i === 0 || v !== arr[i - 1])
  check('連続操作・低速通信・保存中の取り直し: 押した回数分だけ変わり、揺り戻らない', JSON.stringify(log) === JSON.stringify(['false', 'true', 'false', 'true', 'false']), log)
  check('連続操作: DBは最後の状態(18〜20時は解除、20〜22時は選択)', (await dbMask()) === bits(20, 21), await dbMask())
  // 出欠: 1件目の保存が遅く届いても、最後の回答がDBに残る
  ctl.writeDelays = [2000, 0, 0]
  const btn = (label) => a.locator(`#shared-event-${SID}`).getByRole('button', { name: `A選手: ${label}` })
  await btn('参加').tap(); await btn('未定').tap(); await btn('不参加').tap()
  check('出欠: 押した瞬間に最後の回答が表示される', (await btn('不参加').getAttribute('aria-pressed')) === 'true')
  // 保存の完了を待つ(この検証では中継・Vite・ブラウザ操作が同じプロセスで動くため、固定の待ち時間にしない)
  for (let i = 0; i < 40 && (await dbResponse())?.response !== 'no'; i++) await sleep(250)
  await sleep(500)
  const resp = await dbResponse()
  const sentOrder = ctl.seen.filter((r) => r.url.includes('save_shared_attendance')).map((r) => JSON.parse(r.body).p_response)
  check('出欠: 保存は1件ずつ順番に送り、途中の回答(未定)は送らない', JSON.stringify(sentOrder) === JSON.stringify(['yes', 'no']), sentOrder)
  check('出欠: DBは最後の回答(不参加)、schedule_keyはサーバーが作る', resp?.response === 'no' && resp?.schedule_key === `${D1}|06:00|07:00|区民体育館`, resp)
  await shot(a, 'share-page')
  check('出欠: 保存後も表示が揺り戻らない', (await btn('不参加').getAttribute('aria-pressed')) === 'true')

  // ===== 3. SCHEDULE(アプリ本体)との同期 =====
  const ctxApp = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await ctxApp.addInitScript(({ token, user, team, player }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem(`scheduleMember:${team}`, player)
    localStorage.setItem('scheduleDataNoticeSeen:v2', '1')
    localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1, team: TEAM, player: P1 })
  const app = await ctxApp.newPage()
  // SCHEDULEの検証用ページ(live.html)は 5313 番で動かす前提のため、同じページを 5314 で開く
  await app.goto(`http://localhost:5314/tests/schedule/live.html?team=${TEAM}&date=${D1}`)
  await app.locator(`[data-block="${D1}|9"]`).waitFor({ timeout: 20000 })
  await sleep(800)
  check('共有画面で入力した参加可能時間が、SCHEDULEに反映される', (await app.locator(`[data-block="${D1}|9"]`).getAttribute('aria-pressed')) === 'false' && (await app.locator(`[data-block="${D1}|10"]`).getAttribute('aria-pressed')) === 'true')
  check('共有画面で回答した出欠が、SCHEDULEの予定の自分の回答に反映される', (await app.getByLabel('自分の回答: 不参加').count()) === 1)
  // SCHEDULEで変更 → 共有画面に戻ると反映される
  await app.locator(`[data-block="${D1}|0"]`).tap()
  await app.getByText('保存済み').waitFor({ timeout: 15000 }); await sleep(300)
  await visible(a)
  await a.waitForFunction((s) => document.querySelector(s)?.getAttribute('aria-pressed') === 'true', `[data-block="${D1}|0"]`, { timeout: 10000 })
  check('SCHEDULEで入力した内容が、共有画面に戻ったときに反映される', await pressed(a, D1, 0))
  // 予定の日時の変更 → 以前の回答は「再確認待ち」
  await rest(`/practice_sessions?id=eq.${SID}`, { method: 'PATCH', body: JSON.stringify({ start_time: '06:30' }) })
  await visible(a)
  await a.getByText('開催日時・場所の変更前の回答です').waitFor({ timeout: 10000 })
  check('予定の日時が変わると、以前の回答は「再確認待ち」になる(既存の判定を維持)', (await btn('不参加').getAttribute('aria-pressed')) === 'false')
  await btn('参加').tap()
  await sleep(800)
  check('再確認待ちから回答し直すと、新しい日時で保存される', (await dbResponse())?.schedule_key === `${D1}|06:30|07:00|区民体育館`, await dbResponse())
  // 画面が古い予定を表示している間に、予定の場所が変更された → その画面からの回答は保存せず、最新の予定を表示して回答し直してもらう
  const beforeStale = await dbResponse()
  await rest(`/practice_sessions?id=eq.${SID}`, { method: 'PATCH', body: JSON.stringify({ location: '総合体育館' }) })
  await btn('未定').tap()
  await a.getByText('予定の日時・場所が変更されていました').waitFor({ timeout: 10000 })
  await a.locator(`#shared-event-${SID}`).getByText('総合体育館').waitFor({ timeout: 10000 })
  await sleep(500)
  check('予定の変更後に古い表示のまま回答: 保存せず(変更後の予定への回答にしない)、元の回答に戻して最新の予定を表示する', JSON.stringify(await dbResponse()) === JSON.stringify(beforeStale) && (await btn('参加').getAttribute('aria-pressed')) === 'false', { db: await dbResponse() })
  await btn('未定').tap()
  for (let i = 0; i < 40 && (await dbResponse())?.response !== 'maybe'; i++) await sleep(250)
  check('最新の予定を見て回答し直すと、変更後の予定への回答として保存される', JSON.stringify(await dbResponse()) === JSON.stringify({ response: 'maybe', schedule_key: `${D1}|06:30|07:00|総合体育館` }), await dbResponse())
  await rest(`/practice_sessions?id=eq.${SID}`, { method: 'PATCH', body: JSON.stringify({ location: '区民体育館' }) })
  await visible(a)
  await a.locator(`#shared-event-${SID}`).getByText('区民体育館').waitFor({ timeout: 10000 })
  await btn('参加').tap()
  for (let i = 0; i < 40 && (await dbResponse())?.response !== 'yes'; i++) await sleep(250)

  // ===== 3b. 共有する側(SCHEDULEの共有アイコン → 共有設定 → リンク作成 → メッセージ・コピー → 開ける) =====
  await ctxApp.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:5314' })
  await app.getByRole('button', { name: 'スケジュールを共有' }).tap()
  const sheet = app.getByRole('dialog')
  await sheet.getByText('スケジュールを共有').waitFor()
  check('共有設定: 共有内容の選択肢は「参加可能時間」「出欠回答」の2つ(「練習予定」はない)', (await sheet.getByRole('button', { name: '参加可能時間', exact: true }).count()) === 1 && (await sheet.getByRole('button', { name: '出欠回答', exact: true }).count()) === 1 && (await sheet.getByRole('button', { name: '練習予定', exact: true }).count()) === 0)
  await sheet.getByRole('button', { name: '来週' }).tap()
  await sheet.getByRole('button', { name: '出欠回答' }).tap()
  const msg0 = await sheet.getByLabel('共有メッセージ').inputValue()
  check('共有設定: 来週 × 参加可能時間+出欠 のメッセージを自動で作る(URLは作成前は仮の表示)', msg0.startsWith('【TEAM A｜来週のスケジュール確認】') && msg0.includes('参加できる時間帯の入力と、練習の出欠の回答をお願いします。') && msg0.includes('［共有URL］'), msg0)
  await sheet.getByLabel('共有メッセージ').fill(`${msg0.replace('お願いします。', 'お願いします!')}\n編集した一文`)
  await sheet.getByRole('button', { name: 'リンクを作成' }).tap()
  await sheet.getByRole('button', { name: '全文をコピー' }).waitFor({ timeout: 10000 })
  await sheet.getByRole('button', { name: '全文をコピー' }).tap()
  await app.getByRole('status').filter({ hasText: 'コピーしました' }).waitFor()
  await shot(app, 'share-sheet')
  const copied = await app.evaluate(() => navigator.clipboard.readText())
  const issuedUrl = copied.match(/http:\/\/localhost:5314\/s#[A-Za-z0-9_-]{43}/)?.[0]
  check('共有設定: 編集したメッセージに、作成したURLが入ってコピーされる', !!issuedUrl && copied.includes('編集した一文') && !copied.includes('［共有URL］'), copied)
  await sheet.getByRole('button', { name: 'URLだけコピー' }).tap()
  check('共有設定: URLだけをコピーできる', (await app.evaluate(() => navigator.clipboard.readText())) === issuedUrl)
  // OSの共有メニュー(Web Share API)がある環境: メッセージとURLを渡す
  await app.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data) => { window.__shared = data } })
  })
  await sheet.getByRole('button', { name: '共有', exact: true }).tap()
  await app.waitForFunction(() => !!window.__shared)
  const sharedData = await app.evaluate(() => window.__shared)
  check('共有ボタン: OSの共有メニューに、URLを含むメッセージを渡す', sharedData.text.includes(issuedUrl) && sharedData.text.includes('編集した一文'), sharedData)
  // 共有メニューが無い環境: メッセージをコピーする
  await app.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }))
  await app.evaluate(() => navigator.clipboard.writeText(''))
  await sheet.getByRole('button', { name: '共有', exact: true }).tap()
  await app.getByRole('status').filter({ hasText: 'メッセージをコピーしました' }).waitFor()
  check('共有ボタン: OSの共有メニューが使えない環境では、メッセージをコピーする', (await app.evaluate(() => navigator.clipboard.readText())).includes(issuedUrl))
  const issuedRow = sql(`select array_to_string(kinds, ',') || ' ' || start_date || ' ' || end_date from schedule_shares where team_id = '${TEAM}' order by created_at desc limit 1`)
  const nextSun = addDays(D, 7 - new Date(`${D}T00:00:00Z`).getUTCDay())
  check('共有設定: 来週(日曜〜土曜)の具体的な日付で発行される', issuedRow === `attendance,availability ${nextSun} ${addDays(nextSun, 6)}`, issuedRow)
  const opened = await openShare(issuedUrl.split('#')[1])
  await opened.getByTestId('shared-team').waitFor({ timeout: 15000 })
  check('発行したURLを、ログイン情報のないブラウザで開ける', (await opened.getByTestId('shared-team').textContent()) === 'TEAM A')
  // 設定を変えると、作り直すまでコピーできない(前の設定のURLを送らない)
  await sheet.getByRole('button', { name: '参加可能時間', exact: true }).tap()
  check('共有設定: 設定を変えると「リンクを作成」に戻る', (await sheet.getByRole('button', { name: 'リンクを作成' }).count()) === 1 && (await sheet.getByRole('button', { name: '全文をコピー' }).count()) === 0)
  // 発行済みのリンク: 同じ端末で発行したURLを再コピー → 無効化
  await sheet.getByRole('button', { name: /発行済みのリンク/ }).tap()
  const issuedList = sheet.getByTestId('issued-links')
  await issuedList.getByRole('button', { name: 'URLをコピー' }).first().waitFor({ timeout: 10000 })
  await issuedList.getByRole('button', { name: 'URLをコピー' }).first().tap()
  check('発行済みのリンク: 同じ端末で発行したURLを再コピーできる', (await app.evaluate(() => navigator.clipboard.readText())) === issuedUrl)
  await issuedList.getByRole('button', { name: '無効化' }).first().tap()
  await issuedList.getByRole('button', { name: '無効にする' }).first().tap()
  await app.getByRole('status').filter({ hasText: 'リンクを無効にしました' }).waitFor()
  await visible(opened)
  await opened.getByText('このリンクは無効になりました').waitFor({ timeout: 10000 })
  check('発行済みのリンク: 無効化すると、開いている共有画面もすぐに使えなくなる', true)
  await app.keyboard.press('Escape')
  await sheet.waitFor({ state: 'hidden' })
  // 練習予定の詳細から、その予定だけの出欠を共有
  await app.getByRole('button', { name: /練習 06:30〜07:00/ }).first().tap()
  await app.getByRole('button', { name: 'この予定の出欠を共有' }).tap()
  const sheet2 = app.getByRole('dialog')
  await app.waitForFunction(() => document.querySelector('textarea[aria-label="共有メッセージ"]')?.value.includes('06:30'), null, { timeout: 10000 }).catch(() => {})
  const msg2 = await sheet2.getByLabel('共有メッセージ').inputValue()
  check('練習予定の詳細から: その予定だけの出欠回答として開く', msg2.startsWith('【TEAM A｜練習の出欠確認】') && msg2.includes('06:30〜07:00') && msg2.includes('練習の出欠の回答をお願いします。') && (await sheet2.getByRole('checkbox', { checked: true }).count()) >= 1, msg2)
  await app.keyboard.press('Escape')

  // ===== 4. 再読み込み(同じブラウザ) =====
  await a.reload()
  await block(a, D1, 9).waitFor({ timeout: 15000 })
  await sleep(800)
  check('再読み込み: 選んだメンバーを覚えていて、表示がDBと一致する', (await a.getByTestId('shared-member').textContent()).includes('A選手') && !(await pressed(a, D1, 9)) && (await pressed(a, D1, 10)) && (await pressed(a, D1, 0)))

  // ===== 5. 閲覧専用リンク =====
  const ro = await openShare(roShare.token)
  await ro.getByTestId('shared-event').first().waitFor({ timeout: 15000 })
  await shot(ro, 'share-readonly')
  check('閲覧専用リンク: 練習予定だけを表示し、メンバー選択・入力欄を出さない', (await ro.getByTestId('shared-member').count()) === 0 && (await ro.locator('[data-block]').count()) === 0 && (await ro.getByRole('button', { name: /: 参加$/ }).count()) === 0)
  const roBefore = JSON.stringify(await dbResponse())
  const roWrite = await rest('/rpc/save_shared_attendance', { method: 'POST', body: JSON.stringify({ p_token: roShare.token, p_game_id: SID, p_player_id: P1, p_response: 'no', p_schedule_key: `${D1}|06:30|07:00|区民体育館` }) }, ANON)
  check('閲覧専用リンク: 直接リクエストしても回答は保存できない', roWrite.data?.status === 'forbidden' && JSON.stringify(await dbResponse()) === roBefore, roWrite)

  // ===== 6. 無効化: 送信待ちの変更は保存されず、画面は無効の表示になる =====
  ctl.writeDelays = [2500]
  await block(a, D1, 11).tap() // 保存が中継で止まっている間に無効化する
  await sleep(1200)
  await rest('/rpc/manage_schedule_share', { method: 'POST', body: JSON.stringify({ p_share_id: share.id, p_action: 'revoke' }) }, USER)
  await a.getByText('このリンクは無効になりました').waitFor({ timeout: 15000 })
  check('無効化: 送信待ちだった変更はDBに保存されない', ((await dbMask()) & bits(22, 23)) === 0, await dbMask())
  check('無効化: 端末に残った送信待ちの変更も破棄される', await a.evaluate((id) => !Object.keys(JSON.parse(localStorage.getItem('scheduleAvailabilityOutbox:v2') || '{}')).some((k) => k.startsWith(`share:${id}|`)), share.id))
  const revoked = await openShare(share.token)
  await revoked.getByText('このリンクは無効になりました').waitFor({ timeout: 15000 })
  check('無効化したリンクを開き直しても使えない', true)

  // ===== 7. 期限切れ・不正なトークン =====
  const expShare = await create({ p_kinds: ['availability'], p_start: D, p_end: D })
  // 有効期限は計算式と一致させる必要があるため、期間と作成日時を過去にずらして期限切れにする
  sql(`update schedule_shares set start_date = current_date - 20, end_date = current_date - 20, deadline = null, created_at = now() - interval '30 days', expires_at = ((current_date - 12)::timestamp at time zone 'Asia/Tokyo') where id = '${expShare.id}'`)
  const exp = await openShare(expShare.token)
  await exp.getByText('このリンクは有効期限が切れています').waitFor({ timeout: 15000 })
  check('期限切れのリンク: 期限切れと表示し、内容を出さない', (await exp.getByTestId('shared-team').count()) === 0)
  const seenBefore = ctl.seen.length
  const bad = await openShare('not-a-token')
  await bad.getByText('このリンクは無効です').waitFor({ timeout: 15000 })
  check('形式が不正なトークン: サーバーに問い合わせずに無効と表示する', ctl.seen.slice(seenBefore).every((r) => !r.url.includes('get_shared_schedule')))
  const unknown = await openShare('C'.repeat(43))
  await unknown.getByText('このリンクは無効です').waitFor({ timeout: 15000 })
  check('存在しないトークン: 無効と表示する', true)

  // ===== 8. 既にチームに参加している端末 =====
  const live2 = await create({ p_kinds: ['availability'], p_start: D, p_end: D2 })
  const member = await openShare(live2.token, {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    init: {
      fn: ({ token, user, team, player }) => {
        localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
        localStorage.setItem(`scheduleMember:${team}`, player)
      },
      arg: { token: USER, user: U1, team: TEAM, player: P1 },
    },
  })
  await member.getByRole('button', { name: 'アプリで開く' }).waitFor({ timeout: 15000 })
  check('チームに参加済みの端末: 保存済みのメンバーが初期値になり、「アプリで開く」が出る', (await member.getByTestId('shared-member').textContent()).includes('A選手'))
  const sessionAfter = await member.evaluate(() => JSON.parse(localStorage.getItem('sb-localhost-auth-token')).user.id)
  check('チームに参加済みの端末: 既存のログイン情報は変わらない', sessionAfter === U1)

  // ===== 8b. 提出(スケジュールを提出する) =====
  const UB2 = '00000000-0000-0000-0000-0000000000b2' // チームBだけのメンバー
  const sessionInit = (token, user) => ({
    fn: ({ token, user, team, player }) => {
      if (token) localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
      localStorage.setItem(`scheduleMember:${team}`, player)
    },
    arg: { token, user, team: TEAM, player: P1 },
  })
  const submitBtn = (page) => page.getByRole('button', { name: /スケジュールを提出する|保存しています/ })
  const usersBefore = counts()
  // (1) 保存の失敗: 完了にしない(ポップアップを出さない)、もう一度押すと提出できる
  const f = await openShare(live2.token, { init: sessionInit(null, null) })
  await block(f, D1, 9).waitFor({ timeout: 15000 })
  await f.route('**/rpc/save_shared_availability', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"テスト用の失敗"}' }))
  await block(f, D1, 9).tap()
  await submitBtn(f).tap()
  await f.getByRole('alert').filter({ hasText: '保存できていない回答があります' }).waitFor({ timeout: 15000 })
  check('提出: 保存に失敗したときは完了にせず、ポップアップを出さない(再試行できる)', (await f.getByText('ご回答ありがとうございます').count()) === 0 && (await submitBtn(f).isEnabled()))
  await f.unroute('**/rpc/save_shared_availability')
  // (2) 連打しても1回だけ処理する。保存が終わってから完了のポップアップ。チームに参加していない端末は3秒後に完了画面で終える
  await submitBtn(f).tap()
  await submitBtn(f).tap({ force: true, timeout: 1000 }).catch(() => {})
  await f.getByRole('dialog').getByText('ご回答ありがとうございます').waitFor({ timeout: 15000 })
  check('提出: 保存が終わると画面中央に完了のポップアップ(ご回答ありがとうございます・スケジュールの提出が完了しました。)', (await f.getByRole('dialog').getByText('スケジュールの提出が完了しました。').count()) === 1 && (await f.getByRole('dialog').count()) === 1)
  check('提出: 保存されていなかった回答も、提出の前に保存される', ((await dbMask(D1)) & bits(18, 19)) !== 0, await dbMask(D1))
  check('提出: 提出中はボタンを押せない(連打で重複しない)', (await submitBtn(f).isDisabled()))
  await sleep(3500)
  check('提出(チームに未参加の端末): 3秒後も通常のアプリへは移らず、完了画面で終える', new URL(f.url()).pathname === '/s' && (await f.getByText('ご回答ありがとうございます').count()) === 1 && (await f.getByText('スケジュールの提出が完了しました。').count()) === 1)
  // (3) 未回答のままでも提出できる。別チームだけに所属する端末は、共有元のチームの画面へ移らない
  const other = await openShare(live2.token, { init: sessionInit(jwt({ role: 'authenticated', sub: UB2, aud: 'authenticated' }), UB2) })
  await block(other, D1, 9).waitFor({ timeout: 15000 })
  await submitBtn(other).tap()
  await other.getByRole('dialog').getByText('ご回答ありがとうございます').waitFor({ timeout: 15000 })
  await sleep(3500)
  check('提出: 未回答のままでも提出できる', (await other.getByText('スケジュールの提出が完了しました。').count()) === 1)
  check('提出(別のチームだけに参加している端末): 共有元のチームの画面へは移らない', new URL(other.url()).pathname === '/s')
  // (4) このチームに参加済みの端末(ログイン済み・サーバーで所属を確認): 3秒後に通常のアプリ(PRACTICE)へ。共有のトークンは引き継がない
  const mem = await openShare(live2.token, { init: sessionInit(USER, U1) })
  await block(mem, D1, 9).waitFor({ timeout: 15000 })
  await submitBtn(mem).tap()
  await mem.getByRole('dialog').getByText('ご回答ありがとうございます').waitFor({ timeout: 15000 })
  await mem.waitForURL((u) => u.pathname === '/practice', { timeout: 8000 })
  await mem.waitForLoadState('networkidle').catch(() => {})
  await sleep(500)
  check('提出(チームに参加済みの端末): 3秒後に通常のアプリの対象チームの画面へ移る(URLに共有のトークンを含まない)', new URL(mem.url()).pathname === '/practice' && new URL(mem.url()).hash === '' && !mem.url().includes(live2.token) && (await mem.evaluate(() => localStorage.getItem('activeTeamId'))) === TEAM)
  check('提出: auth.users・team_members は増えない(匿名サインインしない)', counts() === usersBefore, { before: usersBefore, after: counts() })
  check('閲覧専用リンク(練習予定のみ)には提出ボタンを出さない', (await ro.getByRole('button', { name: 'スケジュールを提出する' }).count()) === 0)

  // ===== 9. 繰り返し開いても、ユーザー・所属が増えない =====
  for (let i = 0; i < 5; i++) {
    const p = await openShare(live2.token)
    await p.getByTestId('shared-team').waitFor({ timeout: 15000 })
    await p.context().close()
  }
  check('リンクを何度・別のブラウザで開いても auth.users・team_members が増えない', counts() === before, { before, after: counts() })
  check('共有画面からはログイン(匿名サインイン)の通信が1回も起きない', authRequests.length === 0, authRequests)
  const tokens = [share.token, roShare.token, expShare.token, live2.token]
  check('トークンが通信のURLに含まれない(# 以降はサーバーへ送られない。関数の引数はPOSTの本文)', !allUrls.some((u) => tokens.some((t) => u.includes(t))))
  const stored = await a.evaluate(() => JSON.stringify({ ...localStorage }))
  check('受け取った人の端末にトークンを保存しない', !tokens.some((t) => stored.includes(t)))

  // ===== 10. JavaScriptを実行しない取得(リンクプレビュー相当)では何も起きない =====
  const callsBefore = sql(`select coalesce(sum(calls_today), 0) from schedule_shares where team_id = '${TEAM}'`)
  const ctxNoJs = await browser.newContext({ javaScriptEnabled: false, userAgent: 'facebookexternalhit/1.1 Line' })
  const noJs = await ctxNoJs.newPage()
  await noJs.goto(`http://localhost:5314/s#${live2.token}`)
  await sleep(1000)
  check('リンクプレビュー相当(JavaScriptなし)では共有用の関数が呼ばれず、DBも変わらない', sql(`select coalesce(sum(calls_today), 0) from schedule_shares where team_id = '${TEAM}'`) === callsBefore && counts() === before)
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 600))
} finally {
  await browser.close()
  await vite.close()
  proxy.close()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)
