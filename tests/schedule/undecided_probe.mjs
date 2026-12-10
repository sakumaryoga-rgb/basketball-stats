// 未定・表示形式(TYPE)の対応状況の確認(Migration 048)を、通信の障害・権限のエラーと区別する(v23.4.1 のレビュー指摘)
//   前提: scratchpad の stack_048.sh と同じ状態(041〜045・047・048 を適用)。ローカルのDB・PostgREST だけを使う
//   実行: node tests/schedule/undecided_probe.mjs
//   1. 対応状況の確認が通信の障害・権限のエラーのとき: 048 の適用前とは扱わない(未定を未回答として表示しない・エラーと再試行)
//   2. TYPE: 確認できないまま発行しない(カレンダー形式で発行しない)。選択を残してエラーを表示し、再試行で選んだ形式で発行する
//   3. 共有リンク: 保存が通信の障害で失敗しても、未定の入力を残してエラーを表示し、再試行で未定として保存する
//   4. 未定から未回答に戻すと hour_mask = null・undecided = false で保存する
//   048 を適用していないDB(stack_047.sh)で実行すると: 048 の適用前と確認できたときは従来どおり(TYPE は選べず、表示形式なしで発行)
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
const PORT = 5321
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


const HAS048 = sql(`select to_regprocedure('public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text)') is not null`) === 't'

const D = jst()
const X1 = addDays(D, 3) // A選手2 = 未定
const X2 = addDays(D, 6) // 共有リンクで回答する日
sql(`insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('${TEAM}', 'schedule', 'developer', 'probe test') on conflict do nothing`)
sql(`delete from player_availability where team_id = '${TEAM}' and date between '${D}' and '${addDays(D, 8)}'`)
if (HAS048) sql(`insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ('${TEAM}', '${P2}', '${X1}', null, true)`)
const shareCount = () => sql(`select count(*) from schedule_shares where team_id = '${TEAM}'`)
const mask = (p, date) => sql(`select coalesce((select coalesce(hour_mask::text, 'null') || ':' || undecided from player_availability where player_id = '${p}' and date = '${date}'), '-')`)

const envDir = mkdtempSync(path.join(tmpdir(), 'probe-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${ANON}\n`)
const vite = await createServer({ envDir, logLevel: 'error', server: { port: PORT, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } } })
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const PROBE = /\/rest\/v1\/player_availability\?select=undecided&limit=1/

// mode: 'abort'(通信の障害)/ 'denied'(権限のエラー)/ null(通す)
async function openApp(url, state) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await ctx.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
  await ctx.addInitScript(({ token, user, team }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem('activeTeamId', team)
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
    localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1, team: TEAM })
  await ctx.route(PROBE, (route) => {
    if (state.mode === 'abort') return route.abort('internetdisconnected')
    if (state.mode === 'denied') return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'permission denied for table player_availability', details: null, hint: null }) })
    return route.continue()
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check('画面のエラーがない', false, e.message))
  await page.goto(`http://localhost:${PORT}${url}`)
  return { ctx, page }
}
const text = async (page, id) => ((await page.getByTestId(id).count()) ? (await page.getByTestId(id).textContent()).replace(/\s+/g, '') : '')

