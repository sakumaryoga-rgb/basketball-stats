// v23.4.1 の Preview 追加修正の確認(実際のアプリ(index.html)とローカルのDB・PostgREST。本番には接続しない)
//   前提: scratchpad の stack_048.sh と同じ状態(041〜045・047・048 を適用)
//   実行: node tests/schedule/v2341_app.mjs [スクリーンショットの保存先]
//   1. PRACTICE のカレンダー: 参加可能人数のバッジだけを表示する(参加不可(NG)・未定・未回答の人数は出さない)
//   2. PRACTICE のカレンダーの共有ボタン: WEEK STREAK の左・共有画面へ直接移る(日付は未選択・TYPE はブロック形式)・利用権限のないチームには出さない
//   3. チーム全体の日付の詳細: 参加可能・未定・参加不可・未回答(未定は参加可能の人数に含めない)
//   4. CONTENT の「予定を作成」: 大会(大会名は必須・日付の変更・過去の日は選べない・場所・時刻)→ 共有画面へ戻り、作成した大会を選ぶ →
//      発行(大会の出欠)/ GAMES・PRACTICE のカレンダーに表示 / 共有リンクで大会の出欠に回答できる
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
const PORT = 5320
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const U1 = '00000000-0000-0000-0000-0000000000a1'
const P1 = 'aaaaaaaa-0000-0000-0000-0000000000a1' // A選手
const P2 = 'aaaaaaaa-0000-0000-0000-0000000000a2' // A選手2
const CONSENT_KEY = `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`
const SHOTS = process.argv[2]
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const p = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })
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

if (sql(`select to_regprocedure('public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text)') is not null`) !== 't') throw new Error('Migration 048 をローカルのDB(stack)に適用してから実行してください')

// --- テスト用データ(予定のない日) ---
const D = jst()
const X1 = addDays(D, 3) // A選手 = 終日OK、A選手2 = 未定 → 参加可能 1人のバッジ
const X2 = addDays(D, 4) // A選手 = 終日NG だけ → バッジなし
const X3 = addDays(D, 5) // A選手2 = 未定 だけ → バッジなし
const X4 = addDays(D, 9) // 共有する日(予定なし)。この日から大会を作成する
const X5 = addDays(D, 10) // 大会の日(作成の画面で日付を変える)
const grant = () => sql(`insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('${TEAM}', 'schedule', 'developer', 'v2341 app') on conflict do nothing`)
grant()
sql(`delete from player_availability where team_id = '${TEAM}' and date between '${D}' and '${addDays(D, 12)}'`)
sql(`delete from practice_sessions where team_id = '${TEAM}' and session_date between '${D}' and '${addDays(D, 12)}'`)
sql(`delete from tournaments where team_id = '${TEAM}' and name = 'v2341カップ'`)
sql(`insert into player_availability(team_id, player_id, date, hour_mask, undecided) values
  ('${TEAM}', '${P1}', '${X1}', 16777215, false), ('${TEAM}', '${P2}', '${X1}', null, true),
  ('${TEAM}', '${P1}', '${X2}', 0, false), ('${TEAM}', '${P2}', '${X3}', null, true)`)

const envDir = mkdtempSync(path.join(tmpdir(), 'v2341-app-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${ANON}\n`)
const vite = await createServer({ envDir, logLevel: 'error', server: { port: PORT, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } } })
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }) : null)
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && window.scrollX === 0)

async function openApp(width, url) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await ctx.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
  await ctx.addInitScript(({ token, user, team }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem('activeTeamId', team)
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
    localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1, team: TEAM })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check('画面のエラーがない', false, e.message))
  await page.goto(`http://localhost:${PORT}${url}`)
  return { ctx, page }
}
async function toMonth(page, date) {
  const n = monthDiff(D, date)
  for (let i = 0; i < n; i++) await page.getByRole('button', { name: '次の月' }).tap()
}
const calCell = (page, date) => page.locator(`button[aria-label^="${date} "]`)

