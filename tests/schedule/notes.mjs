// 出欠のメモ(migration 043)と、練習・大会の画面からの出欠の回答を、実際のアプリとローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh の後に、041・042・043 をローカルのDB(stack)に適用する
//   実行: node tests/schedule/notes.mjs
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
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


// テスト用データ(TEAM A): 明日の練習(予定。スクリメージなし)と、5日後の大会(試合なし = 予定)
await rest('/team_feature_grants', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, feature_key: 'schedule', grant_type: 'developer', reason: 'メモのテスト' }]) })
await rest(`/event_attendance?team_id=eq.${TEAM}`, { method: 'DELETE' })
const D1 = addDays(D, 1)
const D5 = addDays(D, 5)
const S1 = (await rest('/practice_sessions', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, session_date: D1, start_time: '19:00', end_time: '21:00', location: '区民体育館' }]) })).data[0].id
const T1 = (await rest('/tournaments', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, name: 'メモテスト大会', game_date: D5, location: '市民体育館' }]) })).data[0].id
const row = (event, player = P1) => sql(`select coalesce(response, '-') || '|' || coalesce(note, '(null)') from event_attendance where event_id = '${event}' and player_id = '${player}'`)
let writes = 0

const envDir = mkdtempSync(path.join(tmpdir(), 'notes-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:5316\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n`)
const vite = await createServer({
  envDir,
  logLevel: 'error',
  server: { port: 5316, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
await ctx.addInitScript(seedConsent, CONSENT_KEY)
await ctx.addInitScript(({ token, user, team }) => {
  localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
  localStorage.setItem('activeTeamId', team)
  localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
  localStorage.setItem('scheduleDemoOff', '1')
  // 利用規約・プライバシーポリシーの同意済み(オンボーディングの同意画面を出さない)
  for (const k of Object.keys(localStorage)) if (k.startsWith('consent')) localStorage.removeItem(k)
}, { token: USER, user: U1, team: TEAM })

const page = await ctx.newPage()
page.on('request', (r) => { if (r.method() !== 'GET' && /event_attendance|save_shared/.test(r.url())) writes++ })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

try {
  // ===== 練習の画面: 予定の練習に「出欠状況を回答する」=====
  await page.goto(`http://localhost:5316/practice/sessions/${S1}`)
  const openBar = page.getByTestId('answer-open-bar')
  await openBar.waitFor({ timeout: 20000 })
  check('練習の画面: 予定の練習の画面下に「出欠状況を回答する」を表示する', (await openBar.textContent()).includes('出欠状況を回答する'))
  await openBar.getByRole('button').tap()
  const picker = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 10000 })
  check('直接回答: 最初に WHO ARE YOU? を表示する', true)
  await picker.getByText('A選手', { exact: true }).tap()
  const sheet = page.getByRole('dialog').filter({ hasText: 'ATTENDANCE' })
  await sheet.waitFor({ timeout: 10000 })
  check('直接回答: 対象の練習の出欠だけを表示する(参加状況・日時・場所の欄は出さない)', (await sheet.getByText('RESPONSES').count()) === 0 && (await sheet.getByText('DATE & PLACE').count()) === 0)
  await sheet.getByRole('button', { name: /参加/ }).first().tap()
  await sheet.getByTestId('attendance-note').locator('textarea').fill('30分遅れて到着します')
  await sleep(500)
  check('直接回答: 入力中はDBに保存しない(通信しない)', writes === 0 && row(S1) === '', { writes, r: row(S1) })
  await sheet.getByTestId('answer-submit-bar').getByRole('button').tap()
  await page.getByText('出欠状況を回答しました。').waitFor({ timeout: 10000 })
  check('直接回答: 提出で保存し、完了の画面(出欠状況を回答しました。)を表示する', row(S1) === 'yes|30分遅れて到着します', row(S1))
  await page.getByText('自動的に戻らない場合はこちらをタップ').tap()
  await page.getByTestId('attendance-notes').waitFor({ timeout: 10000 })
  const memo = await page.getByTestId('attendance-notes').textContent()
  check('練習の画面: 参加状況の下にメモを「メモ（選手名）」で表示する', memo.includes('30分遅れて到着します') && memo.includes('（A選手）'), memo)
  check('練習の画面: 回答元の画面のURLのまま(元の画面に戻る)', page.url().endsWith(`/practice/sessions/${S1}`))
  // 2回目: 前回の選手を自動で確定せず WHO ARE YOU? を表示し、既存の回答・メモを初期表示する
  await openBar.getByRole('button').tap()
  await picker.waitFor({ timeout: 10000 })
  check('直接回答: 2回目も WHO ARE YOU? を表示する(前回の選手を自動で確定しない)', await picker.isVisible())
  await picker.getByText('A選手', { exact: true }).tap()
  await sheet.waitFor({ timeout: 10000 })
  check('直接回答: 既存のメモを初期表示する', (await sheet.getByTestId('attendance-note').locator('textarea').inputValue()) === '30分遅れて到着します')
  // メモだけ変更 → 提出対象
  await sheet.getByTestId('attendance-note').locator('textarea').fill('')
  await sleep(200)
  check('直接回答: メモだけの変更も未提出として数える', (await sheet.getByTestId('event-unsubmitted').count()) === 1)
  await sheet.getByTestId('answer-submit-bar').getByRole('button').tap()
  await page.getByText('出欠状況を回答しました。').waitFor({ timeout: 10000 })
  check('直接回答: メモを削除でき、回答は変わらない', row(S1) === 'yes|(null)', row(S1))
  await page.getByText('自動的に戻らない場合はこちらをタップ').tap()
  await sleep(800)
  check('練習の画面: メモが1件もなければ MEMO の欄を出さない', (await page.getByTestId('attendance-notes').count()) === 0)

  // ===== 大会の画面: メモだけ(回答なし)=====
  await page.goto(`http://localhost:5316/games/t/${T1}`)
  await openBar.waitFor({ timeout: 20000 })
  await openBar.getByRole('button').tap()
  await picker.waitFor({ timeout: 10000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await sheet.waitFor({ timeout: 10000 })
  await sheet.getByTestId('attendance-note').locator('textarea').fill('途中で早退します')
  await sheet.getByTestId('answer-submit-bar').getByRole('button').tap()
  await page.getByText('出欠状況を回答しました。').waitFor({ timeout: 10000 })
  check('大会の画面: メモだけを回答できる(回答なし)', row(T1) === '-|途中で早退します', row(T1))
  await sleep(3800) // 3秒の自動で戻る
  check('大会の画面: 3秒後に自動で完了の画面を閉じ、メモを表示する', (await page.getByText('出欠状況を回答しました。').count()) === 0 && (await page.getByTestId('attendance-notes').textContent()).includes('途中で早退します（A選手）'))

  // ===== SCHEDULE: 練習の詳細(EventSheet)のメモの欄に既存のメモ =====
  sql(`update event_attendance set note = 'SCHEDULEから見えるメモ' where event_id = '${S1}' and player_id = '${P1}'`)
  await page.goto(`http://localhost:5316/practice/schedule?date=${D1}`)
  const p2 = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await p2.waitFor({ timeout: 20000 })
  await p2.getByText('A選手', { exact: true }).tap()
  await page.locator('[data-event-block]').first().waitFor({ timeout: 15000 })
  await page.getByRole('button', { name: /練習 19:00〜21:00。タップで出欠を入力/ }).first().tap()
  const es = page.getByRole('dialog').filter({ hasText: 'ATTENDANCE' })
  await es.waitFor({ timeout: 10000 })
  check('SCHEDULE: 練習の出欠の下にメモの欄があり、既存のメモを初期表示する', (await es.getByTestId('attendance-note').locator('textarea').inputValue()) === 'SCHEDULEから見えるメモ')
  check('SCHEDULE: DATE & PLACE に「変更」「スクリメージ・シューティングを記録」を出さない', (await es.getByRole('button', { name: '変更' }).count()) === 0 && (await es.getByText('スクリメージ・シューティングを記録').count()) === 0)
  await es.getByTestId('attendance-note').locator('textarea').fill('SCHEDULEで変更')
  await page.keyboard.press('Escape')
  await page.getByTestId('submit-bar').getByRole('button').tap()
  await page.getByText('スケジュールを提出しました。').waitFor({ timeout: 10000 })
  check('SCHEDULE: メモだけの変更を「スケジュールを提出する」で保存する', row(S1) === 'yes|SCHEDULEで変更', row(S1))

  // ===== 共有リンク: 選んだ選手のメモだけ =====
  await rest('/event_attendance', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, event_kind: 'practice', event_id: S1, player_id: P2, note: 'ほかの選手のメモ' }]) })
  const tok = (await rest('/rpc/create_schedule_share', { method: 'POST', body: JSON.stringify({ p_team_id: TEAM, p_kinds: ['attendance'], p_start: D, p_end: addDays(D, 6), p_event_ids: null, p_title: '', p_deadline: null }) }, USER)).data[0].token
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const sp = await anon.newPage()
  sp.on('pageerror', (e) => errors.push(String(e)))
  await sp.goto(`http://localhost:5316/s#${tok}`)
  const sp2 = sp.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await sp2.waitFor({ timeout: 20000 })
  await sp2.getByText('A選手', { exact: true }).tap()
  await sp.getByTestId('attendance-note').first().waitFor({ timeout: 10000 })
  const body = await sp.locator('body').textContent()
  const notes = await sp.getByTestId('attendance-note').locator('textarea').evaluateAll((els) => els.map((e) => e.value))
  check('共有リンク: 練習・大会の出欠の下にメモの欄(公式戦にはない。初期データの今日の練習も含む)、選んだ選手のメモを表示し、ほかの選手のメモは出さない',
    notes.length === (await sp.getByTestId('shared-event').filter({ hasText: /PRACTICE|TOURNAMENT/ }).count()) && notes.includes('SCHEDULEで変更') && notes.includes('途中で早退します') && !body.includes('ほかの選手のメモ'), notes)
  check('共有リンク: 大会を表示する(041 の後に発行したリンク)', body.includes('メモテスト大会'))
  await sp.locator(`#shared-event-${S1}`).getByTestId('attendance-note').locator('textarea').fill('共有リンクから更新')
  await sp.getByTestId('submit-bar').getByRole('button').tap()
  await sp.getByText('スケジュールを提出しました。').waitFor({ timeout: 10000 })
  check('共有リンク: メモを提出で保存する(回答は変わらない)', row(S1) === 'yes|共有リンクから更新' && row(S1, P2) === '-|ほかの選手のメモ', [row(S1), row(S1, P2)])
  // メモの保存の停止(043_disable_notes.sql)中は、共有リンクを停止・再開しても共有画面にメモの欄を出さない。再開(043_enable_notes.sql)で戻る
  const psqlFile = (f) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', PGPORT, '-U', 'postgres', '-d', 'stack', '-q', '-v', 'ON_ERROR_STOP=1', '-f', f], { encoding: 'utf8' })
  psqlFile('supabase/ops/043_disable_notes.sql')
  psqlFile('supabase/ops/043_disable_share_links.sql')
  psqlFile('supabase/ops/043_enable_share_links.sql')
  await sp.reload()
  await sp2.waitFor({ timeout: 20000 })
  await sp2.getByText('A選手', { exact: true }).tap()
  await sp.getByText('メモテスト大会').first().waitFor({ timeout: 10000 })
  await sleep(500)
  check('メモの保存の停止中: 共有リンクを停止・再開しても、共有画面にメモの入力欄を出さない(大会・出欠は表示)', (await sp.getByTestId('attendance-note').count()) === 0)
  psqlFile('supabase/ops/043_enable_notes.sql')
  await sp.reload()
  await sp2.waitFor({ timeout: 20000 })
  await sp2.getByText('A選手', { exact: true }).tap()
  await sp.getByTestId('attendance-note').first().waitFor({ timeout: 10000 }).catch(() => {})
  check('メモの保存の再開: 共有画面にメモの欄が戻る', (await sp.getByTestId('attendance-note').count()) > 0)
  // ===== メモの保存の停止中の表示(共有リンクとログインした通常画面で同じ) =====
  // 共有リンク: 停止中は入力欄を出さず、保存済みのメモを読み取り専用で表示。出欠の回答は提出でき、メモは変わらない
  psqlFile('supabase/ops/043_disable_notes.sql')
  await sp.reload()
  await sp2.waitFor({ timeout: 20000 })
  await sp2.getByText('A選手', { exact: true }).tap()
  const spCard = sp.locator(`#shared-event-${S1}`)
  await spCard.getByTestId('attendance-note-readonly').waitFor({ timeout: 10000 }).catch(() => {})
  check('停止中(共有リンク): 入力欄を出さず、保存済みのメモを読み取り専用で表示する', (await spCard.getByTestId('attendance-note').count()) === 0 && ((await spCard.getByTestId('attendance-note-readonly').textContent().catch(() => '')) ?? '').includes('共有リンクから更新'))
  await spCard.getByRole('button', { name: /未定/ }).first().tap()
  await sp.getByTestId('submit-bar').getByRole('button').tap()
  await sp.getByText('スケジュールを提出しました。').waitFor({ timeout: 10000 })
  check('停止中(共有リンク): 出欠の回答は提出でき、メモは変わらない', row(S1) === 'maybe|共有リンクから更新', row(S1))

  // 通常画面(ログインしたメンバー): 停止中は入力欄を出さず、保存済みのメモを読み取り専用で表示
  await page.goto(`http://localhost:5316/practice/sessions/${S1}`)
  await openBar.waitFor({ timeout: 20000 })
  await openBar.getByRole('button').tap()
  await picker.waitFor({ timeout: 10000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await sheet.waitFor({ timeout: 10000 })
  check('停止中(通常画面): 入力欄を出さず、保存済みのメモを読み取り専用で表示する', (await sheet.getByTestId('attendance-note').count()) === 0 && ((await sheet.getByTestId('attendance-note-readonly').textContent()) ?? '').includes('共有リンクから更新'))
  await sheet.getByRole('button', { name: /参加/ }).first().tap()
  await sheet.getByTestId('answer-submit-bar').getByRole('button').tap()
  await page.getByText('出欠状況を回答しました。').waitFor({ timeout: 10000 })
  check('停止中(通常画面): 出欠の回答は提出でき、メモは変わらない', row(S1) === 'yes|共有リンクから更新', row(S1))
  await page.getByText('自動的に戻らない場合はこちらをタップ').tap()
  check('停止中(通常画面): 練習の画面のメモの一覧は既存の閲覧権限のまま表示する', ((await page.getByTestId('attendance-notes').textContent().catch(() => '')) ?? '').includes('共有リンクから更新'))

  // 画面を開いた後に停止された場合: 入力中のメモはDBで拒否され、出欠の回答は保存、入力したメモは画面から消さない
  psqlFile('supabase/ops/043_enable_notes.sql')
  await page.reload()
  await openBar.waitFor({ timeout: 20000 })
  await openBar.getByRole('button').tap()
  await picker.waitFor({ timeout: 10000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await sheet.waitFor({ timeout: 10000 })
  await sheet.getByRole('button', { name: /不参加/ }).first().tap()
  await sheet.getByTestId('attendance-note').locator('textarea').fill('停止の直前に入力したメモ')
  psqlFile('supabase/ops/043_disable_notes.sql')
  await sheet.getByTestId('answer-submit-bar').getByRole('button').tap()
  await page.getByText('メモの受付が停止されたため').first().waitFor({ timeout: 10000 }).catch(() => {})
  await sleep(800)
  check('表示後に停止(通常画面): DBがメモの保存を拒否し、出欠の回答は保存、登録済みのメモは消えない', row(S1) === 'no|共有リンクから更新', row(S1))
  check('表示後に停止(通常画面): 理由を表示し、完了にはしない', (await page.getByText('メモの受付が停止されたため').count()) > 0 && (await page.getByText('出欠状況を回答しました。').count()) === 0)
  check('表示後に停止(通常画面): 停止の状態を取り直し、入力欄を読み取り専用の表示に切り替える', (await sheet.getByTestId('attendance-note').count()) === 0 && (await sheet.getByTestId('attendance-note-readonly').count()) === 1)
  // 再開すると、消さずに残していた入力中のメモがまた提出の対象になる
  psqlFile('supabase/ops/043_enable_notes.sql')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await sheet.getByTestId('attendance-note').waitFor({ timeout: 10000 }).catch(() => {})
  check('再開後(通常画面): 停止前に入力していたメモを消さずに残している', (await sheet.getByTestId('attendance-note').locator('textarea').inputValue().catch(() => '')) === '停止の直前に入力したメモ')
  // ===== メモの保存の停止中の未保存のメモの保全(直接の出欠回答の画面) =====
  // この時点: 回答の画面が開いていて、停止の直前に入力したメモが入力欄に残っている(保存の再開後)
  const beforeUnloadBlocked = (p) => p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented })
  psqlFile('supabase/ops/043_disable_notes.sql')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await sheet.getByTestId('attendance-note-readonly').waitFor({ timeout: 10000 }).catch(() => {})
  check('停止中の保全(直接回答): 入力していたメモは提出の対象外(提出できる件数に含めない)、未保存として離脱の確認の対象', (await sheet.getByTestId('attendance-note').count()) === 0 && (await beforeUnloadBlocked(page)))
  await sheet.getByRole('button', { name: /: 参加$/ }).tap()
  await sheet.getByTestId('answer-submit-bar').getByRole('button').tap()
  await page.getByText('メモは受付を停止しているため保存していません').first().waitFor({ timeout: 10000 }).catch(() => {})
  await sleep(500)
  check('停止中の保全(直接回答): 出欠の回答だけを提出でき(メモは変わらない)、完了の画面を出さず回答の画面に留まる', row(S1) === 'yes|共有リンクから更新' && (await page.getByText('出欠状況を回答しました。').count()) === 0 && (await sheet.isVisible()), row(S1))
  check('停止中の保全(直接回答): メモを保存していないことと、画面に残っていることを知らせる', (await page.getByText('メモは受付を停止しているため保存していません').count()) > 0)
  check('停止中の保全(直接回答): 回答の提出後も未保存のメモは離脱の確認の対象のまま', await beforeUnloadBlocked(page))
  // メモの保存の停止中は、メモのある出欠の行をアプリ(PostgREST)から直接削除できない
  const del = await rest(`/event_attendance?event_id=eq.${S1}&player_id=eq.${P1}`, { method: 'DELETE' }, USER)
  check('停止中の削除(PostgREST): メモのある出欠の行はアプリのトークンで直接削除できない(メモは残る)', del.status >= 400 && JSON.stringify(del.data).includes('attendance_note_disabled') && row(S1) === 'yes|共有リンクから更新', [del.status, del.data, row(S1)])
  // 再開すると、残していたメモを提出できる
  psqlFile('supabase/ops/043_enable_notes.sql')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await sheet.getByTestId('attendance-note').waitFor({ timeout: 10000 }).catch(() => {})
  check('再開後の保全(直接回答): 停止中に残していたメモが入力欄に戻る', (await sheet.getByTestId('attendance-note').locator('textarea').inputValue().catch(() => '')) === '停止の直前に入力したメモ')
  await sheet.getByTestId('answer-submit-bar').getByRole('button').tap()
  await page.getByText('出欠状況を回答しました。').waitFor({ timeout: 10000 }).catch(() => {})
  check('再開後の保全(直接回答): 残していたメモを提出できる', row(S1) === 'yes|停止の直前に入力したメモ', row(S1))
  await page.getByText('自動的に戻らない場合はこちらをタップ').tap().catch(() => {})

  // ===== メモの保存の停止中の未保存のメモの保全(共有リンク) =====
  // (直前の提出の完了の画面から、共有画面はアプリへ移動しているため、共有リンクを開き直す)
  await sp.goto('about:blank')
  await sp.goto(`http://localhost:5316/s#${tok}`)
  await sp2.waitFor({ timeout: 20000 })
  await sp2.getByText('A選手', { exact: true }).tap()
  const sc = sp.locator(`#shared-event-${S1}`)
  await sc.getByTestId('attendance-note').waitFor({ timeout: 10000 })
  // 保存済みのメモの読み込みを待ってから入力する(読み込みの途中で入力すると、読み込んだ値の後ろに足されるため)
  for (let i = 0; i < 50 && (await sc.getByTestId('attendance-note').locator('textarea').inputValue()) !== '停止の直前に入力したメモ'; i++) await sleep(100)
  await sc.getByTestId('attendance-note').locator('textarea').fill('共有リンクで停止前に入力')
  psqlFile('supabase/ops/043_disable_notes.sql')
  await sp.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await sc.getByTestId('attendance-note-readonly').waitFor({ timeout: 10000 }).catch(() => {})
  check('停止中の保全(共有リンク): 入力欄を読み取り専用に切り替え、入力していたメモは未保存として離脱の確認の対象', (await sc.getByTestId('attendance-note').count()) === 0 && (await beforeUnloadBlocked(sp)))
  // 選手の切り替え: 未保存のメモがあれば確認する(不用意に消さない)
  await sp.getByTestId('shared-member').tap()
  const sp3 = sp.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await sp3.waitFor({ timeout: 10000 })
  await sp3.getByText('A選手2', { exact: true }).tap()
  await sp.getByText('破棄して切り替える').first().waitFor({ timeout: 5000 }).catch(() => {})
  check('停止中の保全(共有リンク): 未保存のメモがあるまま選手を切り替えると、破棄の確認を出す', (await sp.getByText('破棄して切り替える').count()) > 0)
  await sp.getByRole('button', { name: '戻って提出する' }).last().tap()
  await sleep(500)
  check('停止中の保全(共有リンク): 「戻って提出する」を押すと、選手はそのまま・未保存のメモも残る', ((await sp.getByTestId('shared-member').textContent()) ?? '').includes('A選手') && !((await sp.getByTestId('shared-member').textContent()) ?? '').includes('A選手2') && (await beforeUnloadBlocked(sp)))
  await sc.getByRole('button', { name: /: 未定$/ }).tap()
  await sp.getByTestId('submit-bar').getByRole('button').tap()
  await sp.getByText('メモは受付を停止しているため保存していません').first().waitFor({ timeout: 10000 }).catch(() => {})
  await sleep(3500)
  check('停止中の保全(共有リンク): 出欠の回答だけを保存し、完了の画面(自動でアプリへ移動)を出さない', row(S1) === 'maybe|停止の直前に入力したメモ' && (await sp.getByText('スケジュールを提出しました。').count()) === 0 && sp.url().includes('/s'), [row(S1), sp.url()])
  psqlFile('supabase/ops/043_enable_notes.sql')
  await sp.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await sc.getByTestId('attendance-note').waitFor({ timeout: 10000 }).catch(() => {})
  check('再開後の保全(共有リンク): 残していたメモが入力欄に戻り、提出できる', (await sc.getByTestId('attendance-note').locator('textarea').inputValue().catch(() => '')) === '共有リンクで停止前に入力')
  await sp.getByTestId('submit-bar').getByRole('button').tap()
  await sp.getByText('スケジュールを提出しました。').waitFor({ timeout: 10000 }).catch(() => {})
  check('再開後の保全(共有リンク): 提出でメモを保存する', row(S1) === 'maybe|共有リンクで停止前に入力', row(S1))
  check('画面のエラーがない', errors.length === 0, errors)
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 600))
} finally {
  if (process.env.NOTES_SHOTS) await page.screenshot({ path: path.join(process.env.NOTES_SHOTS, 'notes.png'), fullPage: true }).catch(() => {})
  await browser.close()
  await vite.close()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)
