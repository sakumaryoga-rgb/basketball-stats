// PRACTICE(練習(親)の下のスクリメージ・シューティング)を、実際のアプリ(index.html)とローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh(036〜040を適用)
//   実行: node tests/schedule/practice.mjs
//   確認: 日付・場所だけで練習を作成できる、練習の画面から日付を入力せずにスクリメージ・シューティングを作成できる、
//         練習カードにその日の結果を表示する、出欠は回答があるときだけ表示する、出欠がなくても記録できる、練習の編集・削除、カレンダーの凡例、
//         公式戦(作成時の時刻・試合詳細の出欠・SCHEDULEへの反映・削除で出欠も削除)
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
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
const P1 = 'aaaaaaaa-0000-0000-0000-0000000000a1'
const P2 = 'aaaaaaaa-0000-0000-0000-0000000000a2'
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const p = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`
}
const SERVICE = jwt({ role: 'service_role' })
const USER = jwt({ role: 'authenticated', sub: U1, aud: 'authenticated' })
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
const jst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const D = jst()

// テスト用データ: 3日前にスクリメージ2つ(1つは記録あり)とシューティング1つ(記録あり)。同じ日の練習にまとまる(DBのトリガー)
await rest('/team_feature_grants', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, feature_key: 'schedule', grant_type: 'developer', reason: 'PRACTICEテスト' }]) })
const DP = addDays(D, -3)
const made = (await rest('/games', { method: 'POST', body: JSON.stringify([
  { team_id: TEAM, game_type: 'practice', opponent_name: '紅白戦A', game_date: DP, status: 'final', opponent_score: 7, location: '区民体育館' },
  { team_id: TEAM, game_type: 'practice', opponent_name: '紅白戦B', game_date: DP, status: 'scheduled', opponent_score: 0, location: '区民体育館' },
  { team_id: TEAM, game_type: 'shooting', opponent_name: '朝シュート', game_date: DP, status: 'final', opponent_score: 0, location: '区民体育館' },
]) })).data
const [GA, GB, GS] = made
await rest('/stat_events', { method: 'POST', body: JSON.stringify([{ game_id: GA.id, player_id: P1, stat_key: 'fg3_make', quarter: 1 }, { game_id: GA.id, player_id: P2, stat_key: 'fg2_make', quarter: 1 }]) })
await rest('/shooting_entries', { method: 'POST', body: JSON.stringify([{ game_id: GS.id, player_id: P1, zone: 'paint', attempts: 10, makes: 6 }]) })
const SP = GA.practice_session_id

const envDir = mkdtempSync(path.join(tmpdir(), 'practice-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:5315\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n`)
const vite = await createServer({
  envDir,
  logLevel: 'error',
  server: { port: 5315, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
await ctx.addInitScript(({ token, user, team }) => {
  localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
  localStorage.setItem('activeTeamId', team)
  localStorage.setItem('scheduleDataNoticeSeen:v2', '1')
  localStorage.setItem('scheduleDemoOff', '1')
  // 利用規約・プライバシーポリシーの同意済み(オンボーディングの同意画面を出さない)
  for (const k of Object.keys(localStorage)) if (k.startsWith('consent')) localStorage.removeItem(k)
}, { token: USER, user: U1, team: TEAM })
const page = await ctx.newPage()
const card = (date) => page.getByTestId('practice-card').filter({ has: page.locator(`a[href^="/practice/sessions/"]`) }).filter({ hasText: '' })

try {
  await page.goto('http://localhost:5315/practice')
  await page.getByTestId('practice-card').first().waitFor({ timeout: 20000 })
  await sleep(800)
  if (process.env.PRACTICE_SHOTS) await page.screenshot({ path: path.join(process.env.PRACTICE_SHOTS, 'practice-list.png'), fullPage: true })
  // ===== 一覧: 同じ日のスクリメージ・シューティングは1つの練習カードにまとまり、それぞれの結果を表示する =====
  const pc = page.getByTestId('practice-card').filter({ has: page.locator(`a[href="/practice/sessions/${SP}"]`) })
  check('一覧: 同じ日のスクリメージ2つ・シューティング1つは1枚の練習カードにまとまる', (await pc.count()) === 1 && (await pc.getByTestId('scrimmage-row').count()) === 2 && (await pc.getByTestId('shooting-row').count()) === 1)
  check('一覧: スクリメージの得点(5 - 7)とシューティングの成功率(60%)を表示する', (await pc.getByTestId('scrimmage-row').first().textContent()).includes('5-7') && (await pc.getByTestId('shooting-row').textContent()).includes('6/10') && (await pc.getByTestId('shooting-row').textContent()).includes('60'))
  check('一覧: 場所を表示する', (await pc.textContent()).includes('区民体育館'))
  check('一覧: 練習のカードに出欠の欄を出さない', (await pc.getByTestId('attendance-line').count()) === 0)
  check('一覧: 参加予定人数の入力欄はない', (await page.getByLabel(/参加予定人数|参加人数を入力/).count()) === 0)
  // カレンダーの凡例
  const legend = page.getByTestId('calendar-legend')
  const legendText = await legend.textContent()
  check('カレンダー: 凡例は「練習」「大会」「予定」「今日」(スクリメージ・シューティングの区分はない)', ['練習', '大会', '予定', '今日'].every((t) => legendText.includes(t)) && !legendText.includes('スクリメージ') && !legendText.includes('シューティング'), legendText)
  check('カレンダー: 参加人数の括弧書きの補足(予定がない日は〜)はない', !legendText.includes('予定がない'), legendText)
  check('カレンダー: 記録のある練習の日は「練習」として表示する', (await page.locator(`button[aria-label^="${DP} 練習"]`).count()) === 1)

  // ===== 練習の作成: 日付と場所だけ =====
  const DN = addDays(D, 5)
  await page.getByRole('button', { name: '練習を作成' }).tap()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('日付').fill(DN)
  await sheet.getByLabel('場所').fill('総合体育館')
  check('練習の作成: 入力するのは日付・場所・開始/終了時刻だけ(参加予定人数・参加者・メニューの入力はない)', (await sheet.locator('input').count()) === 4)
  await sheet.getByRole('button', { name: '練習を作成' }).tap()
  await page.waitForURL(/\/practice\/sessions\//, { timeout: 10000 })
  const newId = decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
  check('練習の作成: 日付と場所だけで作成でき、練習の画面へ移る(出欠の回答がなくてもよい)', sql(`select session_date || ' ' || location from practice_sessions where id = '${newId}'`) === `${DN} 総合体育館`)
  check('練習の画面: 練習メニューがなくても予定として表示する', (await page.getByTestId('session-place').textContent()) === '総合体育館' && (await page.getByText('予定', { exact: true }).count()) >= 1)

  // ===== 練習の画面からスクリメージを作成(日付・場所は入力しない) =====
  await page.getByRole('button', { name: 'スクリメージ', exact: true }).tap()
  const scr = page.getByRole('dialog')
  await scr.getByText('スクリメージを追加').waitFor()
  check('スクリメージの作成: 日付・場所の入力欄は出さない(練習のものを使う)', (await scr.locator('input[type="date"]').count()) === 0 && (await scr.getByText('DATE & PLACE').count()) === 0)
  await scr.getByRole('button', { name: 'スクリメージを作成' }).tap()
  await page.waitForURL(/\/games\//, { timeout: 10000 })
  const g1 = new URL(page.url()).pathname.split('/').pop()
  check('スクリメージの作成: 練習の中に作られ、開催日は練習の日付(出欠がなくても記録画面を開ける)', sql(`select (practice_session_id = '${newId}') || ' ' || game_date || ' ' || game_type from games where id = '${g1}'`) === `true ${DN} practice`)
  // 記録画面から練習の画面へ戻る
  await page.getByRole('button', { name: /PRACTICE|戻る|練習/ }).first().tap()
  await page.waitForURL(/\/practice\/sessions\//, { timeout: 10000 })
  // 2つ目のスクリメージ
  await page.getByRole('button', { name: 'スクリメージ', exact: true }).tap()
  await page.getByRole('dialog').getByRole('button', { name: 'スクリメージを作成' }).tap()
  await page.waitForURL(/\/games\//, { timeout: 10000 })
  await page.goto(`http://localhost:5315/practice/sessions/${newId}`)
  await page.getByTestId('session-menus').waitFor({ timeout: 10000 })
  check('1つの練習に複数のスクリメージを作成でき、練習の画面に並ぶ', (await page.getByTestId('session-menus').getByTestId('scrimmage-row').count()) === 2)
  // シューティング(選手を選んで作成)
  await page.getByRole('button', { name: 'シューティング', exact: true }).tap()
  const sh = page.getByRole('dialog')
  await sh.getByText('シューティングを追加').waitFor()
  check('シューティングの作成: 日付・場所の入力欄は出さない', (await sh.locator('input[type="date"]').count()) === 0)
  await sh.getByRole('checkbox').first().tap()
  await sh.getByRole('button', { name: /人で作成する/ }).tap()
  await page.waitForURL(/\/shooting\//, { timeout: 10000 })
  const s1 = new URL(page.url()).pathname.split('/').pop()
  check('シューティングの作成: 練習の中に作られる', sql(`select practice_session_id = '${newId}' from games where id = '${s1}'`) === 't')
  await page.goto(`http://localhost:5315/practice/sessions/${newId}`)
  await page.getByTestId('session-menus').waitFor({ timeout: 10000 })
  check('練習の画面: スクリメージ2つ・シューティング1つ', (await page.getByTestId('scrimmage-row').count()) === 2 && (await page.getByTestId('shooting-row').count()) === 1)

  // ===== 練習の編集(日付・場所・時間) =====
  const DE = addDays(D, 6)
  await page.getByRole('button', { name: '練習を編集' }).tap()
  const ed = page.getByRole('dialog')
  await ed.getByLabel('日付').fill(DE)
  await ed.getByLabel('場所').fill('第二体育館')
  await ed.getByLabel('開始時刻(任意)').fill('18:00')
  await ed.getByLabel('終了時刻(任意)').fill('20:00')
  await ed.getByRole('button', { name: '保存する' }).tap()
  await page.getByTestId('session-place').filter({ hasText: '第二体育館' }).waitFor({ timeout: 10000 })
  check('練習の編集: 日付・場所・時間を変えると、スクリメージ・シューティングの開催日も変わる', sql(`select session_date || ' ' || location || ' ' || start_time from practice_sessions where id = '${newId}'`) === `${DE} 第二体育館 18:00:00` && sql(`select bool_and(game_date = '${DE}') from games where practice_session_id = '${newId}'`) === 't')

  // ===== 出欠: 回答があるときだけ、回答した人と回答を表示する =====
  await rest('/event_attendance', { method: 'POST', body: JSON.stringify([
    { team_id: TEAM, event_kind: 'practice', event_id: newId, player_id: P1, response: 'yes', schedule_key: `${DE}|18:00|20:00|第二体育館` },
    { team_id: TEAM, event_kind: 'practice', event_id: newId, player_id: P2, response: 'no', schedule_key: `${DE}|18:00|20:00|第二体育館` },
  ]) })
  await page.reload()
  await page.getByTestId('session-menus').waitFor({ timeout: 10000 })
  await sleep(800)
  const att = (await page.getByTestId('attendance-line').count()) === 0 && !(await page.locator('body').textContent()).includes('欠席 1')
  if (process.env.PRACTICE_SHOTS) await page.screenshot({ path: path.join(process.env.PRACTICE_SHOTS, 'practice-detail.png'), fullPage: true })
  check('出欠: PRACTICEの練習の画面には、予定の出欠の回答者・人数を表示しない(出欠はSCHEDULEで管理する)', att, att)
  check('出欠: 回答のデータ自体は残る', sql(`select count(*) from event_attendance where event_id = '${newId}'`) === '2')
  await page.goto('http://localhost:5315/practice')
  await page.getByTestId('practice-card').first().waitFor({ timeout: 10000 })
  const nc = page.getByTestId('practice-card').filter({ has: page.locator(`a[href="/practice/sessions/${newId}"]`) })
  await sleep(800)
  check('一覧: 回答がある練習のカードにも、出欠の回答者・人数を表示しない', (await nc.count()) === 1 && (await nc.getByTestId('attendance-line').count()) === 0)
  // (練習の日が表示中の月(今月)にあるときだけ確認する)
  if (DE.slice(0, 7) === D.slice(0, 7)) check('カレンダー: 記録のない練習は「予定」として表示する', (await page.locator(`button[aria-label^="${DE} 予定"]`).count()) === 1)

  // ===== 練習の削除(スクリメージ・シューティングとその記録も削除。件数を示して確認する) =====
  await page.goto(`http://localhost:5315/practice/sessions/${newId}`)
  await page.getByRole('button', { name: '練習を削除' }).tap()
  const del = page.getByRole('dialog')
  check('練習の削除: 削除されるスクリメージ・シューティングの件数を示して確認する', (await del.textContent()).includes('スクリメージ2件・シューティング1件'))
  await del.getByRole('button', { name: '削除する' }).tap()
  await page.waitForURL((u) => u.pathname === '/practice', { timeout: 10000 })
  check('練習の削除: 練習とそのスクリメージ・シューティングが削除され、ほかの練習は残る', sql(`select count(*) from practice_sessions where id = '${newId}'`) === '0' && sql(`select count(*) from games where id in ('${g1}', '${s1}')`) === '0' && sql(`select count(*) from games where id = '${GA.id}'`) === '1')
  check('公式戦は練習に含まれない(公式戦のデータは変わらない)', sql(`select count(*) from games where game_type = 'official' and practice_session_id is not null`) === '0')
  // 既存の記録画面(スクリメージ)を開ける
  await page.goto(`http://localhost:5315/games/${GA.id}`)
  await page.getByText('紅白戦A').first().waitFor({ timeout: 10000 })
  check('既存のスクリメージの記録画面を、これまでと同じURLで開ける', true)
  // ===== 公式戦(大会内の試合): 試合ごとの開始・終了の時刻は入力しない(時刻は大会全体で設定する)。SCHEDULEに自動で反映、回答があれば試合詳細に回答者を表示 =====
  const DO = addDays(D, 2)
  const tour = (await rest('/tournaments', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, name: '公式戦テスト大会', game_date: DO, location: '市民体育館' }]) })).data[0]
  await page.goto(`http://localhost:5315/games/t/${tour.id}`)
  await page.getByRole('button', { name: '試合を追加' }).tap()
  await page.locator('#opponent-name').fill('相手チームA')
  check('大会内の試合の追加: 開始・終了の時刻の入力欄を出さない', (await page.getByLabel('開始時刻(任意)').count()) === 0 && (await page.getByLabel('終了時刻(任意)').count()) === 0)
  if (process.env.PRACTICE_SHOTS) await page.screenshot({ path: path.join(process.env.PRACTICE_SHOTS, 'official-create.png') })
  await page.getByRole('button', { name: '試合を作成' }).tap()
  for (let i = 0; i < 50 && sql(`select count(*) from games where tournament_id = '${tour.id}'`) === '0'; i++) await sleep(100)
  const og = sql(`select id || '|' || game_date || '|' || coalesce(start_time::text, '') || '|' || coalesce(end_time::text, '') || '|' || coalesce(practice_session_id::text, 'null') from games where tournament_id = '${tour.id}'`).split('|')
  check('公式戦の作成: 時刻は送らず(未設定)、日付・場所は大会のものを使う。練習には含めない', og[1] === DO && og[2] === '' && og[3] === '' && og[4] === 'null', og)
  // 2試合目(同じ日)
  await page.getByRole('button', { name: '試合を追加' }).tap()
  await page.locator('#opponent-name').fill('相手チームB')
  await page.getByRole('button', { name: '試合を作成' }).tap()
  for (let i = 0; i < 50 && sql(`select count(*) from games where tournament_id = '${tour.id}'`) === '1'; i++) await sleep(100)
  const og2 = sql(`select id from games where tournament_id = '${tour.id}' and opponent_name = '相手チームB'`)
  check('公式戦の作成: 2試合目も時刻なしで作成できる', !!og2 && sql(`select start_time is null from games where id = '${og2}'`) === 't')
  // 回答がない公式戦の詳細には出欠の欄を出さない(記録は出欠と関係なくできる)
  await page.goto(`http://localhost:5315/games/${og[0]}`)
  await page.getByText('vs 相手チームA').first().waitFor({ timeout: 10000 })
  await sleep(600)
  check('公式戦の詳細: 回答がないときは出欠の欄を出さない', (await page.getByTestId('official-attendance').count()) === 0)
  const lineupBefore = sql(`select count(*) from game_lineups where game_id = '${og[0]}'`)
  await rest('/event_attendance', { method: 'POST', body: JSON.stringify([
    { team_id: TEAM, event_kind: 'official', event_id: og[0], player_id: P1, response: 'yes', schedule_key: `${DO}|||市民体育館` },
    { team_id: TEAM, event_kind: 'official', event_id: og[0], player_id: P2, response: 'maybe', schedule_key: `${DO}|||市民体育館` },
  ]) })
  await page.reload()
  await page.getByTestId('official-attendance').waitFor({ timeout: 10000 }).catch(() => {})
  const oatt = (await page.getByTestId('official-attendance').textContent().catch(() => '')) ?? ''
  if (process.env.PRACTICE_SHOTS) await page.screenshot({ path: path.join(process.env.PRACTICE_SHOTS, 'official-detail.png') })
  check('公式戦の詳細: 回答した人を参加・未定ごとに表示する', oatt.includes('参加 1') && oatt.includes('A選手') && oatt.includes('未定 1'), oatt)
  check('公式戦の出欠は、出場・スタッツと独立(出欠の回答で記録は変わらない)', sql(`select count(*) from stat_events where game_id = '${og[0]}'`) === '0' && sql(`select status from games where id = '${og[0]}'`) === 'scheduled' && lineupBefore === sql(`select count(*) from game_lineups where game_id = '${og[0]}'`))
  check('大会内の試合の画面: 試合の時刻の編集を出さない', (await page.getByRole('button', { name: '試合の時刻を編集' }).count()) === 0)
  // 大会に属さない公式戦: 試合の画面から開始・終了時刻を編集できる(既存の予定の時刻の編集を引き継ぐ。解除で未設定 = null)
  // ※ 027 以降、公式戦は必ず大会に属する(DBの制約 games_official_requires_tournament)ため、本番に大会に属さない公式戦はない。
  //    画面の確認のため、ローカルのテスト用DBでだけ制約を一時的に外し、確認後に戻す
  sql(`alter table games drop constraint games_official_requires_tournament`)
  const solo = (await rest('/games', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, game_type: 'official', opponent_name: '単独の相手', game_date: DO, status: 'scheduled', start_time: '09:00', end_time: '10:00' }]) })).data[0]
  await page.goto(`http://localhost:5315/games/${solo.id}`)
  await page.getByText('vs 単独の相手').first().waitFor({ timeout: 10000 })
  check('単独の公式戦の画面: 時刻を表示する', (await page.locator('body').textContent()).includes('9:00〜10:00') || (await page.locator('body').textContent()).includes('09:00〜10:00'))
  await page.getByRole('button', { name: '試合の時刻を編集' }).tap()
  check('単独の公式戦の時刻の編集: 登録済みの時刻を初期表示する', (await page.getByLabel('開始時刻(任意)').inputValue()) === '09:00' && (await page.getByLabel('終了時刻(任意)').inputValue()) === '10:00')
  await page.getByLabel('開始時刻(任意)').fill('13:00')
  await page.getByLabel('終了時刻(任意)').fill('15:00')
  await page.getByRole('button', { name: '保存する' }).tap()
  for (let i = 0; i < 50 && sql(`select start_time from games where id = '${solo.id}'`) !== '13:00:00'; i++) await sleep(100)
  check('単独の公式戦の時刻の編集: 保存する(日付・場所・相手は変えない)', sql(`select start_time || '|' || end_time || '|' || game_date || '|' || opponent_name from games where id = '${solo.id}'`) === `13:00:00|15:00:00|${DO}|単独の相手`)
  await page.getByRole('button', { name: '試合の時刻を編集' }).tap()
  await page.getByRole('button', { name: '終了時刻を解除' }).tap()
  await page.getByRole('button', { name: '保存する' }).tap()
  for (let i = 0; i < 50 && sql(`select end_time is null from games where id = '${solo.id}'`) !== 't'; i++) await sleep(100)
  check('単独の公式戦の時刻の編集: 解除した時刻は未設定(null)', sql(`select coalesce(start_time::text, '') || '|' || coalesce(end_time::text, 'null') from games where id = '${solo.id}'`) === '13:00:00|null')
  await rest(`/games?id=eq.${solo.id}`, { method: 'DELETE' })
  sql(`alter table games add constraint games_official_requires_tournament check (game_type <> 'official' or tournament_id is not null)`)
  // SCHEDULE: 同じ日の公式戦2試合を別々の予定として表示する
  await page.goto(`http://localhost:5315/practice/schedule?date=${DO}`)
  await page.getByText('相手チームA').first().waitFor({ timeout: 15000 }).catch(() => {})
  if (process.env.PRACTICE_SHOTS) await page.screenshot({ path: path.join(process.env.PRACTICE_SHOTS, 'schedule-official.png'), fullPage: true })
  const body = await page.locator('body').textContent()
  check('SCHEDULE: 公式戦の日付・時刻・場所を自動で反映し、同じ日の2試合を別々に表示する', body.includes('相手チームA') && body.includes('相手チームB'), body.slice(0, 300))
  // 公式戦を削除すると、その公式戦の出欠も削除される
  await rest(`/games?id=eq.${og[0]}`, { method: 'DELETE' })
  check('公式戦の削除: その公式戦の出欠も削除される', sql(`select count(*) from event_attendance where event_id = '${og[0]}'`) === '0')

  // ===== migration 040 の適用前のDB(本番適用前のPreviewなど): これまでの記録を開催日ごとにまとめて表示し、練習の作成はできない =====
  const psqlFile = (f) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', PGPORT, '-U', 'postgres', '-d', 'stack', '-q', '-v', 'ON_ERROR_STOP=1', '-f', f], { encoding: 'utf8' })
  psqlFile('supabase/rollbacks/040_practice_sessions_rollback.sql')
  psqlFile('supabase/rollbacks/040_practice_sessions_drop_objects.sql')
  const fb = await ctx.newPage()
  await fb.goto('http://localhost:5315/practice')
  await fb.getByTestId('sessions-unavailable').waitFor({ timeout: 20000 })
  const vc = fb.getByTestId('practice-card').filter({ has: fb.locator(`a[href="/practice/sessions/${encodeURIComponent(`date:${DP}`)}"]`) })
  check('040の適用前: これまでのスクリメージ・シューティングを開催日ごとにまとめて表示する(結果も表示)', (await vc.getByTestId('scrimmage-row').count()) === 2 && (await vc.getByTestId('shooting-row').count()) === 1)
  check('040の適用前: 練習の作成ボタンは押せない(新しいDB構造を本番DBで無理に使わない)', await fb.getByRole('button', { name: '練習を作成' }).isDisabled())
  await vc.locator('a[href^="/practice/sessions/"]').first().tap()
  await fb.getByTestId('session-menus').waitFor({ timeout: 10000 })
  check('040の適用前: 開催日ごとの練習の画面を開けるが、編集・削除のボタンは出さない', (await fb.getByRole('button', { name: '練習を編集' }).count()) === 0 && (await fb.getByRole('button', { name: '練習を削除' }).count()) === 0)
  await fb.close()
  // 040は、テスト専用でないチームにこれまでの出欠があると適用を止める(共通のテストデータ tests/db/seed.sql にはTEAM Bの出欠がある)
  sql(`delete from practice_attendance a where not exists (select 1 from team_attributes ta where ta.team_id = a.team_id and ta.is_test_team)`)
  psqlFile('supabase/migrations/040_practice_sessions.sql')
  check('040を適用し直すと、残っていたスクリメージ・シューティングが練習にまとまる', sql(`select count(*) from games where game_type in ('practice','shooting') and practice_session_id is null`) === '0')
  void card
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 600))
} finally {
  if (process.env.PRACTICE_SHOTS) await page.screenshot({ path: path.join(process.env.PRACTICE_SHOTS, 'practice.png'), fullPage: true }).catch(() => {})
  await browser.close()
  await vite.close()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)
