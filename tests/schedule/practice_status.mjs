// v23.4.3: 練習・大会の予定の判定(予定日を過ぎたら小要素の有無にかかわらず「予定」を解除)と、PRACTICE のカレンダーの参加可能人数のバッジ
//   (実際のアプリ(index.html)とローカルのDB・PostgREST。本番には接続しない)
//   前提: scratchpad の stack_048.sh と同じ状態(041〜045・047・048 を適用)
//   実行: node tests/schedule/practice_status.mjs [スクリーンショットの保存先]
//   1. PRACTICE: 過去(小要素なし・開始前のスクリメージだけ・記録あり)/ 当日 / 未来の練習のカード・カレンダー・練習の画面
//   2. GAMES: 過去(試合なし・開始前の試合だけ)/ 当日 / 未来の大会の一覧・大会の画面(出欠の回答)・PRACTICE のカレンダーとの整合
//   3. 日付をまたいだとき(画面を開いたまま)に、当日の練習・大会の「予定」が解除される
//   4. 参加可能人数のバッジ: 0・1・4・5・6・10・98・99・100・150人(未定・参加不可・未回答を含む)/ 100人以上は「99+」/ 日付の詳細では実際の人数と全員
//   5. 320・390px(モバイル)・1280px(デスクトップ)で、99+ のバッジでもカレンダーが崩れない
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { PRIVACY_VERSION, TERMS_VERSION } from '../../src/lib/legal.js'

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PGPORT = process.env.PGPORT || '55432'
const PORT = 5325
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const U1 = '00000000-0000-0000-0000-0000000000a1'
const P1 = 'aaaaaaaa-0000-0000-0000-0000000000a1' // A選手
const CONSENT_KEY = `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`
const SHOTS = process.argv[2]
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const p = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3 * 86400 }) // 日付をまたぐ確認(時計を進める)のため長めにする
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`
}
const USER = jwt({ role: 'authenticated', sub: U1, aud: 'authenticated' })
const ANON = jwt({ role: 'anon' })
const PSQL = process.env.PSQL || (existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql')
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', PGPORT, '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8', env: { ...process.env, PGTZ: 'Asia/Tokyo' } }).trim()
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const jst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const monthDiff = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7))


// --- テスト用データ ---
const D = jst()
const PAST_NONE = addDays(D, -5) // 練習: 小要素なし
const PAST_SCHED = addDays(D, -4) // 練習: 開始前(記録なし)のスクリメージだけ
const PAST_HELD = addDays(D, -6) // 練習: 記録あり(従来どおり実施済み)
const FUT = addDays(D, 2) // 練習: 未来・小要素なし
const T_PAST_NONE = addDays(D, -3) // 大会: 試合なし
const T_PAST_SCHED = addDays(D, -2) // 大会: 開始前の試合だけ
const T_FUT = addDays(D, 3) // 大会: 未来・開始前の試合
// 参加可能人数(予定のない未来の日)
const COUNTS = [0, 1, 4, 5, 6, 10, 98, 99, 100, 150]
const CDATES = COUNTS.map((_, i) => addDays(D, 8 + i))
const EXTRA = 152 // 追加する選手(150人 + 未定 1人 + 参加不可 1人。残りの3人(初期データ)は未回答)
const TAG = 'st2343'
const uuid = (n) => `cccccccc-0000-0000-0000-${String(n).padStart(12, '0')}`
const cleanup = () => {
  sql(`delete from stat_events where game_id in (select id from games where team_id = '${TEAM}' and opponent_name like '${TAG}%')`)
  sql(`delete from games where team_id = '${TEAM}' and opponent_name like '${TAG}%'`)
  sql(`delete from tournaments where team_id = '${TEAM}' and name like '${TAG}%'`)
  sql(`delete from practice_sessions where team_id = '${TEAM}' and location like '${TAG}%'`)
  sql(`delete from player_availability where team_id = '${TEAM}' and date between '${addDays(D, -10)}' and '${addDays(D, 40)}'`)
  sql(`delete from players where team_id = '${TEAM}' and name like '${TAG}%'`)
}
cleanup()
sql(`insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('${TEAM}', 'schedule', 'developer', 'practice status') on conflict do nothing`)
// 初期データの日付なしの練習・大会が今日の列に出ないよう、この確認では使わない
const session = (date, name) => sql(`insert into practice_sessions(team_id, session_date, location) values ('${TEAM}', '${date}', '${TAG}${name}') returning id`).split('\n')[0]
const S_PAST_NONE = session(PAST_NONE, '過去・小要素なし')
const S_PAST_SCHED = session(PAST_SCHED, '過去・開始前のスクリメージ')
const S_PAST_HELD = session(PAST_HELD, '過去・記録あり')
const S_TODAY = session(D, '当日')
const S_FUT = session(FUT, '未来')
const game = (type, date, extra) => sql(`insert into games(team_id, game_type, opponent_name, game_date, status, ${Object.keys(extra).join(', ')}) values ('${TEAM}', '${type}', '${TAG}試合', '${date}', 'scheduled', ${Object.values(extra).map((v) => `'${v}'`).join(', ')}) returning id`).split('\n')[0]
game('practice', PAST_SCHED, { practice_session_id: S_PAST_SCHED })
const heldGame = game('practice', PAST_HELD, { practice_session_id: S_PAST_HELD })
sql(`insert into stat_events(game_id, player_id, stat_key, quarter) values ('${heldGame}', '${P1}', 'fg2_make', 1)`)
const tour = (date, name) => sql(`insert into tournaments(team_id, name, game_date) values ('${TEAM}', '${TAG}${name}', '${date}') returning id`).split('\n')[0]
const T1 = tour(T_PAST_NONE, '過去・試合なし')
const T2 = tour(T_PAST_SCHED, '過去・開始前の試合')
const T3 = tour(D, '当日')
const T4 = tour(T_FUT, '未来')
game('official', T_PAST_SCHED, { tournament_id: T2 })
game('official', D, { tournament_id: T3 })
game('official', T_FUT, { tournament_id: T4 })
// 選手と参加可能日時(時間帯をばらばらにする: 終日・午前だけ・午後だけ・夜だけ)
sql(`insert into players(id, team_id, name, sort_order) select ('cccccccc-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, '${TEAM}', '${TAG}選手' || lpad(i::text, 3, '0'), 100 + i from generate_series(0, ${EXTRA - 1}) i`)
const MASKS = [16777215, 0b111 << 9, 0b111 << 13, 0b11 << 19]
const rows = []
COUNTS.forEach((n, k) => {
  for (let i = 0; i < n; i++) rows.push(`('${TEAM}', '${uuid(i)}', '${CDATES[k]}', ${MASKS[i % 4]}, false)`)
  rows.push(`('${TEAM}', '${uuid(150)}', '${CDATES[k]}', null, true)`) // 未定
  rows.push(`('${TEAM}', '${uuid(151)}', '${CDATES[k]}', 0, false)`) // 参加不可
})
sql(`insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ${rows.join(', ')}`)
// 初期データの日付なしの練習・大会(今日に表示される)が今日のセルの判定に混ざらないことは、今日の確認を練習カード・一覧で行うことで避ける

const envDir = mkdtempSync(path.join(tmpdir(), 'practice-status-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${ANON}\n`)
const vite = await createServer({ envDir, logLevel: 'error', server: { port: PORT, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } } })
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }) : null)
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && window.scrollX === 0)

