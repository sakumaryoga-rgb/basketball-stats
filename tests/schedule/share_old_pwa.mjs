// 旧バージョン(v23.4.0 の PWA)で、Migration 047 の連続しない日付のリンクを開いたときの互換性を、
// 実際の v23.4.0 のソース(git のタグから一時的な作業ツリーを作る)とローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh + 041〜045・047 を適用(scratchpad の stack_047.sh と同じ状態)
//   実行: node tests/schedule/share_old_pwa.mjs [比較する旧バージョンのタグ。既定 v23.4.0]
//   確認: v23.4.0 の共有画面は開始日〜終了日のすべての日を入力でき、変更をまとめて送る。
//         ・選んだ日だけ入力した提出は完了する
//         ・選んでいない間の日を混ぜた提出も完了し、選んだ日だけ保存され、選んでいない日は書き込まれない(047 で無視する)
//         ・選んでいない日だけの提出は保存されず(out_of_scope)、選んだ日を入力し直せば提出を完了できる(回答できない状態に陥らない)
//         ・出欠は選んだ予定だけを表示し、選んだ予定の出欠は保存できる
//         ・(048 の適用後)未定の日は旧バージョンでは未回答として表示され(参加可能・終日NGとして表示しない)、旧バージョンで時間帯を入力すると未定は外れる
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { PRIVACY_VERSION, TERMS_VERSION } from '../../src/lib/legal.js'