try {
  // ===== 1. PRACTICE のカレンダーのバッジ =====
  {
    const { ctx, page } = await openApp(390, '/practice')
    await page.getByTestId('calendar-legend').waitFor({ timeout: 30000 })
    await page.getByTestId('practice-share').waitFor({ timeout: 15000 })
    await toMonth(page, X1)
    await calCell(page, X1).locator('[data-testid="calendar-available-badge"]').waitFor({ timeout: 15000 }).catch(() => {})
    const badge = async (d) => {
      await toMonth(page, D) // 同じ月に戻すため、いったん開き直さずに月だけ確かめる
      return calCell(page, d).locator('[data-testid="calendar-available-badge"]').allTextContents()
    }
    check('カレンダー: 参加可能な人がいる日は、参加可能人数のバッジを表示する(未定の人は数えない)', JSON.stringify(await badge(X1)) === JSON.stringify(['1']), await badge(X1))
    check('カレンダー: 参加不可(NG)だけの日はバッジを表示しない(NG の人数バッジを廃止)', (await badge(X2)).length === 0)
    check('カレンダー: 未定だけの日もバッジを表示しない', (await badge(X3)).length === 0)
    check('カレンダー: 参加不可の回答データは残っている(削除しない)', sql(`select hour_mask from player_availability where player_id = '${P1}' and date = '${X2}'`) === '0')

    // ===== 2. 共有ボタン =====
    const share = page.getByTestId('practice-share')
    const geo = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="practice-share"]').getBoundingClientRect()
      const streak = [...document.querySelectorAll('span')].find((e) => e.textContent === 'WEEK STREAK').parentElement.getBoundingClientRect()
      return { left: b.right <= streak.left, sameRow: Math.abs(b.top - streak.top) < 4, size: b.width >= 43.5 && b.height >= 43.5, w: b.width, h: b.height }
    })
    check('共有ボタン: WEEK STREAK の左に並べ、押しやすい大きさ(44px 以上)', geo.left && geo.sameRow && geo.size, geo)
    check('共有ボタン: 横にはみ出さない(390px)', await noOverflow(page))
    await shot(page, 'app_01_practice_390')
    await share.tap()
    const sh = page.getByRole('dialog').filter({ hasText: 'スケジュールを共有' })
    await sh.getByTestId('share-calendar').waitFor({ timeout: 20000 })
    check('共有ボタン: スケジュール共有の画面へ直接移る(日付は未選択・TYPE はブロック形式)', new URL(page.url()).pathname === '/practice/schedule' && (await sh.getByTestId('share-day').count()) === 0 &&
      (await sh.getByTestId('share-type-block').getAttribute('aria-checked')) === 'true' && !new URL(page.url()).searchParams.has('share'))
    await ctx.close()
  }
  {
    const { ctx, page } = await openApp(320, '/practice')
    await page.getByTestId('practice-share').waitFor({ timeout: 30000 })
    check('共有ボタン: 横にはみ出さない(320px)・WEEK STREAK の表示は変わらない', (await noOverflow(page)) && (await page.getByText('WEEK STREAK').isVisible()))
    await shot(page, 'app_02_practice_320')
    await ctx.close()
  }

  // ===== 3. チーム全体の日付の詳細: 参加可能・未定・参加不可・未回答 =====
  {
    const { ctx, page } = await openApp(390, `/practice/schedule?mode=team&date=${X1}`)
    await page.getByTestId('team-undecided').waitFor({ timeout: 30000 })
    await sleep(800)
    const order = await page.evaluate(() => ['team-available', 'team-undecided', 'team-unavailable', 'team-unset'].map((id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().top ?? -1))
    check('日付の詳細: 「参加可能」と「参加不可」の間に「未定」(参加可能 → 未定 → 参加不可 → 未回答)', order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), order)
    const text = async (id) => (await page.getByTestId(id).textContent()).replace(/\s+/g, '')
    check('日付の詳細: 未定の選手の名前と人数を表示し、未定は参加可能の人数に含めない', (await text('team-available')).startsWith('参加可能1人') && (await text('team-available')).includes('A選手') && !(await text('team-available')).includes('A選手2') &&
      (await text('team-undecided')).startsWith('未定1人') && (await text('team-undecided')).includes('A選手2') && (await text('team-unavailable')).startsWith('参加不可0人'), { a: await text('team-available'), u: await text('team-undecided') })
    check('日付の詳細: 上の参加可能人数も未定を含めない', (await page.locator('section').filter({ has: page.getByTestId('team-selected-date') }).textContent()).replace(/\s+/g, '').includes('参加可能1/'))
    await shot(page, 'app_03_team_undecided')
    await page.goto(`http://localhost:${PORT}/practice/schedule?mode=team&date=${X2}`)
    await page.getByTestId('team-unavailable').waitFor({ timeout: 20000 })
    await sleep(800)
    check('日付の詳細: 参加不可の選手は引き続き日付の詳細で確認できる', (await text('team-unavailable')).includes('参加不可1人') && (await text('team-unavailable')).includes('A選手'))
    await ctx.close()
  }

  // ===== 4. CONTENT の「予定を作成」: 大会 =====
  {
    const { ctx, page } = await openApp(390, `/practice/schedule?mode=team&date=${X4}`)
    await page.getByTestId('share-this-day').waitFor({ timeout: 30000 })
    await page.getByTestId('share-this-day').tap()
    const sh = page.getByRole('dialog').filter({ hasText: 'スケジュールを共有' })
    await sh.locator(`[data-testid="share-day"][data-date="${X4}"][data-type="availability"]`).waitFor({ timeout: 15000 })
    await sh.getByTestId('share-type-calendar').tap() // 作成の前に選んだ表示形式は、戻った後も残る
    await sh.locator(`[data-testid="share-day"][data-date="${X4}"] [data-testid="share-create-event"]`).tap()
    const cs = page.getByRole('dialog').filter({ hasText: 'NEW EVENT' })
    await cs.waitFor({ timeout: 10000 })
    await cs.getByTestId('create-kind-tournament').tap()
    check('作成の画面: 大会を選ぶと大会名・会場・時刻・QUARTERS を入力できる', (await cs.locator('#create-tournament-name').count()) === 1 && (await cs.locator('#create-event-location').count()) === 1 && (await cs.getByText('QUARTERS').count()) === 1)
    const pastCell = cs.locator(`[data-testid="create-event-calendar"] [data-date="${addDays(D, -1)}"]`)
    if ((await pastCell.count()) > 0) check('作成の画面: 過去の日は薄く表示し、選べない', await pastCell.isDisabled())
    await cs.getByRole('button', { name: '大会を作成' }).tap()
    await cs.getByText('大会名を入力してください').waitFor({ timeout: 5000 }).catch(() => {})
    check('作成の画面: 大会名がないと作成しない(入力を残してこの画面のまま)', (await cs.getByText('大会名を入力してください').count()) === 1 && sql(`select count(*) from tournaments where team_id = '${TEAM}' and game_date = '${X5}'`) === '0')
    await cs.locator('#create-tournament-name').fill('v2341カップ')
    if (monthDiff(X4, X5) > 0) await cs.getByTestId('create-event-calendar-next').tap()
    await cs.locator(`[data-testid="create-event-calendar"] [data-date="${X5}"]`).tap()
    await cs.locator('#create-event-location').fill('市民アリーナ')
    await cs.locator('#create-event-start').fill('10:00').catch(() => {})
    await cs.locator('#create-event-end').fill('17:00').catch(() => {})
    await shot(page, 'app_04_create_tournament')
    // 二重の作成を防ぐ: 続けて2回押しても1件だけ
    await cs.getByRole('button', { name: '大会を作成' }).evaluate((b) => { b.click(); b.click() })
    await cs.waitFor({ state: 'hidden', timeout: 15000 })
    await sh.locator(`[data-testid="share-day"][data-date="${X5}"][data-type="attendance"]`).waitFor({ timeout: 15000 })
    const tid = sql(`select id from tournaments where team_id = '${TEAM}' and name = 'v2341カップ'`)
    check('作成: 大会を1件だけ作る(二重に作らない)・日付・会場・時刻を保存する', sql(`select count(*) from tournaments where team_id = '${TEAM}' and name = 'v2341カップ'`) === '1' &&
      sql(`select game_date || ' ' || location || ' ' || coalesce(to_char(start_time, 'HH24:MI'), '-') || '-' || coalesce(to_char(end_time, 'HH24:MI'), '-') || ' ' || period_system from tournaments where id = '${tid}'`) === `${X5} 市民アリーナ 10:00-17:00 2q`,
      sql(`select game_date || ' ' || location || ' ' || coalesce(start_time::text, '-') from tournaments where id = '${tid}'`))
    const types = await sh.getByTestId('share-day').evaluateAll((els) => els.map((e) => `${e.dataset.date}:${e.dataset.type}`))
    check('作成後: 共有画面へ直接戻り、元の日(参加可能時間)を残したまま、作成した大会の日を出欠として加える', JSON.stringify(types) === JSON.stringify([`${X4}:availability`, `${X5}:attendance`]), types)
    check('作成後: 作成した大会を共有の対象として選ぶ・TYPE の選択は残る', (await sh.locator(`[data-testid="share-day"][data-date="${X5}"]`).getByRole('checkbox', { checked: true }).count()) === 1 && (await sh.getByTestId('share-type-calendar').getAttribute('aria-checked')) === 'true')
    await shot(page, 'app_05_after_create')
    await page.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { window.__shared = d } }))
    await sh.getByTestId('share-create').tap()
    await page.waitForFunction(() => !!window.__shared, null, { timeout: 15000 })
    const row = sql(`select array_to_string(selected_dates, ',') || ' ' || array_to_string(availability_dates, ',') || ' ' || coalesce(array_to_string(tournament_ids, ','), '-') || ' ' || display_type from schedule_shares where team_id = '${TEAM}' order by created_at desc limit 1`)
    check('発行: 元の日(参加可能時間)と大会(出欠)・表示形式を保存する', row === `${X4},${X5} ${X4} ${tid} calendar`, row)
    const token = (await page.evaluate(() => window.__shared.text)).match(/\/s#([A-Za-z0-9_-]{43})/)?.[1]
    await ctx.close()

    // GAMES・PRACTICE への表示
    const app = await openApp(390, '/games')
    await app.page.getByText('v2341カップ').first().waitFor({ timeout: 20000 }).catch(() => {})
    check('GAMES: 作成した大会を表示する', (await app.page.getByText('v2341カップ').count()) >= 1)
    await app.page.goto(`http://localhost:${PORT}/practice`)
    await app.page.getByTestId('calendar-legend').waitFor({ timeout: 20000 })
    await toMonth(app.page, X5)
    await sleep(500)
    check('PRACTICE のカレンダー: 大会の日に大会の印を表示する', (await calCell(app.page, X5).getAttribute('data-official')) === 'true')
    await app.page.goto(`http://localhost:${PORT}/practice/schedule?mode=team&date=${X5}`)
    await app.page.getByText('v2341カップ').first().waitFor({ timeout: 20000 }).catch(() => {})
    check('チーム全体のスケジュール: 作成した大会を予定として表示する', (await app.page.getByText('v2341カップ').count()) >= 1)
    await app.ctx.close()

    // 共有リンク: 大会の出欠に回答できる
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await ctx2.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
    const sp = await ctx2.newPage()
    await sp.goto(`http://localhost:${PORT}/s#${token}`)
    const picker = sp.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
    await picker.waitFor({ timeout: 30000 })
    await picker.getByText('A選手', { exact: true }).tap()
    await sp.locator(`#shared-event-${tid}`).waitFor({ timeout: 15000 })
    await sp.locator(`#shared-event-${tid}`).getByRole('button', { name: 'A選手: 参加' }).tap()
    await sp.getByRole('button', { name: /スケジュールを提出する/ }).tap()
    await sp.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' }).waitFor({ timeout: 15000 }).catch(() => {})
    check('共有リンク: 作成した大会の出欠に回答・保存できる', sql(`select response from event_attendance where event_id = '${tid}' and player_id = '${P1}'`) === 'yes')
    await ctx2.close()
  }

  // ===== 5. 利用権限のないチーム: 共有ボタンを出さない =====
  {
    sql(`delete from team_feature_grants where team_id = '${TEAM}' and feature_key = 'schedule'`)
    const { ctx, page } = await openApp(390, '/practice')
    await page.getByTestId('calendar-legend').waitFor({ timeout: 30000 })
    await sleep(1500)
    check('利用権限のないチーム: カレンダーに共有ボタンを出さない', (await page.getByTestId('practice-share').count()) === 0)
    await page.goto(`http://localhost:${PORT}/practice/schedule?mode=team&share=1`)
    await sleep(2500)
    check('利用権限のないチーム: URL を直接開いても共有画面を開かない', (await page.getByRole('dialog').filter({ hasText: 'スケジュールを共有' }).count()) === 0)
    await ctx.close()
    grant()
  }
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.stack ?? e).slice(0, 800))
} finally {
  grant()
  await browser.close()
  await vite.close()
  sql(`delete from event_attendance where team_id = '${TEAM}' and tournament_id in (select id from tournaments where name = 'v2341カップ')`)
  sql(`delete from schedule_shares where team_id = '${TEAM}' and created_at > now() - interval '30 minutes'`)
  sql(`delete from tournaments where team_id = '${TEAM}' and name = 'v2341カップ'`)
  sql(`delete from player_availability where team_id = '${TEAM}' and date between '${D}' and '${addDays(D, 12)}'`)
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0)