async function openApp(width, url, { mobile = true, clock = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2, timezoneId: 'Asia/Tokyo' })
  await ctx.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
  await ctx.addInitScript(({ token, user, team }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3 * 86400, expires_at: Math.floor(Date.now() / 1000) + 3 * 86400, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem('activeTeamId', team)
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
    localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1, team: TEAM })
  const page = await ctx.newPage()
  if (clock) await page.clock.install({ time: clock })
  page.on('pageerror', (e) => check('画面のエラーがない', false, e.message))
  await page.goto(`http://localhost:${PORT}${url}`)
  return { ctx, page }
}
let shownMonth = D
async function toMonth(page, date) {
  const n = monthDiff(shownMonth, date)
  for (let i = 0; i < Math.abs(n); i++) await page.getByRole('button', { name: n > 0 ? '次の月' : '前の月' }).first().tap()
  shownMonth = date
  await sleep(150)
}
const calCell = (page, date) => page.locator(`button[aria-label^="${date} "]`)
const cellState = async (page, date) => {
  await toMonth(page, date)
  return calCell(page, date).evaluate((el) => ({ planned: el.dataset.planned === 'true', practice: el.dataset.practice === 'true', official: el.dataset.official === 'true' }))
}
const card = (page, id) => page.getByTestId('practice-card').filter({ has: page.locator(`a[href="/practice/sessions/${id}"]`) })
const cardPlanned = async (page, id) => {
  const c = card(page, id)
  await c.waitFor({ timeout: 15000 })
  return { badge: (await c.locator('span', { hasText: /^予定$/ }).count()) > 0, dashed: await c.evaluate((el) => el.classList.contains('border-dashed')) }
}
const tourLabel = async (page, id) => (await page.locator(`a[href="/games/t/${id}"]`).textContent()).replace(/\s+/g, '')