const TAG = process.argv[2] ?? 'v23.4.0'
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PGPORT = process.env.PGPORT || '55432'
const PORT = 5318
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const U1 = '00000000-0000-0000-0000-0000000000a1'
const P1 = 'aaaaaaaa-0000-0000-0000-0000000000a1' // A選手
const CONSENT_KEY = `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`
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
const rpc = async (fn, body, token = USER) => {
  const r = await fetch(`${REST}/rpc/${fn}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, data: await r.json() }
}
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const jst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const weekStart = (d) => addDays(d, -new Date(`${d}T00:00:00Z`).getUTCDay())

if (sql(`select to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null`) !== 't') throw new Error('Migration 047 をローカルのDB(stack)に適用してから実行してください')

// --- 旧バージョンのソース(一時的な作業ツリー。node_modules は現在のものを使う。依存関係は v23.4.0 と同じ) ---
const wt = mkdtempSync(path.join(tmpdir(), 'old-pwa-'))
execFileSync('git', ['-C', ROOT, 'worktree', 'add', '--detach', '-q', wt, TAG])
symlinkSync(path.join(ROOT, 'node_modules'), path.join(wt, 'node_modules'))
const oldVersion = JSON.parse(execFileSync('git', ['-C', ROOT, 'show', `${TAG}:package.json`], { encoding: 'utf8' })).version
const envDir = mkdtempSync(path.join(tmpdir(), 'old-pwa-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${ANON}\n`)

// --- テスト用データ: 連続しない2日(同じ週の日曜日と水曜日。間の日を旧バージョンの画面で入力できる)・予定のない日 ---
const D = jst()
const base = weekStart(addDays(D, 49))
const A1 = base // 日曜日
const A2 = addDays(base, 3) // 水曜日
const GAP = addDays(base, 1) // 月曜日(選んでいない間の日)
const GAP2 = addDays(base, 2) // 火曜日(選んでいない間の日)
const E = addDays(base, 5) // 金曜日: 練習2件のうち1件だけを出欠に選ぶ
sql(`insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('${TEAM}', 'schedule', 'developer', 'old pwa') on conflict do nothing`)
sql(`delete from player_availability where team_id = '${TEAM}' and date between '${A1}' and '${E}'`)
sql(`delete from practice_sessions where team_id = '${TEAM}' and session_date between '${A1}' and '${E}'`)
const S_PICK = sql(`with x as (insert into practice_sessions(team_id, session_date, start_time, end_time, location) values ('${TEAM}', '${E}', '09:00', '11:00', '選んだ体育館') returning id) select id from x`)
const S_SKIP = sql(`with x as (insert into practice_sessions(team_id, session_date, start_time, end_time, location) values ('${TEAM}', '${E}', '13:00', '15:00', '選ばない体育館') returning id) select id from x`)
const issued = await rpc('create_schedule_share_dates', { p_team_id: TEAM, p_dates: [A1, A2, E], p_availability_dates: [A1, A2], p_event_ids: [S_PICK], p_title: '旧PWA', p_deadline: null })
const token = issued.data?.[0]?.token
const mask = (date) => sql(`select coalesce((select hour_mask::text from player_availability where player_id = '${P1}' and date = '${date}'), '-')`)
const has048 = sql(`select exists (select 1 from information_schema.columns where table_name = 'player_availability' and column_name = 'undecided')`) === 't'
const undecidedOf = (date) => sql(`select coalesce((select coalesce(hour_mask::text, 'null') || ':' || undecided from player_availability where player_id = '${P1}' and date = '${date}'), '-')`)

const vite = await createServer({
  root: wt,
  configFile: path.join(wt, 'vite.config.js'),
  envDir,
  logLevel: 'error',
  server: { port: PORT, strictPort: true, fs: { allow: [wt, ROOT] }, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') }, '/auth/v1': { target: REST } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const block = (page, date, b) => page.locator(`[data-block="${date}|${b}"]`)
const submit = (page) => page.getByRole('button', { name: /スケジュールを提出する/ }).tap()
const completed = (page) => page.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' })

async function open() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await ctx.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
  const page = await ctx.newPage()
  await page.goto(`http://localhost:${PORT}/s#${token}`)
  await page.getByTestId('shared-team').waitFor({ timeout: 30000 })
  const picker = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 20000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await picker.waitFor({ state: 'hidden', timeout: 10000 })
  await block(page, A1, 9).waitFor({ timeout: 15000 })
  return { ctx, page }
}

try {
  check(`前提: 旧バージョン(${TAG} = ${oldVersion})の作業ツリーで動かす・047 の連続しない日付のリンクを発行できる`, oldVersion === '23.4.0' && token?.length === 43, { oldVersion, issued })
  // 1. 選んだ日と、選んでいない間の日を混ぜて提出する
  {
    const { ctx, page } = await open()
    check('旧バージョンの画面: 開ける・選んだメンバーで入力できる(間の日も入力欄が出る = 旧バージョンの動き)', (await block(page, GAP, 9).count()) === 1 && !(await block(page, GAP, 9).isDisabled()))
    await block(page, A1, 9).tap()
    await block(page, GAP, 9).tap()
    await submit(page)
    await completed(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('選んだ日と間の日を混ぜた提出: 完了する(回答できない状態にならない)', (await completed(page).count()) === 1)
    check('選んだ日だけ保存され、選んでいない間の日は書き込まれない', mask(A1) !== '-' && mask(GAP) === '-', { a1: mask(A1), gap: mask(GAP) })
    await ctx.close()
  }
  // 2. 選んでいない日だけを提出する → 保存されず、選んだ日を入力し直すと完了できる
  {
    const { ctx, page } = await open()
    await block(page, GAP2, 10).tap()
    await submit(page)
    await page.getByRole('alert').waitFor({ timeout: 15000 }).catch(() => {})
    const alertText = (await page.getByRole('alert').count()) ? await page.getByRole('alert').first().textContent() : ''
    check('選んでいない日だけの提出: 保存されず、保存できなかったことを表示する(完了にしない)', (await completed(page).count()) === 0 && alertText.length > 0 && mask(GAP2) === '-', { alertText, gap2: mask(GAP2) })
    await block(page, A2, 10).tap()
    await submit(page)
    await completed(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('続けて選んだ日を入力すると提出を完了できる(選んだ日だけ保存・選んでいない日は書き込まない)', (await completed(page).count()) === 1 && mask(A2) !== '-' && mask(GAP2) === '-', { a2: mask(A2), gap2: mask(GAP2) })
    await ctx.close()
  }
  // 2b. 048 の適用後: 未定の日(A2)は旧バージョンでは未回答として表示し、時間帯を入力すると未定が外れる
  if (has048) {
    sql(`insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ('${TEAM}', '${P1}', '${A1}', null, true)
         on conflict (player_id, date) do update set hour_mask = null, undecided = true`)
    const { ctx, page } = await open()
    const pressed = await page.locator(`[data-block^="${A1}|"][aria-pressed="true"]`).count()
    const allDay = await page.locator(`[data-allday="${A1}"]`).getAttribute('data-state').catch(() => null)
    check('048: 未定の日は旧バージョンでは未回答として表示する(参加可能・終日NGとして表示しない)', pressed === 0 && (allDay === null || allDay === 'unset'), { pressed, allDay })
    await block(page, A1, 3).tap()
    await submit(page)
    await completed(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('048: 旧バージョンで時間帯を入力すると保存でき、未定は外れる(未定と時間帯が同時に残らない)', (await completed(page).count()) === 1 && undecidedOf(A1) === `${(1 << 6) | (1 << 7)}:false`, undecidedOf(A1))
    await ctx.close()
  }
  // 3. 出欠: 選んだ予定だけを表示し、出欠を保存できる
  {
    const { ctx, page } = await open()
    const picked = await page.locator(`#shared-event-${S_PICK}`).count()
    const skipped = await page.locator(`#shared-event-${S_SKIP}`).count()
    check('出欠: 選んだ予定だけを表示する(同じ日の選んでいない予定は表示しない)', picked === 1 && skipped === 0, { picked, skipped })
    if (picked) {
      await page.locator(`#shared-event-${S_PICK}`).getByRole('button', { name: 'A選手: 参加' }).tap()
      await submit(page)
      await completed(page).waitFor({ timeout: 15000 }).catch(() => {})
      check('出欠: 選んだ予定の出欠を保存できる', (await completed(page).count()) === 1 && sql(`select response from event_attendance where event_id = '${S_PICK}' and player_id = '${P1}'`) === 'yes')
    }
    await ctx.close()
  }
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 600))
} finally {
  await browser.close()
  await vite.close()
  sql(`delete from player_availability where team_id = '${TEAM}' and date between '${A1}' and '${E}'`)
  sql(`delete from event_attendance where event_id in ('${S_PICK}', '${S_SKIP}')`)
  sql(`delete from practice_sessions where id in ('${S_PICK}', '${S_SKIP}')`)
  sql(`delete from schedule_shares where title = '旧PWA'`)
  execFileSync('git', ['-C', ROOT, 'worktree', 'remove', '--force', wt])
  rmSync(envDir, { recursive: true, force: true })
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0)