try {
  if (!HAS048) {
    // ===== 048 の適用前(列がないと確認できた): 従来どおり =====
    const before = shareCount()
    const { ctx, page } = await openApp('/practice/schedule?mode=team&share=1', { mode: null })
    const sh = page.getByRole('dialog').filter({ hasText: 'スケジュールを共有' })
    await sh.getByTestId('share-calendar').waitFor({ timeout: 30000 })
    await sh.getByText('サーバーの更新後に選べます(現在はカレンダー形式で表示されます)').waitFor({ timeout: 10000 }).catch(() => {})
    check('048 の適用前: TYPE は選べず、その旨を表示する', (await sh.getByText('サーバーの更新後に選べます(現在はカレンダー形式で表示されます)').count()) === 1 && (await sh.getByTestId('share-type-calendar').isDisabled()))
    await sh.getByTestId('share-calendar').locator(`[data-date="${X2}"]`).tap()
    await page.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { window.__shared = d } }))
    await sh.getByTestId('share-create').tap()
    await page.waitForFunction(() => !!window.__shared, null, { timeout: 15000 }).catch(() => {})
    check('048 の適用前: 047 の発行の関数でリンクを発行できる', shareCount() === String(Number(before) + 1))
    await ctx.close()
    throw 'done'
  }
  // ===== 1. チーム全体: 確認が失敗したら、未定を未回答として表示せず、エラーと再試行 =====
  for (const mode of ['abort', 'denied']) {
    const label = mode === 'abort' ? '通信の障害' : '権限のエラー'
    const state = { mode }
    const { ctx, page } = await openApp(`/practice/schedule?mode=team&date=${X1}`, state)
    const banner = page.getByText('最新のスケジュールを読み込めませんでした')
    await banner.waitFor({ timeout: 30000 }).catch(() => {})
    await sleep(800)
    check(`${label}: 048 の適用前とは扱わず、読み込みのエラーと再試行を表示する(未定の選手を未回答として表示しない)`, (await banner.count()) === 1 && (await page.getByTestId('team-availability-unknown').count()) === 1 && (await page.getByTestId('team-unset').count()) === 0, { banner: await banner.count(), unset: await text(page, 'team-unset') })
    state.mode = null
    await page.locator('div').filter({ has: banner }).getByRole('button', { name: '再試行' }).last().tap()
    await page.getByTestId('team-undecided').waitFor({ timeout: 20000 }).catch(() => {})
    check(`${label}: 再試行で確認できると、未定として表示する`, (await text(page, 'team-undecided')).includes('A選手2') && (await banner.count()) === 0)
    await ctx.close()
  }

  // ===== 2. TYPE: 確認できないまま発行しない =====
  {
    const state = { mode: 'abort' }
    const before = shareCount()
    const { ctx, page } = await openApp('/practice/schedule?mode=team&share=1', state)
    const sh = page.getByRole('dialog').filter({ hasText: 'スケジュールを共有' })
    await sh.getByTestId('share-calendar').waitFor({ timeout: 30000 })
    await sh.getByText('サーバーの対応状況を確認できませんでした。リンクの作成時にもう一度確認します').waitFor({ timeout: 10000 }).catch(() => {})
    check('TYPE: 確認できないときはその旨を表示し、形式は選べるまま(カレンダー形式に固定しない)', (await sh.getByText('サーバーの対応状況を確認できませんでした。リンクの作成時にもう一度確認します').count()) === 1 && !(await sh.getByTestId('share-type-calendar').isDisabled()))
    await sh.getByTestId('share-type-calendar').tap()
    await sh.getByTestId('share-calendar').locator(`[data-date="${X2}"]`).tap()
    await page.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { window.__shared = d } }))
    await sh.getByTestId('share-create').tap()
    const err = sh.getByText('サーバーの対応状況を確認できませんでした。通信状況を確認して、もう一度お試しください')
    await err.waitFor({ timeout: 10000 }).catch(() => {})
    check('TYPE: 発行のときも確認できなければ発行しない(エラーを表示し、リンクを作らない)', (await err.count()) === 1 && shareCount() === before && !(await page.evaluate(() => !!window.__shared)))
    check('TYPE: 選んだ日付・形式は残る', (await sh.getByTestId('share-day').count()) === 1 && (await sh.getByTestId('share-type-calendar').getAttribute('aria-checked')) === 'true')
    state.mode = null
    await sh.getByTestId('share-create').tap()
    await page.waitForFunction(() => !!window.__shared, null, { timeout: 15000 }).catch(() => {})
    const row = sql(`select display_type from schedule_shares where team_id = '${TEAM}' order by created_at desc limit 1`)
    check('TYPE: 再試行で確認できると、選んだ形式(カレンダー形式)で発行する', shareCount() === String(Number(before) + 1) && row === 'calendar', row)
    await ctx.close()
  }

  // ===== 3・4. 共有リンク: 保存の通信の障害で未定を失わない / 未定 → 未回答 =====
  {
    const issued = await fetch(`${REST}/rpc/create_schedule_share_typed`, { method: 'POST', headers: { authorization: `Bearer ${USER}`, 'content-type': 'application/json' }, body: JSON.stringify({ p_team_id: TEAM, p_dates: [X2], p_availability_dates: [X2], p_event_ids: null, p_title: '', p_deadline: null, p_display_type: 'block' }) }).then((r) => r.json())
    const token = issued?.[0]?.token
    const open = async (blockSave) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
      await ctx.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
      await ctx.route(/\/rest\/v1\/rpc\/save_shared_availability/, (route) => (blockSave.on ? route.abort('internetdisconnected') : route.continue()))
      const page = await ctx.newPage()
      await page.goto(`http://localhost:${PORT}/s#${token}`)
      const picker = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
      await picker.waitFor({ timeout: 30000 })
      await picker.getByText('A選手', { exact: true }).tap()
      await picker.waitFor({ state: 'hidden', timeout: 10000 })
      await page.getByTestId('availability-days').waitFor({ timeout: 15000 })
      await sleep(400)
      return { ctx, page }
    }
    const dayEl = (page) => page.locator(`[data-testid="availability-day"][data-date="${X2}"]`)
    const submit = (page) => page.getByRole('button', { name: /スケジュールを提出する/ }).tap()
    const done = (page) => page.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' })
    const blockSave = { on: true }
    const { ctx, page } = await open(blockSave)
    await dayEl(page).locator('button[data-answer="undecided"]').tap()
    await submit(page)
    await sleep(2500)
    check('共有リンク: 保存が通信の障害で失敗しても、提出の成功にしない(未定を未回答として保存・省略しない)', (await done(page).count()) === 0 && mask(P1, X2) === '-', mask(P1, X2))
    check('共有リンク: 未定の入力を残し、エラーを表示する', (await dayEl(page).getAttribute('data-answer')) === 'undecided' && (await page.getByTestId('submit-bar').textContent()).includes('保存'))
    blockSave.on = false
    await submit(page)
    await done(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('共有リンク: 再試行で未定として保存する(hour_mask = null・undecided = true)', (await done(page).count()) === 1 && mask(P1, X2) === 'null:true', mask(P1, X2))
    await ctx.close()
    const again = await open({ on: false })
    check('共有リンク: 開き直しても未定', (await dayEl(again.page).getAttribute('data-answer')) === 'undecided')
    await dayEl(again.page).locator('button[data-answer="undecided"]').tap() // 選択中の未定をもう一度 = 未回答
    await submit(again.page)
    await done(again.page).waitFor({ timeout: 15000 }).catch(() => {})
    check('未定 → 未回答: hour_mask = null・undecided = false として保存する(未定と区別)', (await done(again.page).count()) === 1 && mask(P1, X2) === 'null:false', mask(P1, X2))
    await again.ctx.close()
  }
} catch (e) {
  if (e !== 'done') check('操作が最後まで完了する', false, String(e?.stack ?? e).slice(0, 800))
} finally {
  await browser.close()
  await vite.close()
  sql(`delete from schedule_shares where team_id = '${TEAM}' and created_at > now() - interval '30 minutes'`)
  sql(`delete from player_availability where team_id = '${TEAM}' and date between '${D}' and '${addDays(D, 8)}'`)
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0)