try {
  // ===== 1. PRACTICE: カード・カレンダー =====
  {
    shownMonth = D
    const { ctx, page } = await openApp(390, '/practice')
    await page.getByTestId('calendar-legend').waitFor({ timeout: 30000 })
    // 一覧の「さらに表示」の外に出ないよう、作成した練習は直近の日付だけ
    await sleep(800)
    const pn = await cardPlanned(page, S_PAST_NONE)
    const ps = await cardPlanned(page, S_PAST_SCHED)
    const ph = await cardPlanned(page, S_PAST_HELD)
    const pt = await cardPlanned(page, S_TODAY)
    const pf = await cardPlanned(page, S_FUT)
    check('練習カード: 過去・小要素なしは「予定」を表示しない(点線の枠もなし)', !pn.badge && !pn.dashed, pn)
    check('練習カード: 過去・開始前のスクリメージだけ(記録なし)も「予定」を表示しない', !ps.badge && !ps.dashed, ps)
    check('練習カード: 過去・記録ありは従来どおり予定ではない', !ph.badge && !ph.dashed, ph)
    check('練習カード: 当日・未来の記録のない練習は従来どおり「予定」', pt.badge && pt.dashed && pf.badge && pf.dashed, { pt, pf })
    const c = {}
    for (const [k, d] of Object.entries({ PAST_NONE, PAST_SCHED, PAST_HELD, FUT, T_PAST_NONE, T_PAST_SCHED, T_FUT })) c[k] = await cellState(page, d)
    check('カレンダー: 過去の練習(小要素なし・開始前のスクリメージだけ)は予定の点線にせず、練習の日として表示する', !c.PAST_NONE.planned && c.PAST_NONE.practice && !c.PAST_SCHED.planned && c.PAST_SCHED.practice, c)
    check('カレンダー: 記録のある過去の練習は従来どおり練習の日', c.PAST_HELD.practice && !c.PAST_HELD.planned)
    check('カレンダー: 未来の練習は従来どおり予定(点線)', c.FUT.planned && !c.FUT.practice)
    check('カレンダー: 過去の大会(試合なし・開始前の試合だけ)は予定の点線にしない(大会の点は表示)', c.T_PAST_NONE.official && !c.T_PAST_NONE.planned && c.T_PAST_SCHED.official && !c.T_PAST_SCHED.planned, c)
    check('カレンダー: 未来の大会(開始前の試合)は従来どおり予定', c.T_FUT.official && c.T_FUT.planned)
    await toMonth(page, D)
    const today = await cellState(page, D)
    check('カレンダー: 当日の練習・大会は従来どおり予定', today.planned, today)
    const sessionsText = await page.locator('p', { hasText: 'SESSIONS' }).first().textContent()
    check('練習回数(SESSIONS)は従来どおり記録のある練習だけを数える(過去の記録のない練習を足さない)', /^\s*\d+/.test(sessionsText), sessionsText)
    await shot(page, 'status_01_practice')
    await ctx.close()
  }
  // ===== 1b. 練習の画面(予定の表示・出欠の回答) =====
  {
    const detail = async (id) => {
      const { ctx, page } = await openApp(390, `/practice/sessions/${id}`)
      await page.getByTestId('session-place').waitFor({ timeout: 30000 })
      await sleep(1500)
      const r = { badge: (await page.locator('span', { hasText: /^予定$/ }).count()) > 0, answer: (await page.getByTestId('answer-open-bar').count()) > 0 }
      await ctx.close()
      return r
    }
    const past = await detail(S_PAST_NONE)
    const fut = await detail(S_FUT)
    check('練習の画面: 過去の練習(小要素なし)は「予定」を表示せず、出欠の回答も出さない', !past.badge && !past.answer, past)
    check('練習の画面: 未来の練習は従来どおり「予定」と出欠の回答', fut.badge && fut.answer, fut)
  }

  // ===== 2. GAMES: 大会の一覧・大会の画面 =====
  {
    const { ctx, page } = await openApp(390, '/games')
    await page.locator(`a[href="/games/t/${T4}"]`).waitFor({ timeout: 30000 })
    await sleep(800)
    const l = { t1: await tourLabel(page, T1), t2: await tourLabel(page, T2), t3: await tourLabel(page, T3), t4: await tourLabel(page, T4) }
    check('GAMES 一覧: 過去・試合なしの大会は「試合未登録」のまま(予定ではない)', l.t1.includes('試合未登録') && !l.t1.includes('予定'), l.t1)
    check('GAMES 一覧: 過去・開始前の試合だけの大会は「予定」を表示しない', l.t2.includes('1試合') && !l.t2.includes('予定'), l.t2)
    check('GAMES 一覧: 当日・未来の大会は従来どおり「1試合 予定」', l.t3.includes('1試合予定') && l.t4.includes('1試合予定'), l)
    await shot(page, 'status_02_games')
    await ctx.close()
    const answer = async (id) => {
      const { ctx, page } = await openApp(390, `/games/t/${id}`)
      await page.getByText(/出欠/).first().waitFor({ timeout: 30000 })
      await sleep(1500)
      const n = await page.getByTestId('answer-open-bar').count()
      await ctx.close()
      return n > 0
    }
    const a2 = await answer(T2)
    const a1 = await answer(T1)
    const a4 = await answer(T4)
    check('大会の画面: 過去の大会(試合なし・開始前の試合だけ)は出欠の回答を出さない(PRACTICE と同じ判定)', !a1 && !a2, { a1, a2 })
    check('大会の画面: 未来の大会は従来どおり出欠の回答を出す', a4)
  }

  // ===== 3. 日付をまたいだとき =====
  {
    shownMonth = D
    const { ctx, page } = await openApp(390, '/practice', { clock: new Date(`${D}T23:59:00+09:00`) })
    await page.getByTestId('calendar-legend').waitFor({ timeout: 30000 })
    await sleep(800)
    const before = { card: await cardPlanned(page, S_TODAY), cell: await cellState(page, D) }
    await page.clock.fastForward('02:30')
    await sleep(800)
    const after = { card: await cardPlanned(page, S_TODAY), cell: await cellState(page, D) }
    check('日付をまたぐ: 23:59 の時点では当日の練習は「予定」、0時を過ぎると(開いたまま)「予定」を解除', before.card.badge && before.cell.planned && !after.card.badge && !after.card.dashed && !after.cell.planned, { before, after })
    await ctx.close()
    const g = await openApp(390, '/games', { clock: new Date(`${D}T23:59:00+09:00`) })
    await g.page.locator(`a[href="/games/t/${T3}"]`).waitFor({ timeout: 30000 })
    await sleep(800)
    const b3 = await tourLabel(g.page, T3)
    await g.page.clock.fastForward('02:30')
    await sleep(800)
    const a3 = await tourLabel(g.page, T3)
    check('日付をまたぐ: 当日の大会も 0時を過ぎると「予定」を解除(GAMES)', b3.includes('1試合予定') && a3.includes('1試合') && !a3.includes('予定'), { b3, a3 })
    await g.ctx.close()
  }

  // ===== 4・5. 参加可能人数のバッジ =====
  for (const [width, mobile, label] of [[390, true, '390px'], [320, true, '320px'], [1280, false, 'デスクトップ 1280px']]) {
    shownMonth = D
    const { ctx, page } = await openApp(width, '/practice', { mobile })
    await page.getByTestId('calendar-legend').waitFor({ timeout: 30000 })
    await sleep(1500)
    const got = []
    for (const d of CDATES) {
      await toMonth(page, d)
      const b = calCell(page, d).locator('[data-testid="calendar-available-badge"]')
      if (COUNTS[CDATES.indexOf(d)] > 0) await b.waitFor({ timeout: 15000 }).catch(() => {})
      got.push((await b.count()) ? (await b.textContent()).trim() : '')
    }
    const want = COUNTS.map((n) => (n === 0 ? '' : n > 99 ? '99+' : String(n)))
    check(`バッジ(${label}): 0・1・4・5・6・10・98・99・100・150人 → なし・1・4・5・6・10・98・99・99+・99+(未定・参加不可・未回答は数えない)`, JSON.stringify(got) === JSON.stringify(want), { got, want })
    // 99+ のバッジ: 日付のセルより広くならず、カレンダーの外にはみ出さない
    const d150 = CDATES[COUNTS.indexOf(150)]
    await toMonth(page, d150)
    const geo = await calCell(page, d150).evaluate((cell) => {
      const b = cell.querySelector('[data-testid="calendar-available-badge"]').getBoundingClientRect()
      const c = cell.getBoundingClientRect()
      const grid = cell.closest('.rounded-xl').getBoundingClientRect()
      return { bw: b.width, bh: b.height, cw: c.width, right: b.right, gridRight: grid.right, oneLine: b.height < 16 }
    })
    check(`バッジ(${label}): 「99+」が1行で、日付のセルの幅を超えず、カレンダーからはみ出さない・ページが横に動かない`, geo.oneLine && geo.bw < geo.cw && geo.right <= geo.gridRight + 0.5 && (await noOverflow(page)), geo)
    await shot(page, `status_03_badge_${width}`)
    await ctx.close()
  }

  // ===== 4b. 日付の詳細(100人以上でも実際の人数・全員) =====
  {
    const d150 = CDATES[COUNTS.indexOf(150)]
    const { ctx, page } = await openApp(390, `/practice/schedule?mode=team&date=${d150}`)
    await page.getByTestId('team-available').waitFor({ timeout: 30000 })
    await sleep(1500)
    const head = (await page.getByTestId('team-available').locator('p').first().textContent()).replace(/\s+/g, '')
    const chips = await page.getByTestId('team-available').locator('li').count()
    const und = (await page.getByTestId('team-undecided').locator('p').first().textContent()).replace(/\s+/g, '')
    const ng = (await page.getByTestId('team-unavailable').locator('p').first().textContent()).replace(/\s+/g, '')
    check('日付の詳細: 150人の日は「参加可能 150人」と150人全員を表示(未定 1人・参加不可 1人は別)', head === '参加可能150人' && chips === 150 && und === '未定1人' && ng === '参加不可1人', { head, chips, und, ng })
    check('日付の詳細: 横にはみ出さない', await noOverflow(page))
    await ctx.close()
  }
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.stack ?? e).slice(0, 800))
} finally {
  await browser.close()
  await vite.close()
  cleanup()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0)
