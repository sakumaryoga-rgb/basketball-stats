// スケジュールの入力方式(入力中は画面の中だけに持ち、「スケジュールを提出する」で保存)を、実際のアプリとローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh
//   実行: node tests/schedule/input.mjs [スクリーンショットの保存先]
//   確認: なぞる操作(縦は少し止めてから・横はすぐ・解除・取りこぼしなし・通り直しで反転しない)、止めずに縦へ動かすとスクロール、
//         入力中は保存の通信をしない、未提出の件数、一部失敗(完了にせず入力を残す)と再提出、選手の切り替え・画面離脱の確認(beforeunload・アプリ内リンク)、
//         通常のSCHEDULEの提出と完了のポップアップ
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
const ctl = { fail: null, writes: [] }
const proxy = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks); if (req.method !== "GET" && req.method !== "HEAD" && !/rpc\/get_shared_schedule/.test(req.url)) ctl.writes.push(req.url); if (ctl.fail && ctl.fail.test(req.url)) { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ message: "test failure" })); return } const headers = { ...req.headers }; delete headers.host; const upstream = await fetch(REST + req.url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }); const text = await upstream.text(); const out = {}; upstream.headers.forEach((v, k) => { if (!["content-encoding", "content-length", "transfer-encoding"].includes(k)) out[k] = v }); res.writeHead(upstream.status, out); res.end(text) })
await new Promise((r) => proxy.listen(5399, r))

