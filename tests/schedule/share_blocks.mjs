// v23.4.1 の Preview 確認に伴う修正の確認(ローカルのDB・PostgREST のみ。本番には接続しない)
//   前提: scratchpad の stack_048.sh と同じ状態(041〜045・047・048 を適用)
//   実行: node tests/schedule/share_blocks.mjs [スクリーンショットの保存先]
//   1. 発行画面: SCHEDULE の共有ボタンからは日付が未選択 / 今週・来週・来月 / 過去の日は選べない / 個別の追加・解除・月の切り替え /
//      TYPE(既定はブロック形式・切り替え・プレビュー・日付を変えても維持)/ CONTENT の折りたたみ(3日以上)・折りたたんだ日も発行に含める
//   2. 共有リンク(ブロック形式): 連続した日・連続しない日・単一の日のすべてが日付ごとのブロック / 出欠との混在 /
//      6種類の回答・時間の境界・詳細な時間(AVAILABILITY の確定・キャンセル・再編集)/ 確定だけでは保存しない /
//      提出で保存・未定(048: 保存・開き直しても未定・未回答と区別)と終日NGへの変更 / 共有範囲外の日の拒否 / スマートフォンの幅
//   3. 共有リンク(カレンダー形式・表示形式のない 048 の前のリンク): 単一の日・連続しない日・複数月もカレンダー、選んでいない日は入力できない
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
const PORT = 5319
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
const rpc = async (fn, body, token = USER) => {
  const r = await fetch(`${REST}/rpc/${fn}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, data: await r.json() }
}
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const jst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const dow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay()
const weekStart = (d) => addDays(d, -dow(d))
const range = (a, b) => { const out = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out }
const bits = (...h) => h.reduce((m, x) => m | (1 << x), 0)
const FULL = (1 << 24) - 1
const MORNING = (1 << 12) - 1 // 0〜11時
const AFTERNOON = bits(12, 13, 14, 15, 16, 17, 18, 19, 20, 21)

if (sql(`select to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null`) !== 't') throw new Error('Migration 047 をローカルのDB(stack)に適用してから実行してください')

// --- テスト用データ(7週後からの3週) ---
const D = jst()
const base = weekStart(addDays(D, 49)) // 日曜日
const SINGLE = addDays(base, 1) // 1週目: 月曜日だけ → ブロック
const C1 = addDays(base, 8) // 2週目: 月・火(連続)+ 金 → カレンダー
const C2 = addDays(base, 9)
const C3 = addDays(base, 12)
const WED2 = addDays(base, 10) // 2週目の選んでいない日(カレンダーに出るが入力できない)
const NC1 = addDays(base, 15) // 3週目: 月・水(連続しない)→ ブロック
const NC2 = addDays(base, 17)
const EV = addDays(base, 19) // 3週目の金曜日: 練習(出欠)
const AV = [SINGLE, C1, C2, C3, NC1, NC2]
sql(`insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('${TEAM}', 'schedule', 'developer', 'share blocks') on conflict do nothing`)
sql(`delete from player_availability where team_id = '${TEAM}' and date between '${base}' and '${addDays(base, 21)}'`)
sql(`delete from practice_sessions where team_id = '${TEAM}' and session_date between '${base}' and '${addDays(base, 21)}'`)
const S_EV = sql(`with x as (insert into practice_sessions(team_id, session_date, start_time, end_time, location) values ('${TEAM}', '${EV}', '18:00', '20:00', 'ブロック体育館') returning id) select id from x`)
const issued = await rpc('create_schedule_share_typed', { p_team_id: TEAM, p_dates: [...AV, EV], p_availability_dates: AV, p_event_ids: [S_EV], p_title: 'ブロック', p_deadline: null, p_display_type: 'block' })
const token = issued.data?.[0]?.token
// 保存済みの値: 行なし = '-'、hour_mask(null は 'null')、未定は末尾に U
const mask = (date) => sql(`select coalesce((select coalesce(hour_mask::text, 'null') || case when undecided then 'U' else '' end from player_availability where player_id = '${P1}' and date = '${date}'), '-')`)

const envDir = mkdtempSync(path.join(tmpdir(), 'share-blocks-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${ANON}\n`)
const vite = await createServer({ envDir, logLevel: 'error', server: { port: PORT, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } } })
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }) : null)
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && window.scrollX === 0)

