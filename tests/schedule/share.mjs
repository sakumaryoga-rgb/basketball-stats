// スケジュール共有リンク(/s#トークン)の画面を、実際のアプリ(index.html)とローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh + 041〜045・047 を適用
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
import { PRIVACY_VERSION, TERMS_VERSION } from '../../src/lib/legal.js'
// 利用規約・プライバシーポリシーの現在の版に同意済みの端末(改定時の再同意の画面を出さない。同意の画面は consent.mjs で確かめる)
const CONSENT_KEY = `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`
const seedConsent = (key) => localStorage.setItem(key, 'test')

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
const ctl = { writeDelays: [], seen: [], failCreate: 0 }
const isShareWrite = (url) => /rpc\/save_shared_/.test(url)
const proxy = http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = Buffer.concat(chunks)
  ctl.seen.push({ url: req.url, body: body.toString() })
  if (isShareWrite(req.url)) await sleep(ctl.writeDelays.length ? ctl.writeDelays.shift() : 0)
  if (ctl.failCreate > 0 && /rpc\/create_schedule_share/.test(req.url)) {
    ctl.failCreate -= 1
    res.writeHead(503, { 'content-type': 'application/json' })
    res.end('{"message":"unavailable"}')
    return
  }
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
  await ctx.addInitScript(seedConsent, CONSENT_KEY)
  if (init) await ctx.addInitScript(init.fn, init.arg)
  const page = await ctx.newPage()
  page.on('request', (r) => {
    // 共有画面(/s)にいる間の通信だけを記録する(提出後に移るオンボーディングは通常のアプリの画面)
    if (!page.url().includes('/s#') && new URL(page.url()).pathname !== '/s' && page.url() !== 'about:blank') return
    allUrls.push(r.url())
    if (r.url().includes('/auth/v1/')) authRequests.push(r.url())
  })
  await page.goto(`http://localhost:5314/s#${token}`)
  return page
}
const block = (page, date, b) => page.locator(`[data-block="${date}|${b}"]`)
const pressed = async (page, date, b) => (await block(page, date, b).getAttribute('aria-pressed')) === 'true'
// 共有画面: 入力中は保存しない。「スケジュールを提出する」で保存し、完了のポップアップ(3秒後にアプリへ戻る)を確認したら、
// 戻る前に同じリンクを開き直してメンバーを選び直す(以降の確認を同じ画面で続けるため)
const pickShareMember = async (page, name = 'A選手') => {
  const picker = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 20000 })
  await picker.getByText(name, { exact: true }).tap()
  await picker.waitFor({ state: 'hidden', timeout: 10000 })
}
const saved = async (page) => {
  await page.getByRole('button', { name: /スケジュールを提出する/ }).tap()
  await page.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' }).waitFor({ timeout: 15000 })
  const url = page.url()
  await page.goto('about:blank')
  await page.goto(url)
  await pickShareMember(page)
  await sleep(600)
}
const submitError = async (page) => {
  await page.getByRole('button', { name: /スケジュールを提出する/ }).tap()
  await page.getByRole('alert').waitFor({ timeout: 15000 })
  return page.getByRole('alert').textContent()
}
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

  // ===== 2. 入力(押した瞬間に反映、入力中は保存しない)・提出(DBに保存) =====
  const record = () => a.evaluate((s) => {
    window.__log = []
    const push = () => window.__log.push(document.querySelector(s)?.getAttribute('aria-pressed'))
    push()
    new MutationObserver(push).observe(document.querySelector('[data-testid="week-grid"]'), { attributes: true, subtree: true, attributeFilter: ['aria-pressed'] })
  }, `[data-block="${D1}|9"]`)
  await record()
  const writesBefore = ctl.seen.filter((r) => r.url.includes('save_shared_')).length
  await block(a, D1, 9).tap()
  check('参加可能時間: 押した瞬間に表示され、入力中は保存しない', (await pressed(a, D1, 9)) && ctl.seen.filter((r) => r.url.includes('save_shared_')).length === writesBefore && (await dbMask()) === null)
  await saved(a)
  check('参加可能時間: 提出でDBに保存される(既存のテーブル)', (await dbMask()) === bits(18, 19), await dbMask())
  // 解除 → 選択 → 解除を連続で(最後は解除)
  await record()
  await block(a, D1, 9).tap(); await block(a, D1, 9).tap(); await block(a, D1, 9).tap()
  await block(a, D1, 10).tap()
  await sleep(300); await visible(a); await sleep(500)
  const log = (await a.evaluate(() => window.__log)).filter((v, i, arr) => i === 0 || v !== arr[i - 1])
  check('連続操作・入力中の取り直し: 押した回数分だけ変わり、揺り戻らない', JSON.stringify(log) === JSON.stringify(['true', 'false', 'true', 'false']), log)
  ctl.writeDelays = [2000]
  await saved(a)
  check('連続操作: 提出後のDBは最後の状態(18〜20時は解除、20〜22時は選択)', (await dbMask()) === bits(20, 21), await dbMask())
  // 出欠: 連続で押しても、提出では最後の回答だけを1回送る
  const btn = (label) => a.locator(`#shared-event-${SID}`).getByRole('button', { name: `A選手: ${label}` })
  const seenBefore2 = ctl.seen.length
  await btn('参加').tap(); await btn('未定').tap(); await btn('不参加').tap()
  check('出欠: 押した瞬間に最後の回答が表示される', (await btn('不参加').getAttribute('aria-pressed')) === 'true')
  await shot(a, 'share-page')
  await saved(a)
  const resp = await dbResponse()
  const sentOrder = ctl.seen.slice(seenBefore2).filter((r) => r.url.includes('save_shared_attendance')).map((r) => JSON.parse(r.body).p_response)
  check('出欠: 提出では最後の回答だけを送る(途中の回答は送らない)', JSON.stringify(sentOrder) === JSON.stringify(['no']), sentOrder)
  check('出欠: DBは最後の回答(不参加)、schedule_keyはサーバーが作る', resp?.response === 'no' && resp?.schedule_key === `${D1}|06:00|07:00|区民体育館`, resp)
  check('出欠: 提出後も表示が揺り戻らない', (await btn('不参加').getAttribute('aria-pressed')) === 'true')

  // ===== 3. SCHEDULE(アプリ本体)との同期 =====
  const ctxApp = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await ctxApp.addInitScript(seedConsent, CONSENT_KEY)
  await ctxApp.addInitScript(({ token, user, team, player }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
    localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1, team: TEAM, player: P1 })
  const app = await ctxApp.newPage()
  // SCHEDULEの検証用ページ(live.html)は 5313 番で動かす前提のため、同じページを 5314 で開く
  await app.goto(`http://localhost:5314/tests/schedule/live.html?team=${TEAM}&date=${D1}`)
  await pickShareMember(app)
  await app.locator(`[data-block="${D1}|9"]`).waitFor({ timeout: 20000 })
  await sleep(800)
  check('共有画面で入力した参加可能時間が、SCHEDULEに反映される', (await app.locator(`[data-block="${D1}|9"]`).getAttribute('aria-pressed')) === 'false' && (await app.locator(`[data-block="${D1}|10"]`).getAttribute('aria-pressed')) === 'true')
  check('共有画面で回答した出欠が、SCHEDULEの予定の自分の回答に反映される', (await app.getByLabel('自分の回答: 不参加').count()) === 1)
  // SCHEDULEで変更 → 共有画面に戻ると反映される
  await app.locator(`[data-block="${D1}|0"]`).tap()
  await app.getByRole('button', { name: /スケジュールを提出する/ }).tap()
  await app.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました' }).waitFor({ timeout: 15000 })
  await app.getByRole('button', { name: '自動的に戻らない場合はこちらをタップ' }).tap()
  // 検証用のページでは、PRACTICEへ戻った後にSCHEDULEを開き直す(選手はもう一度選ぶ)
  await pickShareMember(app)
  await app.locator(`[data-block="${D1}|9"]`).waitFor({ timeout: 20000 })
  await sleep(300)
  await visible(a)
  await a.waitForFunction((s) => document.querySelector(s)?.getAttribute('aria-pressed') === 'true', `[data-block="${D1}|0"]`, { timeout: 10000 })
  check('SCHEDULEで入力した内容が、共有画面に戻ったときに反映される', await pressed(a, D1, 0))
  // 予定の日時の変更 → 以前の回答は「再確認待ち」
  await rest(`/practice_sessions?id=eq.${SID}`, { method: 'PATCH', body: JSON.stringify({ start_time: '06:30' }) })
  await visible(a)
  await a.getByText('開催日時・場所の変更前の回答です').waitFor({ timeout: 10000 })
  check('予定の日時が変わると、以前の回答は「再確認待ち」になる(既存の判定を維持)', (await btn('不参加').getAttribute('aria-pressed')) === 'false')
  await btn('参加').tap()
  await saved(a)
  check('再確認待ちから回答し直すと、新しい日時で保存される', (await dbResponse())?.schedule_key === `${D1}|06:30|07:00|区民体育館`, await dbResponse())
  // 画面が古い予定を表示している間に、予定の場所が変更された → その画面からの回答は保存せず、最新の予定を表示して回答し直してもらう
  const beforeStale = await dbResponse()
  await rest(`/practice_sessions?id=eq.${SID}`, { method: 'PATCH', body: JSON.stringify({ location: '総合体育館' }) })
  await btn('未定').tap()
  const staleMsg = await submitError(a)
  await a.locator(`#shared-event-${SID}`).getByText('総合体育館').waitFor({ timeout: 10000 })
  await sleep(500)
  check('予定の変更後に古い表示のまま提出: 保存せず(変更後の予定への回答にしない)、理由を表示して最新の予定を表示する', staleMsg.includes('日時・場所が変更されていた') && JSON.stringify(await dbResponse()) === JSON.stringify(beforeStale) && (await btn('未定').getAttribute('aria-pressed')) === 'false', { db: await dbResponse(), staleMsg })
  await btn('未定').tap()
  await saved(a)
  check('最新の予定を見て回答し直すと、変更後の予定への回答として保存される', JSON.stringify(await dbResponse()) === JSON.stringify({ response: 'maybe', schedule_key: `${D1}|06:30|07:00|総合体育館` }), await dbResponse())
  await rest(`/practice_sessions?id=eq.${SID}`, { method: 'PATCH', body: JSON.stringify({ location: '区民体育館' }) })
  await visible(a)
  await a.locator(`#shared-event-${SID}`).getByText('区民体育館').waitFor({ timeout: 10000 })
  await btn('参加').tap()
  await saved(a)

  // ===== 3b. 共有する側(SCHEDULEの共有アイコン → 日付をカレンダーで選ぶ → 回答の種類は自動 → 「リンクを作成し共有する」) =====
  await ctxApp.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:5314' })
  const createCalls = () => ctl.seen.filter((r) => r.url.includes('rpc/create_schedule_share')).length
  const setShareApi = (mode) =>
    app.evaluate((m) => {
      window.__shared = null
      window.__shareCalls = 0
      const value =
        m === 'none'
          ? undefined
          : async (data) => {
              window.__shareCalls += 1
              if (m === 'abort') throw new DOMException('cancel', 'AbortError')
              if (m === 'notallowed') throw new DOMException('gesture', 'NotAllowedError')
              window.__shared = data
            }
      Object.defineProperty(navigator, 'share', { configurable: true, value })
    }, mode)
  await app.getByRole('button', { name: 'スケジュールを共有' }).tap()
  const sheet = app.getByRole('dialog')
  await sheet.getByText('スケジュールを共有').waitFor()
  const cal = sheet.getByTestId('share-calendar')
  const dayCell = (date) => cal.locator(`[data-date="${date}"]`)
  // カレンダーを、その日の月まで進めてタップする
  const tapDate = async (date) => {
    for (let i = 0; i < 6 && (await dayCell(date).count()) === 0; i++) await sheet.getByTestId('share-calendar-next').tap()
    await dayCell(date).tap()
  }
  check('SCHEDULE の共有ボタンから開くと、日付は未選択(今週などを自動で選ばない)・発行できない', (await sheet.getByTestId('share-day').count()) === 0 && (await sheet.getByTestId('share-clear-dates').count()) === 0 && (await sheet.getByTestId('share-create').isDisabled()))
  check('共有設定: 共有内容の選択(参加可能時間・出欠回答)とメッセージの編集欄はない(回答の種類・文面は自動)', (await sheet.getByRole('button', { name: '出欠回答', exact: true }).count()) === 0 && (await sheet.locator('textarea').count()) === 0)
  if ((await sheet.getByTestId('share-clear-dates').count()) > 0) await sheet.getByTestId('share-clear-dates').tap()
  check('一括解除: 選択がなくなり、発行できない', (await sheet.getByTestId('share-day').count()) === 0 && (await sheet.getByTestId('share-create').isDisabled()))
  // 予定のある日(D1)と、予定のない日(8日後・15日後 = 連続しない日付。月をまたぐことがある)
  const N8 = addDays(D, 8)
  const N15 = addDays(D, 15)
  await tapDate(D1)
  await sheet.getByTestId('share-calendar-prev').tap().catch(() => {})
  await tapDate(N8)
  await tapDate(N15)
  await sheet.locator(`[data-testid="share-day"][data-date="${D1}"][data-type="attendance"]`).waitFor({ timeout: 10000 })
  // 3日以上は折りたたむ(最初の2日だけ)。開いてから確かめる
  if ((await sheet.getByTestId('share-days-toggle').count()) > 0 && (await sheet.getByTestId('share-days-toggle').getAttribute('aria-expanded')) === 'false') await sheet.getByTestId('share-days-toggle').tap()
  const dayTypes = await sheet.getByTestId('share-day').evaluateAll((els) => els.map((e) => `${e.dataset.date}:${e.dataset.type}`))
  check('自動判定: 予定のある日は出欠、予定のない日は参加可能時間(連続しない日付・日付の順)', JSON.stringify(dayTypes) === JSON.stringify([`${D1}:attendance`, `${N8}:availability`, `${N15}:availability`]), dayTypes)
  check('予定のある日は点で示す(予定のない日には付けない)', (await dayCell(N15).locator('[data-event-dot]').count()) === 0)
  check('予定のない日に「予定を作成」が出る(予定のある日には出ない)', (await sheet.locator(`[data-testid="share-day"][data-date="${N8}"] [data-testid="share-create-event"]`).count()) === 1 && (await sheet.locator(`[data-testid="share-day"][data-date="${D1}"] [data-testid="share-create-event"]`).count()) === 0)
  // 選択済みの日をもう一度タップすると解除、もう一度で選択
  await tapDate(N15)
  check('選択済みの日をタップすると解除', (await sheet.locator(`[data-testid="share-day"][data-date="${N15}"]`).count()) === 0)
  await tapDate(N15)
  const preview0 = await sheet.getByTestId('share-message').textContent()
  check('メッセージを自動で作る(チーム名・参加可能時間の日・出欠の予定・依頼文。URLは作成前は仮の表示)', preview0.startsWith('【TEAM A｜スケジュール確認】') && preview0.includes('■ 参加できる時間帯の入力') && preview0.includes('■ 出欠の回答') && preview0.includes('06:30〜07:00') && preview0.includes('参加できる時間帯の入力と、練習の出欠の回答をお願いします。') && !/\/s#/.test(preview0), preview0)
  // 予定を含めないと、その日は発行できない(予定のある日で何も聞かない日を作らない)
  await sheet.locator(`[data-testid="share-day"][data-date="${D1}"] [data-testid="share-event"]`).tap()
  check('予定のある日で予定をすべて外すと発行できない(理由を表示)', (await sheet.getByTestId('share-create').isDisabled()) && (await sheet.getByTestId('share-error').textContent()).includes('予定がある日'))
  await sheet.locator(`[data-testid="share-day"][data-date="${D1}"] [data-testid="share-event"]`).tap()
  // 発行 → 共有メニュー(連打しても発行は1回)
  await setShareApi('ok')
  const before3b = createCalls()
  await sheet.getByTestId('share-create').evaluate((el) => {
    el.click()
    el.click()
    el.click()
  })
  await app.waitForFunction(() => !!window.__shared, null, { timeout: 15000 })
  const shared1 = await app.evaluate(() => window.__shared)
  const issuedUrl = shared1.text.match(/http:\/\/localhost:5314\/s#[A-Za-z0-9_-]{43}/)?.[0]
  check('「リンクを作成し共有する」: 連打しても発行は1回・共有メニューは1回', createCalls() - before3b === 1 && (await app.evaluate(() => window.__shareCalls)) === 1, { creates: createCalls() - before3b })
  check('共有メニューに、発行したURLを入れたメッセージを渡す', !!issuedUrl && shared1.text.startsWith('【TEAM A｜スケジュール確認】') && shared1.text.trim().endsWith(issuedUrl), shared1)
  const issuedRow = sql(`select array_to_string(kinds, ',') || ' ' || array_to_string(selected_dates, ',') || ' ' || array_to_string(availability_dates, ',') || ' ' || array_to_string(event_ids, ',') from schedule_shares where team_id = '${TEAM}' order by created_at desc limit 1`)
  check('発行: 選んだ日付だけ(間の日を含めない)・参加可能時間の日・選んだ予定だけをDBに保存', issuedRow === `attendance,availability ${D1},${N8},${N15} ${N8},${N15} ${SID}`, issuedRow)
  // 共有を続ける: もう一度共有しても発行しない(同じリンク)
  await setShareApi('ok')
  await sheet.getByTestId('share-again').tap()
  await app.waitForFunction(() => !!window.__shared)
  check('発行後の「共有する」: 同じリンクを使い、発行し直さない', createCalls() - before3b === 1 && (await app.evaluate(() => window.__shared.text)).includes(issuedUrl))
  // 共有をキャンセルしても、同じリンクを使える
  await setShareApi('abort')
  await sheet.getByTestId('share-again').tap()
  await app.getByTestId('share-notice').filter({ hasText: 'キャンセル' }).waitFor()
  check('共有をキャンセル: 案内を出し、発行済みのリンクを再利用できる(発行し直さない)', createCalls() - before3b === 1 && (await sheet.getByTestId('share-again').count()) === 1)
  await sheet.getByRole('button', { name: '全文をコピー' }).tap()
  await app.getByRole('status').filter({ hasText: 'コピーしました' }).waitFor()
  check('全文をコピー: 発行したURLを含むメッセージ', (await app.evaluate(() => navigator.clipboard.readText())).includes(issuedUrl))
  await sheet.getByRole('button', { name: 'URLだけコピー' }).tap()
  check('URLだけコピー', (await app.evaluate(() => navigator.clipboard.readText())) === issuedUrl)
  await shot(app, 'share-sheet')
  // 発行したURLを、ログイン情報のないブラウザで開く: 選んだ日付・予定だけ
  const opened = await openShare(issuedUrl.split('#')[1])
  await opened.getByTestId('shared-team').waitFor({ timeout: 15000 })
  const openedDates = await opened.getByTestId('shared-dates').textContent()
  check('発行したURLを開ける: 選んだ日付を表示(連続しない日付)', (await opened.getByTestId('shared-team').textContent()) === 'TEAM A' && openedDates.split('・').length === 3, openedDates)
  // 選択を変えると、発行済みのリンクは使わない(古いリンクをメッセージに入れない)。iOS で共有メニューを開けない場合(NotAllowedError)
  await tapDate(N15)
  check('選択を変えると「リンクを作成し共有する」に戻る(前のリンクは使わない)', (await sheet.getByTestId('share-create').count()) === 1 && (await sheet.getByTestId('share-again').count()) === 0)
  await setShareApi('notallowed')
  await sheet.getByTestId('share-create').tap()
  await sheet.getByTestId('share-again').waitFor({ timeout: 15000 })
  await app.getByTestId('share-notice').filter({ hasText: '「共有する」を押して' }).waitFor()
  await sheet.getByRole('button', { name: '全文をコピー' }).tap()
  await app.getByRole('status').filter({ hasText: 'コピーしました' }).waitFor()
  const copied2 = await app.evaluate(() => navigator.clipboard.readText())
  const issuedUrl2 = copied2.match(/http:\/\/localhost:5314\/s#[A-Za-z0-9_-]{43}/)?.[0]
  check('共有メニューを開けない(iOS で発行の通信の後): 発行済みのリンクの「共有する」「コピー」を出す・新しいURLだけを入れる', createCalls() - before3b === 2 && !!issuedUrl2 && issuedUrl2 !== issuedUrl && !copied2.includes(issuedUrl), { creates: createCalls() - before3b })
  await setShareApi('ok')
  await sheet.getByTestId('share-again').tap()
  await app.waitForFunction(() => !!window.__shared)
  check('「共有する」(新しいユーザー操作)で共有メニューを開く・発行し直さない', createCalls() - before3b === 2 && (await app.evaluate(() => window.__shared.text)).includes(issuedUrl2))
  // 共有メニューが無い環境: 発行してメッセージをコピー
  await tapDate(N8)
  await setShareApi('none')
  await app.evaluate(() => navigator.clipboard.writeText(''))
  await sheet.getByTestId('share-create').tap()
  await app.getByTestId('share-notice').filter({ hasText: 'メッセージをコピーしました' }).waitFor({ timeout: 15000 })
  check('共有メニューが無い環境: 発行し、URLを含むメッセージをコピーする', /\/s#[A-Za-z0-9_-]{43}/.test(await app.evaluate(() => navigator.clipboard.readText())))
  // 発行に失敗したときは、共有メニューを開かない
  await tapDate(N8)
  await setShareApi('ok')
  ctl.failCreate = 1
  await sheet.getByTestId('share-create').tap()
  await sheet.getByTestId('share-error').filter({ hasText: 'リンクを作成できませんでした' }).waitFor({ timeout: 15000 })
  check('発行に失敗: 共有メニューを開かず、理由を表示する(もう一度押せる)', (await app.evaluate(() => window.__shareCalls)) === 0 && (await sheet.getByTestId('share-create').isEnabled()))
  // 発行済みのリンク: 同じ端末で発行したURLを再コピー → 無効化
  await sheet.getByRole('button', { name: /発行済みのリンク/ }).tap()
  const issuedList = sheet.getByTestId('issued-links')
  await issuedList.getByRole('button', { name: 'URLをコピー' }).first().waitFor({ timeout: 10000 })
  const firstId = sql(`select id from schedule_shares where team_id = '${TEAM}' and selected_dates is not null order by created_at limit 1`)
  await sheet.getByRole('button', { name: /発行済みのリンク/ }).tap()
  await rest('/rpc/manage_schedule_share', { method: 'POST', body: JSON.stringify({ p_share_id: firstId, p_action: 'revoke' }) }, USER)
  await visible(opened)
  await opened.getByText('このリンクは無効になりました').waitFor({ timeout: 10000 })
  check('発行済みのリンク: 無効化すると、開いている共有画面もすぐに使えなくなる', true)
  await app.keyboard.press('Escape')
  await sheet.waitFor({ state: 'hidden' })
  // 練習予定の詳細から、その予定だけの出欠を共有
  await app.getByRole('button', { name: /練習 06:30〜07:00/ }).first().tap()
  await app.getByRole('button', { name: 'この予定の出欠を共有' }).tap()
  const sheet2 = app.getByRole('dialog')
  await sheet2.locator(`[data-testid="share-day"][data-date="${D1}"][data-type="attendance"]`).waitFor({ timeout: 10000 })
  const msg2 = await sheet2.getByTestId('share-message').textContent()
  check('練習予定の詳細から: その日・その予定を選んだ状態で開く(出欠)', msg2.includes('■ 出欠の回答') && msg2.includes('06:30〜07:00') && msg2.includes('練習の出欠の回答をお願いします。') && (await sheet2.getByTestId('share-day').count()) === 1 && (await sheet2.getByRole('checkbox', { checked: true }).count()) === 1, msg2)
  await app.keyboard.press('Escape')

  // ===== 4. 再読み込み(同じブラウザ): メンバーは端末に記憶せず、選び直す =====
  await a.reload()
  await a.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' }).waitFor({ timeout: 15000 })
  check('再読み込み: メンバーは記憶せず、選び直しを求める', (await a.getByTestId('shared-member').textContent()).includes('タップして選択'))
  await pickShareMember(a)
  await block(a, D1, 9).waitFor({ timeout: 15000 })
  await sleep(800)
  check('再読み込み: 選び直すと、表示がDBと一致する', !(await pressed(a, D1, 9)) && (await pressed(a, D1, 10)) && (await pressed(a, D1, 0)))

  // ===== 5. 閲覧専用リンク =====
  const ro = await openShare(roShare.token)
  await ro.getByTestId('shared-event').first().waitFor({ timeout: 15000 })
  await shot(ro, 'share-readonly')
  check('閲覧専用リンク: 練習予定だけを表示し、メンバー選択・入力欄を出さない', (await ro.getByTestId('shared-member').count()) === 0 && (await ro.locator('[data-block]').count()) === 0 && (await ro.getByRole('button', { name: /: 参加$/ }).count()) === 0)
  const roBefore = JSON.stringify(await dbResponse())
  const roWrite = await rest('/rpc/save_shared_attendance', { method: 'POST', body: JSON.stringify({ p_token: roShare.token, p_game_id: SID, p_player_id: P1, p_response: 'no', p_schedule_key: `${D1}|06:30|07:00|区民体育館` }) }, ANON)
  check('閲覧専用リンク: 直接リクエストしても回答は保存できない', roWrite.data?.status === 'forbidden' && JSON.stringify(await dbResponse()) === roBefore, roWrite)

  // ===== 6. 無効化: 入力中(未提出)にリンクが無効化されたら、提出しても保存されず、画面は無効の表示になる =====
  await block(a, D1, 11).tap()
  check('入力中の変更は端末に保存しない(送信待ちとして残さない)', await a.evaluate(() => !localStorage.getItem('scheduleAvailabilityOutbox:v2') || Object.keys(JSON.parse(localStorage.getItem('scheduleAvailabilityOutbox:v2'))).length === 0))
  await rest('/rpc/manage_schedule_share', { method: 'POST', body: JSON.stringify({ p_share_id: share.id, p_action: 'revoke' }) }, USER)
  await a.getByRole('button', { name: /スケジュールを提出する/ }).tap()
  await a.getByText('このリンクは無効になりました').waitFor({ timeout: 15000 })
  check('無効化: 提出しても変更はDBに保存されない', ((await dbMask()) & bits(22, 23)) === 0, await dbMask())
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
  await member.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' }).waitFor({ timeout: 15000 })
  check('チームに参加済みの端末でも、端末に残っていた選手を使わず、メンバーを選び直す', (await member.getByTestId('shared-member').textContent()).includes('タップして選択'))
  await pickShareMember(member)
  await member.getByRole('button', { name: 'アプリで開く' }).waitFor({ timeout: 15000 })
  check('チームに参加済みの端末: 「アプリで開く」が出る', true)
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
  const submitBtn = (page) => page.getByRole('button', { name: /スケジュールを提出する|提出しています/ })
  const completed = (page) => page.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' })
  const usersBefore = counts()
  // (1) 保存の失敗: 完了にしない(ポップアップを出さない)、入力内容を残し、もう一度押すと提出できる
  const f = await openShare(live2.token, { init: sessionInit(null, null) })
  await pickShareMember(f)
  await block(f, D1, 9).waitFor({ timeout: 15000 })
  await f.route('**/rpc/save_shared_availability', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"テスト用の失敗"}' }))
  await block(f, D1, 9).tap()
  await submitBtn(f).tap()
  await f.getByRole('alert').filter({ hasText: '保存できませんでした' }).waitFor({ timeout: 15000 })
  check('提出: 保存に失敗したときは完了にせず、ポップアップを出さない(入力内容を残し、再提出できる)', (await completed(f).count()) === 0 && (await submitBtn(f).isEnabled()) && (await pressed(f, D1, 9)))
  await f.unroute('**/rpc/save_shared_availability')
  // (2) 連打しても1回だけ保存する。保存が終わってから完了のポップアップ(お礼・カウントダウン・手動のリンク)
  let saves = 0
  f.on('request', (r) => r.url().includes('save_shared_availability') && saves++)
  await submitBtn(f).tap()
  await submitBtn(f).tap({ force: true, timeout: 1000 }).catch(() => {})
  await completed(f).waitFor({ timeout: 15000 })
  const ctext = await completed(f).textContent()
  check('提出: 保存が終わると画面中央に完了のポップアップ(お礼・3秒のカウントダウン・手動のリンク)', ctext.includes('ご協力ありがとうございます。') && ctext.includes('秒で自動的に戻ります。') && ctext.includes('自動的に戻らない場合はこちらをタップ') && (await f.getByRole('dialog').count()) === 1, ctext)
  check('提出: 入力した回答が保存される', ((await dbMask(D1)) & bits(18, 19)) !== 0, await dbMask(D1))
  check('提出: 連打しても保存は1回だけ', saves === 1, saves)
  await f.waitForURL((u) => u.pathname !== '/s', { timeout: 8000 })
  check('提出(未ログインの端末): 3秒後にオンボーディングへ移る(URLに共有のトークンを含まない)', new URL(f.url()).pathname === '/onboarding' && !f.url().includes('#') && !f.url().includes(live2.token), f.url())
  // (3) 未回答のままでも提出できる。別チームだけに所属する端末は、共有元のチームの画面へ移らない(オンボーディングへ)
  const other = await openShare(live2.token, { init: sessionInit(jwt({ role: 'authenticated', sub: UB2, aud: 'authenticated' }), UB2) })
  await pickShareMember(other)
  await block(other, D1, 9).waitFor({ timeout: 15000 })
  await submitBtn(other).tap()
  await completed(other).waitFor({ timeout: 15000 })
  check('提出: 未回答のままでも提出できる', true)
  await other.getByRole('button', { name: '自動的に戻らない場合はこちらをタップ' }).tap()
  await other.waitForURL((u) => u.pathname !== '/s', { timeout: 8000 })
  check('提出(別のチームだけに参加している端末・手動のリンク): 共有元のチームの画面へは移らず、オンボーディングへ', new URL(other.url()).pathname === '/onboarding', other.url())
  // (4) このチームに参加済みの端末(ログイン済み・サーバーで所属を確認): 3秒後に通常のアプリ(PRACTICE)へ。共有のトークンは引き継がない
  const mem = await openShare(live2.token, { init: sessionInit(USER, U1) })
  await pickShareMember(mem)
  await block(mem, D1, 9).waitFor({ timeout: 15000 })
  await submitBtn(mem).tap()
  await completed(mem).waitFor({ timeout: 15000 })
  await mem.waitForURL((u) => u.pathname === '/practice', { timeout: 8000 })
  await mem.waitForLoadState('networkidle').catch(() => {})
  await sleep(500)
  check('提出(チームに参加済みの端末): 3秒後に通常のアプリの対象チームの画面へ移る(URLに共有のトークンを含まない)', new URL(mem.url()).pathname === '/practice' && new URL(mem.url()).hash === '' && !mem.url().includes(live2.token) && (await mem.evaluate(() => localStorage.getItem('activeTeamId'))) === TEAM, mem.url())
  check('提出: auth.users・team_members は増えない(共有画面では匿名サインインしない・チームに参加しない)', counts() === usersBefore, { before: usersBefore, after: counts() })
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
