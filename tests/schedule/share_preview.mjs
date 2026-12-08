// Previewでの共有リンクの書き込み制限を、実際のアプリ(VITE_DEPLOY_ENV=preview)とローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh の後に、041・042・043 をローカルのDB(stack)に適用する
//   実行: node tests/schedule/share_preview.mjs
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



// Previewのビルド(VITE_DEPLOY_ENV=preview)で、共有リンクの書き込み制限を確かめる。
// 一般チーム(開発・テスト専用でない)の共有リンクは閲覧のみ(参加可能時間・出欠・メモを保存しない)、開発・テスト専用チームの共有リンクは入力・提出できる
await rest('/team_feature_grants', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, feature_key: 'schedule', grant_type: 'developer', reason: 'Previewのテスト' }]) })
await rest(`/event_attendance?team_id=eq.${TEAM}`, { method: 'DELETE' })
await rest(`/player_availability?team_id=eq.${TEAM}`, { method: 'DELETE' })
sql(`insert into team_attributes(team_id, is_test_team) values ('${TEAM}', false) on conflict (team_id) do update set is_test_team = false`)
const D1 = addDays(D, 1)
const S1 = (await rest('/practice_sessions', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, session_date: D1, start_time: '19:00', end_time: '21:00', location: '区民体育館' }]) })).data[0].id
const tok = (await rest('/rpc/create_schedule_share', { method: 'POST', body: JSON.stringify({ p_team_id: TEAM, p_kinds: ['availability', 'attendance'], p_start: D, p_end: addDays(D, 6), p_event_ids: null, p_title: '', p_deadline: null }) }, USER)).data[0].token
const counts = () => sql(`select (select count(*) from event_attendance where team_id = '${TEAM}') || '/' || (select count(*) from player_availability where team_id = '${TEAM}')`)

// vite.config.js は VITE_DEPLOY_ENV を VERCEL_ENV から決める(Vercel の Preview と同じ値にする)
process.env.VERCEL_ENV = 'preview'
const envDir = mkdtempSync(path.join(tmpdir(), 'share-preview-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:5317\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n`)
const vite = await createServer({
  envDir,
  logLevel: 'error',
  server: { port: 5317, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
let writes = 0
async function openShare() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const sp = await ctx.newPage()
  sp.on('pageerror', (e) => errors.push(String(e)))
  sp.on('request', (r) => { if (r.method() !== 'GET' && /save_shared/.test(r.url())) writes++ })
  await sp.goto(`http://localhost:5317/s#${tok}`)
  const picker = sp.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 20000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await sp.locator(`#shared-event-${S1}`).waitFor({ timeout: 10000 })
  return sp
}

try {
  // ===== 一般チームの共有リンク: 閲覧のみ =====
  const before = counts()
  const sp = await openShare()
  check('Preview・一般チームの共有リンク: 閲覧のみの案内を表示する', (await sp.getByTestId('shared-preview-readonly').count()) === 1)
  const card = sp.locator(`#shared-event-${S1}`)
  await card.getByRole('button', { name: /: 参加$/ }).tap()
  await card.getByTestId('attendance-note').locator('textarea').fill('Previewからのメモ').catch(() => {})
  await sp.locator('[data-block]').first().tap().catch(() => {})
  await sleep(500)
  check('Preview・一般チームの共有リンク: 出欠・メモ・参加可能時間を入力しても未提出の変更にならない(提出の対象がない)', (await sp.getByTestId('submit-bar').textContent().catch(() => '')).includes('未提出の変更が') === false)
  await sp.getByTestId('submit-bar').getByRole('button').tap().catch(() => {})
  await sleep(800)
  check('Preview・一般チームの共有リンク: 保存の通信をせず、DBの出欠・参加可能時間は変わらない', writes === 0 && counts() === before, { writes, before, after: counts() })
  check('Preview・一般チームの共有リンク: 理由を表示する', ((await sp.getByTestId('shared-preview-readonly').textContent()) ?? '').includes('閲覧のみ'))
  await sp.context().close()

  // ===== 開発・テスト専用チームの共有リンク: 入力・提出できる =====
  sql(`update team_attributes set is_test_team = true where team_id = '${TEAM}'`)
  const tp = await openShare()
  check('Preview・開発・テスト専用チームの共有リンク: 閲覧のみの案内を出さない', (await tp.getByTestId('shared-preview-readonly').count()) === 0)
  const tcard = tp.locator(`#shared-event-${S1}`)
  await tcard.getByRole('button', { name: /: 参加$/ }).tap()
  await tcard.getByTestId('attendance-note').locator('textarea').fill('テストチームのメモ')
  await tp.getByTestId('submit-bar').getByRole('button').tap()
  await tp.getByText('スケジュールを提出しました。').waitFor({ timeout: 10000 })
  check('Preview・開発・テスト専用チームの共有リンク: 出欠・メモを提出できる', sql(`select response || '|' || note from event_attendance where event_id = '${S1}' and player_id = '${P1}'`) === 'yes|テストチームのメモ')
  await tp.context().close()
  check('画面のエラーがない', errors.length === 0, errors)
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 600))
} finally {
  sql(`update team_attributes set is_test_team = false where team_id = '${TEAM}'`)
  await browser.close()
  await vite.close()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)