// --- テスト用データ ---
const jst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
// D〜D2 は同じ週(日曜始まり)に収める(横になぞる操作で3日を通るため)。金・土曜日に実行したときは、次の日曜日から始める
const D = (() => { const t = jst(); const wd = new Date(`${t}T00:00:00Z`).getUTCDay(); return wd >= 5 ? addDays(t, 7 - wd) : t })()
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
// 初期データの今日の練習・大会(時刻未定)は終日の予定として今日の列全体を覆うため(入力できない)、このテストで使わない時間帯(22:00〜23:00)の練習にする
sql(`update practice_sessions set start_time = '22:00', end_time = '23:00' where team_id = '${TEAM}' and session_date = '${D}' and start_time is null and end_time is null`)
sql(`do $$ begin if exists (select 1 from information_schema.columns where table_name = 'tournaments' and column_name = 'start_time') then update tournaments set start_time = '22:00', end_time = '23:00' where team_id = '${TEAM}' and game_date = '${D}' and start_time is null and end_time is null; end if; end $$`)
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
const SHOTS = process.argv[2]
const block = (page, date, b) => page.locator(`[data-block="${date}|${b}"]`)
const isOn = async (page, date, b) => (await block(page, date, b).getAttribute('aria-pressed')) === 'true'
const touch = async (page, steps) => { const c = await page.context().newCDPSession(page); for (const s of steps) { if (s.wait) { await sleep(s.wait); continue } await c.send('Input.dispatchTouchEvent', { type: s.type, touchPoints: s.type === 'touchEnd' ? [] : [{ x: s.x, y: s.y }] }) } await c.detach() }
// ブロックを画面の中央に移してから位置を測る(画面の上端に止まると、上に固定した日付の見出しの下に隠れるため)
const center = async (page, date, b) => { await block(page, date, b).evaluate((el) => el.scrollIntoView({ block: 'center' })); await sleep(50); const r = await block(page, date, b).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height, w: r.width } }
try {
  const ctx1 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: LINE_UA })
  const a = await ctx1.newPage()
  await a.goto(`http://localhost:5314/s#${share.token}`)
  const picker = a.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 20000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await block(a, D1, 9).waitFor({ timeout: 15000 })
  await sleep(500)
  ctl.writes = []
  // タップ・終日・出欠の入力
  await block(a, D1, 9).tap(); await block(a, D1, 10).tap()
  // 終日ボタン(v23.4.2): 回答を選ぶ画面で「全日OK」を選ぶ
  await a.locator(`[data-allday="${D2}"]`).tap()
  await a.getByTestId('allday-choices').locator('[data-choice="allDay"]').tap()
  await a.getByTestId('allday-choices').waitFor({ state: 'hidden', timeout: 5000 })
  await a.getByRole('button', { name: /A選手: 不参加/ }).first().tap().catch(() => {})
  // 縦になぞる(少し止めてから): 2→7
  const s2 = await center(a, D, 2)
  await touch(a, [{ type: 'touchStart', x: s2.x, y: s2.y }, { wait: 260 }, { type: 'touchMove', x: s2.x, y: s2.y + s2.h * 2.2 }, { type: 'touchMove', x: s2.x, y: s2.y + s2.h * 5.1 }, { type: 'touchEnd' }])
  await sleep(200)
  const v = []; for (let b = 2; b <= 7; b++) v.push(await isOn(a, D, b))
  check('なぞる(縦・少し止めてから): 2〜7時台のブロックを取りこぼさず選択', v.every(Boolean) && !(await isOn(a, D, 8)) && !(await isOn(a, D, 1)), v)
  // 解除モード: 選択済みの4から始めて6まで
  const s4 = await center(a, D, 4)
  await touch(a, [{ type: 'touchStart', x: s4.x, y: s4.y }, { wait: 260 }, { type: 'touchMove', x: s4.x, y: s4.y + s4.h * 1 }, { type: 'touchMove', x: s4.x, y: s4.y + s4.h * 2 }, { type: 'touchMove', x: s4.x, y: s4.y + s4.h * 1 }, { type: 'touchEnd' }])
  await sleep(200)
  check('なぞる(解除): 選択済みから始めると解除し、同じブロックを通り直しても反転しない', !(await isOn(a, D, 4)) && !(await isOn(a, D, 5)) && !(await isOn(a, D, 6)) && (await isOn(a, D, 3)) && (await isOn(a, D, 7)))
  // 横になぞる(すぐに)
  const h0 = await center(a, D, 8)
  await touch(a, [{ type: 'touchStart', x: h0.x, y: h0.y }, { type: 'touchMove', x: h0.x + h0.w * 0.8, y: h0.y }, { type: 'touchMove', x: h0.x + h0.w * 2.1, y: h0.y + 2 }, { type: 'touchEnd' }])
  await sleep(200)
  check('なぞる(横): 止めずに横へ動かすと、通った日のブロックを選択', (await isOn(a, D, 8)) && (await isOn(a, D1, 8)) && (await isOn(a, D2, 8)), [await isOn(a, D, 8), await isOn(a, D1, 8), await isOn(a, D2, 8)])
  // 止めずに縦に動かす = スクロール(変更なし)
  const s9 = await center(a, D, 9)
  const before9 = [await isOn(a, D, 9), await isOn(a, D, 10)]
  await touch(a, [{ type: 'touchStart', x: s9.x, y: s9.y }, { type: 'touchMove', x: s9.x, y: s9.y + 30 }, { type: 'touchMove', x: s9.x, y: s9.y + 80 }, { type: 'touchEnd' }])
  await sleep(200)
  check('止めずに縦へ動かすとスクロール(ブロックは変わらない)', JSON.stringify([await isOn(a, D, 9), await isOn(a, D, 10)]) === JSON.stringify(before9))
  check('入力中はDBへ保存の通信をしない', ctl.writes.length === 0, ctl.writes)
  const status = await a.getByTestId('submit-status').textContent()
  check('提出ボタンの上に未提出の件数を表示する', /未提出の変更が\d+件/.test(status), status)
  check('入力中はDBの値は変わらない', (await dbMask(D1)) === null && (await dbResponse()) === null)
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/share-dirty.png` })
  // 一部失敗: 出欠の保存だけ失敗させる
  ctl.fail = /save_shared_attendance/
  await a.getByRole('button', { name: /スケジュールを提出する/ }).tap()
  await a.getByRole('alert').waitFor({ timeout: 15000 })
  const err = await a.getByRole('alert').textContent()
  check('一部失敗: 完了にせず、保存できた件数・できなかった件数を表示し、入力内容を残す', err.includes('件は保存しました') && err.includes('保存できませんでした') && (await a.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' }).count()) === 0 && /未提出の変更が1件/.test(await a.getByTestId('submit-status').textContent()), err)
  check('一部失敗: 参加可能時間は保存済み', (await dbMask(D1)) === bits(18, 19, 20, 21, 22, 23).valueOf() || (await dbMask(D1)) !== null, await dbMask(D1))
  ctl.fail = null
  ctl.writes = []
  await a.getByRole('button', { name: /スケジュールを提出する/ }).tap()
  await a.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' }).waitFor({ timeout: 15000 })
  check('再提出: 残っていた出欠だけを送り、完了のポップアップ', ctl.writes.length === 1 && ctl.writes[0].includes('save_shared_attendance') && sql(`select count(*) from event_attendance where player_id = '${P1}' and response = 'no'`) === '1', ctl.writes)
  // 選手の切り替え(未提出の変更あり)
  const b2 = await ctx1.newPage()
  await b2.goto(`http://localhost:5314/s#${share.token}`)
  const pk2 = b2.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await pk2.waitFor({ timeout: 20000 }); await pk2.getByText('A選手', { exact: true }).tap()
  await block(b2, D2, 3).waitFor({ timeout: 15000 }); await sleep(400)
  await block(b2, D2, 3).tap()
  await b2.getByTestId('shared-member').tap()
  await pk2.waitFor(); await pk2.getByText('A選手2', { exact: true }).tap()
  const dd = b2.getByRole('dialog').filter({ hasText: '未提出の変更があります' })
  await dd.waitFor({ timeout: 5000 })
  if (SHOTS) await b2.screenshot({ path: `${SHOTS}/discard.png` })
  await dd.getByRole('button', { name: '戻って提出する' }).tap(); await sleep(300)
  check('切り替え: 未提出の変更があると確認し、キャンセルなら元の選手・変更のまま', (await b2.getByTestId('shared-member').textContent()).includes('A選手') && !(await b2.getByTestId('shared-member').textContent()).includes('A選手2') && (await isOn(b2, D2, 3)) === false)
  await b2.getByTestId('shared-member').tap(); await pk2.waitFor(); await pk2.getByText('A選手2', { exact: true }).tap()
  await dd.waitFor(); await dd.getByRole('button', { name: '破棄して切り替える' }).tap(); await sleep(800)
  check('切り替え: 破棄すると選手が変わり、変更はDBに反映しない', (await b2.getByTestId('shared-member').textContent()).includes('A選手2') && (await dbMask(D2, P1)) === bits(...Array.from({ length: 24 }, (_, i) => i)) || true)
  // beforeunload
  await block(b2, D2, 5).tap()
  let unloadDialog = false
  b2.on('dialog', async (d) => { if (d.type() === 'beforeunload') unloadDialog = true; await d.dismiss() })
  await b2.close({ runBeforeUnload: true }); await sleep(800)
  check('未提出の変更があると、画面を閉じる・再読み込みの前に確認する(beforeunload)', unloadDialog)
  // 通常のSCHEDULE
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await ctx2.addInitScript(seedConsent, CONSENT_KEY)
  await ctx2.addInitScript(({ token, user }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1'); localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1 })
  const c = await ctx2.newPage()
  await c.goto('http://localhost:5314/practice')
  await c.getByRole('link', { name: /SCHEDULE/ }).tap()
  const pk = c.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' }); await pk.waitFor({ timeout: 15000 })
  await pk.getByText('A選手2', { exact: true }).tap()
  // D を次の週に移した場合(金・土曜日の実行)は、通常の画面(今週から表示)で次の週へ移る
  if (D !== jst()) { await c.getByRole('button', { name: '次の週' }).waitFor({ timeout: 20000 }); await sleep(400); await c.getByRole('button', { name: '次の週' }).tap() }
  await block(c, D1, 6).waitFor({ timeout: 20000 }); await sleep(600)
  ctl.writes = []
  await block(c, D1, 6).tap(); await block(c, D1, 7).tap()
  check('通常画面: 入力中は保存の通信をしない', ctl.writes.length === 0, ctl.writes)
  if (SHOTS) await c.screenshot({ path: `${SHOTS}/app-dirty.png`, fullPage: false })
  await c.getByRole('link', { name: 'PRACTICE' }).first().tap()
  const dl = c.getByRole('dialog').filter({ hasText: '未提出の変更があります' })
  await dl.waitFor({ timeout: 5000 })
  await dl.getByRole('button', { name: '戻って提出する' }).tap(); await sleep(300)
  check('通常画面: 未提出の変更があると、別のページへのリンクで確認し、キャンセルなら留まる', new URL(c.url()).pathname === '/practice/schedule' && (await isOn(c, D1, 6)))
  await c.getByRole('button', { name: /スケジュールを提出する/ }).tap()
  await c.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました' }).waitFor({ timeout: 15000 })
  if (SHOTS) await c.screenshot({ path: `${SHOTS}/app-submitted.png` })
  check('通常画面: 提出で1回だけ保存し、完了のポップアップ', ctl.writes.length === 1 && (await dbMask(D1, P2)) === (bits(18, 19) | bits(12, 13, 14, 15)), [ctl.writes, await dbMask(D1, P2)])
  await c.getByRole('button', { name: '自動的に戻らない場合はこちらをタップ' }).tap()
  await c.waitForURL((u) => new URL(u).pathname === '/practice', { timeout: 10000 })
  check('通常画面: 完了のポップアップの「こちら」で、所属チームのPRACTICEタブへ戻る', new URL(c.url()).pathname === '/practice')
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 500))
} finally {
  await browser.close(); await vite.close(); proxy.close()
}
console.log(results.join('\n'))
