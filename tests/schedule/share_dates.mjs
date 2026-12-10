// スケジュール共有の日付の選択(v23.4.1)を、実際のSCHEDULE画面(live.html)とローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh + 041〜045・047 を適用
//   実行: node tests/schedule/share_dates.mjs [スクリーンショットのフォルダ]
//   確認: チーム全体の日付の詳細の「この日のスケジュール確認を共有する」(その日を選んだ状態で開く・予定の有無で回答の種類を自動で決める)、
//         カレンダーのタップ・なぞる操作(長押し後の縦、横はすぐ。止めずに縦に動かしたらスクロール)・月をまたぐ選択・一括解除、
//         共有シートの「予定を作成」→ キャンセルで選択を残して戻る / 作成 → 共有シートへ直接戻り、作成した予定を選んで出欠に切り替わる(リンクは発行しない)、
//         1日に複数の予定の個別選択、ページ全体が横に動かないこと(幅 320・390px)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { PRIVACY_VERSION, TERMS_VERSION } from '../../src/lib/legal.js'

const CONSENT_KEY = `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PGPORT = process.env.PGPORT || '55432'
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const U1 = '00000000-0000-0000-0000-0000000000a1'
const SHOTS = process.argv[2]
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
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
const jst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const D = jst()
const E1 = addDays(D, 2) // 予定が2件ある日
const N5 = addDays(D, 5) // 予定のない日(この日に予定を作成する)

// --- テスト用データ ---
await rest('/team_feature_grants', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, feature_key: 'schedule', grant_type: 'developer', reason: '共有テスト' }]) })
sql(`delete from schedule_shares where team_id = '${TEAM}'`)
sql(`delete from practice_sessions where team_id = '${TEAM}' and session_date between '${D}' and '${addDays(D, 70)}'`)
sql(`delete from games where team_id = '${TEAM}' and game_date between '${D}' and '${addDays(D, 70)}' and status = 'scheduled'`)
const S1 = sql(`with x as (insert into practice_sessions(team_id, session_date, start_time, end_time, location) values ('${TEAM}', '${E1}', '09:00', '11:00', '第一体育館') returning id) select id from x`)
const S2 = sql(`with x as (insert into practice_sessions(team_id, session_date, start_time, end_time, location) values ('${TEAM}', '${E1}', '18:00', '20:00', '第二体育館') returning id) select id from x`)
const shareCount = () => Number(sql(`select count(*) from schedule_shares where team_id = '${TEAM}'`))

const envDir = mkdtempSync(path.join(tmpdir(), 'share-dates-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:5316\nVITE_SUPABASE_ANON_KEY=${ANON}\n`)
const vite = await createServer({
  envDir,
  logLevel: 'error',
  server: { port: 5316, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })

async function openApp(width, query) {
  const ctx = await browser.newContext({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await ctx.addInitScript((key) => localStorage.setItem(key, 'test'), CONSENT_KEY)
  await ctx.addInitScript(({ token, user }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
    localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1 })
  const page = await ctx.newPage()
  await page.goto(`http://localhost:5316/tests/schedule/live.html?team=${TEAM}&${query}`)
  return { ctx, page }
}
const noHorizontalOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && window.scrollX === 0)
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null)

// CDP のタッチ操作(Playwright の tap 以外の、なぞる・長押しの操作)
async function touchPath(page, cdp, points, { holdMs = 0, stepMs = 16 } = {}) {
  const [x0, y0] = points[0]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] })
  if (holdMs) await sleep(holdMs)
  for (const [x, y] of points.slice(1)) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
    await sleep(stepMs)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(150)
}
const center = async (loc) => {
  const b = await loc.boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
const line = (a, b, n = 8) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])