async function openShared(width = 390, t = token, ready = 'availability-days') {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await ctx.addInitScript((k) => localStorage.setItem(k, 'test'), CONSENT_KEY)
  const page = await ctx.newPage()
  await page.goto(`http://localhost:${PORT}/s#${t}`)
  await page.getByTestId('shared-team').waitFor({ timeout: 30000 })
  const picker = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 20000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await picker.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByTestId(ready).waitFor({ timeout: 15000 })
  await sleep(500)
  return { ctx, page }
}
const day = (page, date) => page.locator(`[data-testid="availability-day"][data-date="${date}"]`)
const answerBtn = (page, date, key) => day(page, date).locator(`button[data-answer="${key}"]`)
const answerOf = (page, date) => day(page, date).getAttribute('data-answer')
const sheet = (page) => page.getByRole('dialog').filter({ hasText: 'AVAILABILITY' })
const submit = (page) => page.getByRole('button', { name: /スケジュールを提出する/ }).tap()
const completed = (page) => page.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました。' })

try {
  check('前提: 連続しない日付・カレンダーの週・出欠を含むリンクを発行できる', token?.length === 43, issued)

  // ===== 1. 発行画面 =====
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    await ctx.addInitScript((key) => localStorage.setItem(key, 'test'), CONSENT_KEY)
    await ctx.addInitScript(({ token: t, user }) => {
      localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: t, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
      localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
      localStorage.setItem('scheduleDemoOff', '1')
    }, { token: USER, user: U1 })
    const page = await ctx.newPage()
    await page.goto(`http://localhost:${PORT}/tests/schedule/live.html?team=${TEAM}&date=${D}&mode=team`)
    await page.getByRole('button', { name: 'スケジュールを共有' }).tap()
    const sh = page.getByRole('dialog').filter({ hasText: 'スケジュールを共有' })
    await sh.getByTestId('share-calendar').waitFor()
    // CONTENT は3日以上で折りたたむ(最初の2日)。選択中の日をすべて確かめるときは開いてから読む
    const expand = async () => {
      const t = sh.getByTestId('share-days-toggle')
      if ((await t.count()) > 0 && (await t.getAttribute('aria-expanded')) === 'false') await t.tap()
    }
    const selectedDays = async () => {
      await expand()
      return sh.getByTestId('share-day').evaluateAll((els) => els.map((e) => e.dataset.date))
    }
    const typeOn = async () => (await sh.getByTestId('share-types').locator('[aria-checked="true"]').getAttribute('data-testid'))?.replace('share-type-', '')
    const cell = (d) => sh.getByTestId('share-calendar').locator(`[data-date="${d}"]`)
    const monthLabel = () => sh.getByTestId('share-calendar-month').textContent()
    check('発行: SCHEDULE の共有ボタンから開くと日付は未選択', (await selectedDays()).length === 0 && (await sh.getByTestId('share-create').isDisabled()))
    check('TYPE: PERIOD と CONTENT の間に、ブロック形式・カレンダー形式(案内文・プレビューつき)。既定はブロック形式', await page.evaluate(() => {
      const titles = [...document.querySelectorAll('[role="dialog"] h3, [role="dialog"] p, [role="dialog"] span')].map((e) => e.textContent.trim())
      const i = (t) => titles.indexOf(t)
      return i('PERIOD') >= 0 && i('PERIOD') < i('TYPE') && i('TYPE') < i('CONTENT')
    }) && (await sh.getByTestId('share-type-block').textContent()).includes('短期間や単発の予定におすすめ') && (await sh.getByTestId('share-type-calendar').textContent()).includes('長期間のスケジュール調整におすすめ') && (await typeOn()) === 'block')
    check('TYPE: 2つの選択肢を横に並べ、縦に長くしない(高さ 160px 以下)', await sh.getByTestId('share-types').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length === 2 && el.getBoundingClientRect().height <= 160))
    await sh.getByTestId('share-type-calendar').tap()
    check('TYPE: 選び直すと選択中の表示(チェック)が移る', (await typeOn()) === 'calendar' && (await sh.getByTestId('share-type-calendar').locator('svg').count()) >= 1)
    check('発行: カレンダーの下に「今週」「来週」「来月」を横並びで表示', JSON.stringify(await sh.getByTestId('share-presets').locator('button').allTextContents()) === JSON.stringify(['今週', '来週', '来月']) && (await sh.getByTestId('share-presets').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)) === 3)
    await sh.getByTestId('share-preset-thisWeek').tap()
    const thisWeek = range(D, addDays(weekStart(D), 6))
    check('今週: 今日〜土曜日(今日を含み、過去の日を含めない)', JSON.stringify(await selectedDays()) === JSON.stringify(thisWeek), await selectedDays())
    const past = addDays(D, -1)
    if ((await cell(past).count()) > 0) {
      check('過去の日: 薄く表示し、押せない', await cell(past).isDisabled())
      await cell(past).tap({ force: true }).catch(() => {})
      check('過去の日: タップしても選ばれない', !(await selectedDays()).includes(past))
    }
    await sh.getByTestId('share-preset-nextWeek').tap()
    const nextWeek = range(addDays(weekStart(D), 7), addDays(weekStart(D), 13))
    check('来週: 翌週の日曜〜土曜で置き換える(月をまたぐ週も正しく選ぶ)', JSON.stringify(await selectedDays()) === JSON.stringify(nextWeek), await selectedDays())
    await sh.getByTestId('share-preset-nextMonth').tap()
    const nm = new Date(`${D}T00:00:00Z`)
    const nmStart = new Date(Date.UTC(nm.getUTCFullYear(), nm.getUTCMonth() + 1, 1)).toISOString().slice(0, 10)
    const nmEnd = new Date(Date.UTC(nm.getUTCFullYear(), nm.getUTCMonth() + 2, 0)).toISOString().slice(0, 10)
    check('来月: 翌月の1日〜末日で置き換え、翌月のカレンダーへ移る', JSON.stringify(await selectedDays()) === JSON.stringify(range(nmStart, nmEnd)) && (await monthLabel()).includes(`${Number(nmStart.slice(5, 7))}月`), { sel: (await selectedDays()).length, month: await monthLabel() })
    await cell(addDays(nmStart, 3)).tap()
    check('選択後も個別に解除できる', !(await selectedDays()).includes(addDays(nmStart, 3)))
    await cell(addDays(nmStart, 3)).tap()
    await sh.getByTestId('share-calendar-prev').tap()
    await cell(D).tap()
    await sh.getByTestId('share-calendar-next').tap()
    check('個別の追加・月を切り替えても選択を保持する', (await selectedDays()).includes(D) && (await selectedDays()).includes(addDays(nmStart, 3)) && (await selectedDays()).length === range(nmStart, nmEnd).length + 1)
    check('TYPE: 日付を変えても(期間ボタン・個別の選択)選んだ形式のまま(日数で自動に切り替えない)', (await typeOn()) === 'calendar')
    // CONTENT の折りたたみ
    const allCount = range(nmStart, nmEnd).length + 1
    await sh.getByTestId('share-days-toggle').tap() // 折りたたむ
    check('CONTENT: 3日以上は最初の2日だけを表示し「残り○日間を表示」', (await sh.getByTestId('share-day').count()) === 2 && (await sh.getByTestId('share-days-toggle').textContent()).trim() === `残り${allCount - 2}日間を表示`)
    check('CONTENT: 選んだ日数と内容の概要を表示する', (await sh.getByTestId('share-days-summary').textContent()).startsWith(`${allCount}日間`))
    await sh.getByTestId('share-days-toggle').tap()
    check('CONTENT: 開くとすべての日を表示し、「折りたたむ」で戻せる', (await sh.getByTestId('share-day').count()) === allCount && (await sh.getByTestId('share-days-toggle').textContent()).trim() === '折りたたむ')
    await sh.getByTestId('share-days-toggle').tap()
    check('発行画面: 横にはみ出さない(390px)', await noOverflow(page))
    await shot(page, 'blocks_01_発行_来月')
    // 折りたたんだまま発行: 表示していない日も発行に含め、選んだ表示形式を保存する
    await page.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { window.__shared = d } }))
    await sh.getByTestId('share-create').tap()
    await page.waitForFunction(() => !!window.__shared, null, { timeout: 15000 })
    const issuedRow = sql(`select cardinality(selected_dates) || ' ' || display_type from schedule_shares where team_id = '${TEAM}' order by created_at desc limit 1`)
    check('発行: 折りたたんで表示していない日も含めて発行し、表示形式(カレンダー形式)をリンクに保存する', issuedRow === `${allCount} calendar`, issuedRow)
    sql(`delete from schedule_shares where team_id = '${TEAM}' and created_at > now() - interval '5 minutes' and title = ''`)
    // 1日・2日は折りたたみのボタンを出さない
    await sh.getByTestId('share-clear-dates').tap()
    await sh.getByTestId('share-calendar-prev').tap()
    await cell(D).tap()
    check('CONTENT: 1日だけなら折りたたみのボタンを出さない', (await sh.getByTestId('share-day').count()) === 1 && (await sh.getByTestId('share-days-toggle').count()) === 0)
    await ctx.close()
  }

  // ===== 2. 共有リンク: 表示の形式 =====
  {
    const { ctx, page } = await openShared(390)
    const blockDates = await page.getByTestId('availability-day').evaluateAll((els) => els.map((e) => e.dataset.date))
    check('ブロック形式: 単一の日・連続した日・連続しない日のすべてを日付ごとのブロックで表示する', JSON.stringify(blockDates) === JSON.stringify(AV), blockDates)
    check('ブロック形式: カレンダー(週間グリッド)は出さない・選んでいない日のブロックもない', (await page.locator('[data-block]').count()) === 0 && (await day(page, WED2).count()) === 0)
    check('表示: 予定のある日は従来の予定別ブロック(出欠)のまま', (await page.locator(`#shared-event-${S_EV}`).count()) === 1 && (await page.locator(`#shared-event-${S_EV}`).getByRole('button', { name: 'A選手: 参加' }).count()) === 1)
    check('ブロック: 6種類の回答ボタン', JSON.stringify(await day(page, SINGLE).locator('button[data-answer]').evaluateAll((els) => els.map((e) => e.dataset.answer))) === JSON.stringify(['morning', 'afternoon', 'undecided', 'detail', 'allDay', 'unavailable']))
    check('スマートフォンの幅: 横にはみ出さない(390px)', await noOverflow(page))
    await shot(page, 'blocks_02_共有_ブロックとカレンダー')
    if (SHOTS) await page.getByTestId('availability-days').screenshot({ path: path.join(SHOTS, 'blocks_02b_日付ごとのブロック_390px.png') })

    // 6種類の回答
    const steps = [['morning', MORNING], ['afternoon', AFTERNOON], ['allDay', FULL], ['unavailable', 0], ['undecided', null]]
    const seen = []
    for (const [key] of steps) {
      await answerBtn(page, SINGLE, key).tap()
      seen.push(`${await answerOf(page, SINGLE)}:${await answerBtn(page, SINGLE, key).getAttribute('aria-pressed')}`)
    }
    check('回答: 午前のみOK・午後のみOK・終日OK・終日NG・未定を選ぶと、そのボタンが選択中になる', seen.join() === 'morning:true,afternoon:true,allDay:true,unavailable:true,undecided:true', seen)
    await answerBtn(page, SINGLE, 'morning').tap()
    check('回答: 午前のみOKの表示 = 0:00〜12:00', (await answerBtn(page, SINGLE, 'morning').textContent()).includes('0:00〜12:00') && (await answerBtn(page, SINGLE, 'afternoon').textContent()).includes('12:00〜22:00'))

    // 詳細な時間: 午前のみOKを引き継いで編集・確定
    await answerBtn(page, SINGLE, 'detail').tap()
    await sheet(page).waitFor()
    const fullBlocks = await sheet(page).getByRole('button', { name: /参加可能$/ }).count()
    check('詳細な時間: AVAILABILITY の画面(既存)を開き、選択中の午前のみOK(6ブロック)を引き継ぐ', fullBlocks === 6, fullBlocks)
    await sheet(page).getByRole('button', { name: '12:00〜14:00 未選択' }).tap()
    await page.keyboard.press('Escape')
    await sheet(page).waitFor({ state: 'detached' })
    check('詳細な時間: キャンセル(閉じる)では確定済みの内容を変えない(午前のみOKのまま)', (await answerOf(page, SINGLE)) === 'morning')
    await answerBtn(page, SINGLE, 'detail').tap()
    await sheet(page).getByRole('button', { name: '12:00〜14:00 未選択' }).tap()
    await sheet(page).getByRole('button', { name: '確定' }).tap()
    await sheet(page).waitFor({ state: 'detached' })
    check('詳細な時間: 確定で日付のブロックに反映(0:00〜14:00 を「詳細な時間」として表示)', (await answerOf(page, SINGLE)) === 'detail' && (await day(page, SINGLE).getByTestId('availability-day-status').textContent()) === '0:00〜14:00')
    await answerBtn(page, SINGLE, 'detail').tap()
    check('詳細な時間: 開き直すと確定した内容を復元(7ブロック)', (await sheet(page).getByRole('button', { name: /参加可能$/ }).count()) === 7)
    await page.keyboard.press('Escape')
    await sheet(page).waitFor({ state: 'detached' })

    // 複数の日付を独立して保持
    await answerBtn(page, NC1, 'afternoon').tap()
    await answerBtn(page, NC2, 'unavailable').tap()
    await answerBtn(page, C1, 'allDay').tap()
    check('複数の日付の入力を独立して保持する', (await answerOf(page, SINGLE)) === 'detail' && (await answerOf(page, NC1)) === 'afternoon' && (await answerOf(page, NC2)) === 'unavailable')
    check('確定・回答の選択だけではDBに書き込まない', AV.every((d) => mask(d) === '-'), AV.map(mask))

    // 提出 → 保存
    await submit(page)
    await completed(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('提出: 既存の「スケジュールを提出する」で保存し、完了する', (await completed(page).count()) === 1)
    check('提出: 保存した値(詳細 0〜14時 / 午後 12〜22時 / 終日NG 0 / 終日OK)・選んでいない日は書き込まない', mask(SINGLE) === String((1 << 14) - 1) && mask(NC1) === String(AFTERNOON) && mask(NC2) === '0' && mask(C1) === String(FULL) && mask(WED2) === '-', { SINGLE: mask(SINGLE), NC1: mask(NC1), NC2: mask(NC2), C1: mask(C1), WED2: mask(WED2) })
    // チーム全体の集計(SCHEDULE のチーム全体の表示)と同じ取得: 参加可能(0以外)・終日NG(0)
    const agg = await fetch(`${REST}/player_availability?select=date,hour_mask&player_id=eq.${P1}&date=in.(${NC1},${NC2})&hour_mask=not.is.null&order=date`, { headers: { authorization: `Bearer ${USER}` } }).then((r) => r.json())
    check('集計: チームのメンバーの取得(SCHEDULE のチーム全体)に、午後のみOK(参加可能)と終日NG(0)として反映される', JSON.stringify(agg) === JSON.stringify([{ date: NC1, hour_mask: AFTERNOON }, { date: NC2, hour_mask: 0 }]), agg)
    await ctx.close()
  }

  // ===== 3. 回答の変更(未定・終日NG)と保存失敗時の保持 =====
  {
    const { ctx, page } = await openShared(320)
    check('開き直し: 保存済みの回答を復元(詳細・午後・終日NG)', (await answerOf(page, SINGLE)) === 'detail' && (await answerOf(page, NC1)) === 'afternoon' && (await answerOf(page, NC2)) === 'unavailable')
    check('スマートフォンの幅: 横にはみ出さない(320px)', await noOverflow(page))
    await shot(page, 'blocks_03_共有_320px')
    if (SHOTS) await page.getByTestId('availability-days').screenshot({ path: path.join(SHOTS, 'blocks_03b_日付ごとのブロック_320px.png') })
    await answerBtn(page, SINGLE, 'undecided').tap()
    await answerBtn(page, NC1, 'unavailable').tap()
    // 保存の失敗: 通信を止めて提出 → 入力内容を失わない
    await page.route('**/rest/v1/rpc/save_shared_availability', (r) => r.abort())
    await submit(page)
    await page.getByRole('alert').waitFor({ timeout: 15000 }).catch(() => {})
    check('保存の失敗: 完了にせず、入力内容(未定・終日NG)を失わない', (await completed(page).count()) === 0 && (await answerOf(page, SINGLE)) === 'undecided' && (await answerOf(page, NC1)) === 'unavailable' && mask(NC1) === String(AFTERNOON))
    await page.unroute('**/rest/v1/rpc/save_shared_availability')
    await submit(page)
    await completed(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('未定への変更: 未定としてサーバーに保存し、以前の時間帯を残さない(hour_mask = null・undecided)・終日NGへの変更は 0', (await completed(page).count()) === 1 && mask(SINGLE) === 'nullU' && mask(NC1) === '0', { SINGLE: mask(SINGLE), NC1: mask(NC1) })
    const agg = await fetch(`${REST}/player_availability?select=date&player_id=eq.${P1}&date=eq.${SINGLE}&hour_mask=not.is.null`, { headers: { authorization: `Bearer ${USER}` } }).then((r) => r.json())
    check('未定: 時間帯の集計(hour_mask が null 以外)の取得に含まれない', Array.isArray(agg) && agg.length === 0, agg)
    await ctx.close()
  }

  // ===== 3b. 未定の再表示(別のブラウザ = 別端末)・回答の変更・未回答との区別 =====
  {
    const { ctx, page } = await openShared(390)
    check('未定: 再読み込み・別のブラウザで開いても未定と表示する(未回答と区別)', (await answerOf(page, SINGLE)) === 'undecided' && (await day(page, SINGLE).getByTestId('availability-day-status').textContent()) === '未定' && (await answerOf(page, C2)) === '')
    await answerBtn(page, SINGLE, 'morning').tap()
    await answerBtn(page, C2, 'undecided').tap()
    await submit(page)
    await completed(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('未定 → 参加可能(午前): 未定は外れる / 未回答 → 未定: 未定として保存', mask(SINGLE) === String(MORNING) && mask(C2) === 'nullU', { SINGLE: mask(SINGLE), C2: mask(C2) })
    await ctx.close()
  }
  {
    const { ctx, page } = await openShared(390)
    await answerBtn(page, C2, 'undecided').tap() // 選択中の未定をもう一度押す = 未回答に戻す
    await answerBtn(page, NC1, 'undecided').tap()
    await submit(page)
    await completed(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('未定 → 未回答(取り消し): 未定を外し、未回答として保存する(未定と区別)・終日NG → 未定', ['null', '-'].includes(mask(C2)) && mask(NC1) === 'nullU', { C2: mask(C2), NC1: mask(NC1) })
    await ctx.close()
  }

  // ===== 3c. カレンダー形式・表示形式のないリンク(048 の前に発行)=====
  {
    // 単一の日(1週目)・連続しない日(3週目の月・水)と、月をまたぐ日
    const nextMonthDay = (() => { const t = new Date(`${base}T00:00:00Z`); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 2, 2)).toISOString().slice(0, 10) })()
    const CAL = [SINGLE, NC1, NC2]
    const cal = await rpc('create_schedule_share_typed', { p_team_id: TEAM, p_dates: CAL, p_availability_dates: CAL, p_event_ids: null, p_title: 'ブロック', p_deadline: null, p_display_type: 'calendar' })
    const legacy = await rpc('create_schedule_share_dates', { p_team_id: TEAM, p_dates: [SINGLE, nextMonthDay], p_availability_dates: [SINGLE, nextMonthDay], p_event_ids: null, p_title: 'ブロック', p_deadline: null })
    {
      const { ctx, page } = await openShared(390, cal.data?.[0]?.token, 'week-grid')
      check('カレンダー形式: 単一の日・連続しない日もカレンダーで表示する(日付ごとのブロックは出さない)', (await page.getByTestId('availability-day').count()) === 0 && (await page.locator(`[data-block="${SINGLE}|9"]`).count()) === 1)
      check('カレンダー形式: 選んでいない日は入力できない(同じ週の日)', await page.locator(`[data-block="${addDays(SINGLE, 1)}|9"]`).isDisabled())
      await page.getByRole('button', { name: '次の週' }).tap().catch(() => {})
      await page.locator(`[data-block="${NC1}|9"]`).waitFor({ timeout: 5000 }).catch(() => {})
      check('カレンダー形式: 日付のある週へ移れる(日付のない2週目は出さない)', (await page.locator(`[data-block="${NC1}|9"]`).count()) === 1 && !(await page.locator(`[data-block="${NC1}|9"]`).isDisabled()) && (await page.locator(`[data-block="${addDays(NC1, 1)}|9"]`).isDisabled()))
      check('カレンダー形式: 横にはみ出さない(390px)', await noOverflow(page))
      await shot(page, 'blocks_04_カレンダー形式')
      await ctx.close()
    }
    {
      const { ctx, page } = await openShared(390, legacy.data?.[0]?.token, 'week-grid')
      check('048 の前に発行したリンク(表示形式なし): 従来どおりカレンダー', (await page.getByTestId('availability-day').count()) === 0 && (await page.locator(`[data-block="${SINGLE}|9"]`).count()) === 1)
      await page.getByRole('button', { name: '次の週' }).tap().catch(() => {})
      await page.locator(`[data-block="${nextMonthDay}|9"]`).waitFor({ timeout: 5000 }).catch(() => {})
      check('複数月: 月をまたいだ日付の週へ移れる(入力できる)', (await page.locator(`[data-block="${nextMonthDay}|9"]`).count()) === 1 && !(await page.locator(`[data-block="${nextMonthDay}|9"]`).isDisabled()))
      await ctx.close()
    }
  }

  // ===== 4. 共有範囲外の日 =====
  {
    const gap = await rpc('save_shared_availability', { p_token: token, p_player_id: P1, p_changes: [{ date: WED2, hour_mask: FULL }] }, ANON)
    check('範囲外: カレンダーに表示される選んでいない日(同じ週)への保存は書き込まれない', gap.data?.status === 'out_of_scope' && mask(WED2) === '-', gap.data)
    const outside = await rpc('save_shared_availability', { p_token: token, p_player_id: P1, p_changes: [{ date: addDays(base, 30), hour_mask: FULL }] }, ANON)
    check('範囲外: 共有期間外の日への保存は拒否', outside.data?.status !== 'ok' && mask(addDays(base, 30)) === '-', outside.data)
    const mixed = await rpc('save_shared_availability', { p_token: token, p_player_id: P1, p_changes: [{ date: NC2, hour_mask: MORNING }, { date: addDays(base, 16), hour_mask: FULL }] }, ANON)
    check('範囲外: 選んだ日と選んでいない日を混ぜても、選んでいない日は書き込まない(047 のまま)', mixed.data?.status === 'ok' && mask(NC2) === String(MORNING) && mask(addDays(base, 16)) === '-', { mixed: mixed.data, nc2: mask(NC2) })
  }
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.stack ?? e).slice(0, 800))
} finally {
  await browser.close()
  await vite.close()
  sql(`delete from player_availability where team_id = '${TEAM}' and date between '${base}' and '${addDays(base, 31)}'`)
  sql(`delete from event_attendance where event_id = '${S_EV}'`)
  sql(`delete from practice_sessions where id = '${S_EV}'`)
  sql(`delete from schedule_shares where title = 'ブロック'`)
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0)
