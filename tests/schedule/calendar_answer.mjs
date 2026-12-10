// v23.4.2: 共有リンクのカレンダー形式の回答方法(終日ボタンで「全日OK・未定・終日NG・解除」を直接選ぶ)
//   前提: scratchpad の stack_048.sh と同じ状態(041〜045・047・048 を適用)。ローカルのDB・PostgREST だけを使う
//   実行: node tests/schedule/calendar_answer.mjs [スクリーンショットの保存先]
//   4つの回答の保存(DBの値)・再表示・相互の切り替え・未定 → 未回答、時間帯の指定(セル・1日分の入力画面)が残ること、
//   チーム全体の参加状況との整合、ブロック形式の操作は変わらないこと、旧PWA(表示形式なし)のリンクも同じ操作、320px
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
const PORT = 5324
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const U1 = '00000000-0000-0000-0000-0000000000a1'
const P1 = 'aaaaaaaa-0000-0000-0000-0000000000a1' // A選手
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



const D = jst()
const base = (() => { const t = new Date(`${addDays(D, 14)}T00:00:00Z`); return addDays(addDays(D, 14), -t.getUTCDay()) })() // 2週後の日曜日
const C1 = addDays(base, 1) // 月
const C2 = addDays(base, 2) // 火
const C3 = addDays(base, 4) // 木
const AV = [C1, C2, C3]
const FULL = (1 << 24) - 1
sql(`insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('${TEAM}', 'schedule', 'developer', 'calendar answer') on conflict do nothing`)
sql(`delete from player_availability where team_id = '${TEAM}' and date between '${base}' and '${addDays(base, 7)}'`)
const val = (date) => sql(`select coalesce((select coalesce(hour_mask::text, 'null') || ':' || undecided from player_availability where player_id = '${P1}' and date = '${date}'), '-')`)
const issue = async (fn, extra) => (await fetch(`${REST}/rpc/${fn}`, { method: 'POST', headers: { authorization: `Bearer ${USER}`, 'content-type': 'application/json' }, body: JSON.stringify({ p_team_id: TEAM, p_dates: AV, p_availability_dates: AV, p_event_ids: null, p_title: '', p_deadline: null, ...extra }) }).then((r) => r.json()))?.[0]?.token
const calToken = await issue('create_schedule_share_typed', { p_display_type: 'calendar' })
const legacyToken = await issue('create_schedule_share_dates', {})
const blockToken = await issue('create_schedule_share_typed', { p_display_type: 'block' })

const envDir = mkdtempSync(path.join(tmpdir(), 'calans-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${ANON}\n`)
const vite = await createServer({ envDir, logLevel: 'error', server: { port: PORT, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } } })
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }) : null)
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && window.scrollX === 0)

async function openShared(token, width = 390, ready = 'week-grid') {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await ctx.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check('画面のエラーがない', false, e.message))
  await page.goto(`http://localhost:${PORT}/s#${token}`)
  const picker = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 30000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await picker.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByTestId(ready).waitFor({ timeout: 15000 })
  await sleep(500)
  return { ctx, page }
}
const chip = (page, date) => page.locator(`[data-allday="${date}"]`)
const sheet = (page) => page.getByRole('dialog').filter({ has: page.getByTestId('allday-choices') })
const checked = async (page) => (await sheet(page).locator('[role="radio"][aria-checked="true"]').getAttribute('data-choice').catch(() => null))
async function choose(page, date, key) {
  await chip(page, date).tap()
  await sheet(page).waitFor({ timeout: 5000 })
  await sheet(page).locator(`[data-choice="${key}"]`).tap()
  await sheet(page).waitFor({ state: 'hidden', timeout: 5000 })
}
const submit = async (page) => {
  await page.getByRole('button', { name: /スケジュールを提出する/ }).tap()
  const done = page.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' })
  await done.waitFor({ timeout: 15000 }).catch(() => {})
  return (await done.count()) === 1
}
const chipText = async (page, date) => (await chip(page, date).textContent()).trim()