try {
  // ===== 1. チーム全体の日付の詳細から(予定のない日) =====
  const { ctx, page } = await openApp(390, `date=${N5}&mode=team`)
  const cdp = await ctx.newCDPSession(page)
  await page.getByTestId('share-this-day').waitFor({ timeout: 20000 })
  check('日付の詳細: 「この日に練習を作成」の下に「この日のスケジュール確認を共有する」(共有アイコン付き)', await page.evaluate(() => {
    const share = document.querySelector('[data-testid="share-this-day"]')
    const create = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('この日に練習を作成'))
    return !!share && !!create && (create.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 && !!share.querySelector('svg') && share.className === create.className
  }))
  await page.getByTestId('share-this-day').tap()
  const sheet = page.getByRole('dialog').filter({ hasText: 'スケジュールを共有' })
  await sheet.getByTestId('share-calendar').waitFor()
  await sheet.locator(`[data-testid="share-day"][data-date="${N5}"]`).waitFor({ timeout: 10000 })
  check('その日を選んだ状態で開く・予定のない日は参加可能時間', JSON.stringify(await sheet.getByTestId('share-day').evaluateAll((els) => els.map((e) => `${e.dataset.date}:${e.dataset.type}`))) === JSON.stringify([`${N5}:availability`]))
  const cal = sheet.getByTestId('share-calendar')
  const cell = (d) => cal.locator(`[data-date="${d}"]`)
  const pressed = async (d) => (await cell(d).getAttribute('aria-pressed')) === 'true'
  const toMonthOf = async (d) => {
    for (let i = 0; i < 6 && (await cell(d).count()) === 0; i++) await sheet.getByTestId('share-calendar-next').tap()
  }
  check('予定のある日は点で示す', (await cell(E1).count()) === 0 || (await cell(E1).locator('[data-event-dot]').count()) === 1)

  // ===== 2. カレンダーのなぞる操作(タッチ) =====
  // 同じ週の連続した3日(日曜〜火曜が同じ月にある週)を、長押ししてからなぞる
  const weekStart = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('[data-testid="share-calendar"] [data-date]')].filter((b) => !b.disabled)
    const sunday = cells.find((b) => new Date(`${b.dataset.date}T00:00:00`).getDay() === 0 && cells.some((c) => c.dataset.date > b.dataset.date))
    return sunday?.dataset.date ?? null
  })
  let rangeOk = false
  let horizOk = false
  if (weekStart) {
    const R0 = weekStart
    const R2 = addDays(weekStart, 2)
    await touchPath(page, cdp, line(await center(cell(R0)), await center(cell(R2))), { holdMs: 250 })
    rangeOk = (await pressed(R0)) && (await pressed(addDays(R0, 1))) && (await pressed(R2))
    // 同じ範囲を、選択済みの日から始めてなぞると解除(横方向はすぐになぞる操作)
    await touchPath(page, cdp, line(await center(cell(R0)), await center(cell(R2))))
    horizOk = !(await pressed(R0)) && !(await pressed(addDays(R0, 1))) && !(await pressed(R2))
  }
  check('なぞる操作: 長押ししてからなぞると、連続した範囲を選ぶ', rangeOk, weekStart)
  check('なぞる操作: 選択済みの日から横になぞると、範囲を解除する(長押し不要)', horizOk)
  // 止めずに縦に動かす = スクロール(日付を選ばない)
  const scroller = sheet.locator('.overflow-y-auto').first()
  const scrollBefore = await scroller.evaluate((el) => el.scrollTop)
  const cellsDown = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('[data-testid="share-calendar"] [data-date]')].filter((b) => !b.disabled)
    return [cells[cells.length - 1].dataset.date, cells[Math.max(0, cells.length - 15)].dataset.date]
  })
  const selBefore = await sheet.getByTestId('share-day').count()
  await touchPath(page, cdp, line(await center(cell(cellsDown[0])), await center(cell(cellsDown[1])), 10))
  const selAfter = await sheet.getByTestId('share-day').count()
  const scrollAfter = await scroller.evaluate((el) => el.scrollTop)
  check('止めずに縦に動かすとスクロールになり、日付を選ばない', selAfter === selBefore, { selBefore, selAfter, scrollBefore, scrollAfter })
  check('なぞる操作の間・後もページ全体は横に動かない(390px)', await noHorizontalOverflow(page))
  await shot(page, 'share-calendar-390')

  // ===== 3. 月をまたぐ選択・一括解除 =====
  const NM = addDays(D, 35) // 翌月以降の日
  await toMonthOf(N5)
  if (!(await pressed(N5))) await cell(N5).tap()
  await toMonthOf(NM)
  await cell(NM).tap()
  await sheet.getByTestId('share-calendar-prev').tap()
  await sheet.getByTestId('share-calendar-prev').tap().catch(() => {})
  await toMonthOf(N5)
  check('月を切り替えても選択は残る(月をまたいで選べる)', (await pressed(N5)) && (await sheet.locator(`[data-testid="share-day"][data-date="${NM}"]`).count()) === 1)
  await sheet.getByTestId('share-clear-dates').tap()
  await toMonthOf(N5)
  check('一括解除: すべての月の選択を外す', (await sheet.getByTestId('share-day').count()) === 0)
  await cell(N5).tap()

  // ===== 4. 1日に複数の予定: 個別に選ぶ =====
  await toMonthOf(E1)
  await cell(E1).tap()
  const e1Day = sheet.locator(`[data-testid="share-day"][data-date="${E1}"]`)
  await e1Day.waitFor()
  check('予定が2件ある日: 出欠・2件とも含める(既定)', (await e1Day.getAttribute('data-type')) === 'attendance' && (await e1Day.getByRole('checkbox', { checked: true }).count()) === 2)
  await e1Day.getByRole('checkbox').nth(1).tap()
  check('予定ごとに外せる(外した予定はメッセージに入らない)', (await e1Day.getByRole('checkbox', { checked: true }).count()) === 1 && !(await sheet.getByTestId('share-message').textContent()).includes('第二体育館'))

  // ===== 5. 共有シートの「予定を作成」: キャンセル → 選択を残して戻る =====
  const createBtn = sheet.locator(`[data-testid="share-day"][data-date="${N5}"] [data-testid="share-create-event"]`)
  await createBtn.tap()
  const createSheet = page.getByRole('dialog').filter({ hasText: 'NEW EVENT' })
  await createSheet.waitFor({ timeout: 10000 })
  check('「予定を作成」: 練習・大会を選べる作成の画面を、その日付を選んだ状態で開く(既定は練習)',
    (await createSheet.getByTestId('create-kind-practice').getAttribute('aria-checked')) === 'true' && (await createSheet.getByTestId('create-kind-tournament').count()) === 1 &&
    (await createSheet.locator(`[data-testid="create-event-calendar"] [data-date="${N5}"]`).getAttribute('aria-pressed')) === 'true')
  await page.keyboard.press('Escape')
  await createSheet.waitFor({ state: 'hidden' })
  await sheet.getByTestId('share-calendar').waitFor({ timeout: 10000 })
  check('作成をキャンセル: 選択(日付・予定の選択)を残したまま共有シートへ戻る', (await sheet.getByTestId('share-day').count()) === 2 && (await sheet.locator(`[data-testid="share-day"][data-date="${E1}"]`).getByRole('checkbox', { checked: true }).count()) === 1)

  // ===== 6. 作成 → 共有シートへ直接戻る(作成した予定を選び、その日は出欠に切り替わる・リンクは発行しない) =====
  const sharesBefore = shareCount()
  await sheet.locator(`[data-testid="share-day"][data-date="${N5}"] [data-testid="share-create-event"]`).tap()
  await createSheet.waitFor()
  await createSheet.locator('#create-event-location').fill('新しい体育館')
  await createSheet.getByRole('button', { name: '練習を作成' }).tap()
  await createSheet.waitFor({ state: 'hidden', timeout: 15000 })
  await sheet.locator(`[data-testid="share-day"][data-date="${N5}"][data-type="attendance"]`).waitFor({ timeout: 15000 })
  const newId = sql(`select id from practice_sessions where team_id = '${TEAM}' and session_date = '${N5}' and location = '新しい体育館'`)
  check('作成に成功すると、予定の詳細ではなく共有シートへ直接戻る', !!newId && (await page.getByRole('dialog').filter({ hasText: 'この予定の出欠を共有' }).count()) === 0)
  check('予定の作成では共有リンクを発行しない・練習は1件だけ作られる(二重に作らない)', shareCount() === sharesBefore && sql(`select count(*) from practice_sessions where team_id = '${TEAM}' and location = '新しい体育館'`) === '1')
  const types = await sheet.getByTestId('share-day').evaluateAll((els) => els.map((e) => `${e.dataset.date}:${e.dataset.type}`))
  check('戻った共有シート: 選択を残し、作成した日は出欠に切り替わる', JSON.stringify(types) === JSON.stringify([`${E1}:attendance`, `${N5}:attendance`].sort()), types)
  check('作成した練習を共有の対象として選ぶ', (await sheet.locator(`[data-testid="share-day"][data-date="${N5}"]`).getByRole('checkbox', { checked: true }).count()) === 1)
  check('ほかの予定の選択は変えない(外した予定は外したまま)', (await sheet.locator(`[data-testid="share-day"][data-date="${E1}"]`).getByRole('checkbox', { checked: true }).count()) === 1)
  check('そのまま「リンクを作成し共有する」を押せる', !(await sheet.getByTestId('share-create').isDisabled()))
  await shot(page, 'share-after-create')

  // ===== 7. 発行: 混在しない(すべて出欠)リンク。選んだ予定だけ =====
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { window.__shared = d } }))
  await sheet.getByTestId('share-create').tap()
  await page.waitForFunction(() => !!window.__shared, null, { timeout: 15000 })
  const row = sql(`select array_to_string(kinds, ',') || ' ' || array_to_string(selected_dates, ',') || ' ' || coalesce(array_to_string(availability_dates, ','), '-') || ' ' || (select string_agg(x::text, ',' order by x::text) from unnest(event_ids) x) from schedule_shares where team_id = '${TEAM}' order by created_at desc limit 1`)
  check('発行: 予定のある日だけ = 出欠だけ・選んだ予定だけ(外した予定を含めない)', row === `attendance ${[E1, N5].sort().join(',')} - ${[S1, newId].sort().join(',')}`, row)
  check('発行したメッセージ: 選んだ予定の日時・場所を含み、外した予定を含まない', (await page.evaluate(() => window.__shared.text)).includes('新しい体育館') && !(await page.evaluate(() => window.__shared.text)).includes('第二体育館'))
  // 発行済みのリンクの一覧: 047 のリンクは選んだ日付で表示する(047 の適用前のリンクは開始日〜終了日)
  {
    const sd = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`
    const nextDay = (d) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10) }
    const days = [E1, N5].sort()
    const expected = nextDay(days[0]) === days[1] ? `${sd(days[0])}〜${sd(days[1])}` : `${sd(days[0])}・${sd(days[1])}`
    let legacyEnd = days[0]
    for (let i = 0; i < 9; i++) legacyEnd = nextDay(legacyEnd)
    sql(`insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, title, expires_at) values ('${TEAM}', encode(sha256('legacy-e2e'::bytea), 'hex'), array['availability'], '${days[0]}', '${legacyEnd}', '旧リンク', ('${legacyEnd}'::date + 8)::timestamp at time zone 'Asia/Tokyo')`)
    await sheet.getByRole('button', { name: /発行済みのリンク/ }).tap()
    await sheet.getByTestId('issued-link-dates').first().waitFor({ timeout: 10000 })
    const texts = await sheet.getByTestId('issued-link-dates').allTextContents()
    check('発行済みのリンクの一覧: 047 のリンクは実際に選んだ日付で表示する', texts.includes(expected), { texts, expected })
    check('発行済みのリンクの一覧: 047 の適用前のリンクは従来どおり 開始日〜終了日', texts.includes(`${sd(days[0])}〜${sd(legacyEnd)}`), texts)
    await shot(page, 'share-issued-links')
    sql(`delete from schedule_shares where title = '旧リンク'`)
  }
  void S2
  await ctx.close()

  // ===== 8. 幅 320px: ページ全体が横に動かない =====
  const narrow = await openApp(320, `date=${N5}&mode=team`)
  await narrow.page.getByTestId('share-this-day').waitFor({ timeout: 20000 })
  await narrow.page.getByTestId('share-this-day').tap()
  await narrow.page.getByTestId('share-calendar').waitFor()
  await sleep(300)
  check('幅 320px: 共有シート(カレンダー)を開いてもページ全体は横に動かない', await noHorizontalOverflow(narrow.page))
  check('幅 320px: カレンダーがシートの幅に収まる', await narrow.page.evaluate(() => {
    const c = document.querySelector('[data-testid="share-calendar"]').getBoundingClientRect()
    return c.left >= 0 && c.right <= window.innerWidth
  }))
  await shot(narrow.page, 'share-calendar-320')
  // 過去の日の詳細では、共有のボタンを押せない(今日より前は選べない)
  await narrow.ctx.close()
  const past = await openApp(390, `date=${addDays(D, -1)}&mode=team`)
  await past.page.getByTestId('share-this-day').waitFor({ timeout: 20000 })
  check('過去の日の詳細: 「この日のスケジュール確認を共有する」は押せない', await past.page.getByTestId('share-this-day').isDisabled())
  await past.ctx.close()
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 600))
} finally {
  await browser.close()
  await vite.close()
}
for (const r of results) console.log(r)
const fails = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL ${results.length} / FAIL ${fails}`)
process.exit(fails ? 1 : 0)