try {
  check('前提: カレンダー形式・表示形式なし・ブロック形式のリンクを発行できる', [calToken, legacyToken, blockToken].every((t) => t?.length === 43))

  // ===== 1. 選択の画面: 4つの選択肢と現在の回答 =====
  {
    const { ctx, page } = await openShared(calToken)
    check('カレンダー形式: 未回答の日の終日ボタンは「回答」と表示する', (await chipText(page, C1)) === '回答' && (await chip(page, C1).getAttribute('aria-label')).includes('タップで回答を選ぶ'))
    await chip(page, C1).tap()
    await sheet(page).waitFor({ timeout: 5000 })
    const labels = await sheet(page).locator('[role="radio"]').evaluateAll((els) => els.map((e) => e.dataset.choice))
    check('終日ボタンを押すと、全日OK・未定・終日NG・解除を直接選ぶ画面を開く(タップで切り替えない)', JSON.stringify(labels) === '["allDay","undecided","unavailable","clear"]' && val(C1) === '-' && (await chipText(page, C1)) === '回答')
    check('選択の画面: 現在の回答(未回答 = 解除)を表示する', (await checked(page)) === 'clear' && (await sheet(page).textContent()).includes('現在の回答: 未回答'))
    check('選択の画面: 横にはみ出さない(390px)', await noOverflow(page))
    await shot(page, 'calans_01_選択')
    await sheet(page).locator('[data-choice="allDay"]').tap()
    await sheet(page).waitFor({ state: 'hidden', timeout: 5000 })
    check('全日OK: 選ぶと画面を閉じ、終日ボタンに反映する(提出までは保存しない)', (await chipText(page, C1)) === '終日OK' && val(C1) === '-')
    await chip(page, C1).tap()
    await sheet(page).waitFor({ timeout: 5000 })
    check('選択の画面: 現在の回答(全日OK)にチェック', (await checked(page)) === 'allDay')
    await sheet(page).locator('[data-choice="undecided"]').tap()
    await sheet(page).waitFor({ state: 'hidden', timeout: 5000 })
    await choose(page, C2, 'unavailable')
    check('未定・終日NG: 終日ボタンに現在の回答を表示する', (await chipText(page, C1)) === '未定' && (await chipText(page, C2)) === '終日NG')
    check('提出: 未定 = hour_mask null・undecided true / 終日NG = 0・false', (await submit(page)) && val(C1) === 'null:true' && val(C2) === '0:false', { C1: val(C1), C2: val(C2) })
    await ctx.close()
  }

  // ===== 2. 再表示(別のブラウザ)・相互の切り替え・未定 → 未回答 =====
  {
    const { ctx, page } = await openShared(calToken)
    check('再表示: 別のブラウザで開いても未定・終日NG を表示する', (await chipText(page, C1)) === '未定' && (await chipText(page, C2)) === '終日NG')
    await chip(page, C1).tap()
    await sheet(page).waitFor({ timeout: 5000 })
    check('再表示: 選択の画面に現在の回答(未定)を表示する', (await checked(page)) === 'undecided' && (await sheet(page).textContent()).includes('現在の回答: 未定'))
    await sheet(page).locator('[data-choice="clear"]').tap()
    await sheet(page).waitFor({ state: 'hidden', timeout: 5000 })
    await choose(page, C2, 'allDay')
    await choose(page, C3, 'undecided')
    check('提出: 未定 → 解除 = null・false(未定と区別)/ 終日NG → 全日OK = 全ビット / 未回答 → 未定', (await submit(page)) && val(C1) === 'null:false' && val(C2) === `${FULL}:false` && val(C3) === 'null:true', { C1: val(C1), C2: val(C2), C3: val(C3) })
    await ctx.close()
  }
  {
    const { ctx, page } = await openShared(calToken)
    await choose(page, C2, 'undecided') // 全日OK → 未定(時間帯を残さない)
    await choose(page, C3, 'unavailable') // 未定 → 終日NG
    check('提出: 全日OK → 未定(時間帯を残さない)/ 未定 → 終日NG', (await submit(page)) && val(C2) === 'null:true' && val(C3) === '0:false', { C2: val(C2), C3: val(C3) })
    await ctx.close()
  }

  // ===== 3. 時間帯の指定(セルのタップ・1日分の入力画面)は従来どおり =====
  {
    const { ctx, page } = await openShared(calToken)
    await page.locator(`[data-block="${C1}|9"]`).tap() // 18〜20時
    check('時間帯: セルのタップで時間帯を入力でき、終日ボタンは「時間指定」になる', (await chipText(page, C1)) === '時間指定')
    await chip(page, C1).tap()
    await sheet(page).waitFor({ timeout: 5000 })
    check('選択の画面: 一部の時間帯の日は、どの選択肢も選択中にせず時間帯を表示する', (await checked(page)) === null && (await sheet(page).textContent()).includes('現在の回答: 18:00'))
    await sheet(page).getByTestId('allday-detail').tap()
    const day = page.getByRole('dialog').filter({ hasText: 'AVAILABILITY' }).filter({ hasText: 'TIME' }).filter({ hasNot: page.getByTestId('allday-choices') })
    await day.waitFor({ timeout: 5000 })
    check('「時間帯を指定する」で、従来の1日分の入力画面(時間帯の選択)を開く', (await day.getByRole('button', { name: /確定/ }).count()) === 1)
    await day.getByRole('button', { name: /確定/ }).tap()
    await day.waitFor({ state: 'hidden', timeout: 5000 })
    check('時間帯の提出: 18〜20時 = ビット 18・19・undecided false', (await submit(page)) && val(C1) === `${(1 << 18) | (1 << 19)}:false`, val(C1))
    await ctx.close()
  }

  // ===== 4. チーム全体の参加状況との整合 =====
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await ctx.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
    await ctx.addInitScript(({ token, user, team }) => {
      localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
      localStorage.setItem('activeTeamId', team); localStorage.setItem('scheduleDataNoticeSeen:v3', '1'); localStorage.setItem('scheduleDemoOff', '1')
    }, { token: USER, user: U1, team: TEAM })
    const page = await ctx.newPage()
    const text = async (id) => (await page.getByTestId(id).textContent()).replace(/\s+/g, '')
    await page.goto(`http://localhost:${PORT}/practice/schedule?mode=team&date=${C2}`)
    await page.getByTestId('team-undecided').waitFor({ timeout: 30000 })
    await sleep(800)
    check('チーム全体: カレンダー形式で未定と回答した選手を「未定」に表示し、参加可能の人数に含めない', (await text('team-undecided')).includes('A選手') && !(await text('team-undecided')).includes('A選手2') && (await text('team-available')).startsWith('参加可能0人'))
    await page.goto(`http://localhost:${PORT}/practice/schedule?mode=team&date=${C3}`)
    await page.getByTestId('team-unavailable').waitFor({ timeout: 20000 })
    await sleep(800)
    check('チーム全体: 終日NG は「参加不可」', (await text('team-unavailable')).startsWith('参加不可1人'))
    await ctx.close()
  }

  // ===== 5. 表示形式のないリンク(カレンダー表示)も同じ操作・320px =====
  {
    const { ctx, page } = await openShared(legacyToken, 320)
    await chip(page, C3).tap()
    await sheet(page).waitFor({ timeout: 5000 })
    check('表示形式のないリンク(048 の前に発行)も、終日ボタンで回答を選ぶ(現在の回答 = 終日NG)', (await checked(page)) === 'unavailable')
    check('選択の画面: 横にはみ出さない(320px)・選択肢は押しやすい高さ(48px 以上)', (await noOverflow(page)) && (await sheet(page).locator('[data-choice="clear"]').evaluate((e) => e.getBoundingClientRect().height >= 48)))
    await shot(page, 'calans_02_選択_320')
    await sheet(page).locator('[data-choice="clear"]').tap()
    check('提出: 終日NG → 解除 = null・false', (await submit(page)) && val(C3) === 'null:false', val(C3))
    await ctx.close()
  }

  // ===== 6. ブロック形式の操作は変わらない =====
  {
    const { ctx, page } = await openShared(blockToken, 390, 'availability-days')
    const day = (d) => page.locator(`[data-testid="availability-day"][data-date="${d}"]`)
    check('ブロック形式: 日付ごとの6つの回答のまま(選択の画面は使わない)', (await day(C3).locator('button[data-answer]').count()) === 6 && (await page.locator('[data-allday]').count()) === 0)
    await day(C3).locator('button[data-answer="undecided"]').tap()
    check('ブロック形式: 未定の保存も従来どおり', (await submit(page)) && val(C3) === 'null:true', val(C3))
    await ctx.close()
  }
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.stack ?? e).slice(0, 800))
} finally {
  await browser.close()
  await vite.close()
  sql(`delete from schedule_shares where team_id = '${TEAM}' and created_at > now() - interval '30 minutes'`)
  sql(`delete from player_availability where team_id = '${TEAM}' and date between '${base}' and '${addDays(base, 7)}'`)
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0)
