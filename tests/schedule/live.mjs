// 参加可能時間(2時間ブロック)と出欠の入力の、即時反映・連続操作・座標でのタップ判定・提出(入力中は保存せず、
// 「スケジュールを提出する」で保存)・提出時の通信の遅延/失敗/順番の入れ替わり・取り直しとの競合を、
// 実際のSCHEDULE画面とローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh
//   実行: node tests/schedule/live.mjs
import http from 'node:http'
import { mkdtempSync, writeFileSync } from 'node:fs'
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
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const U1 = '00000000-0000-0000-0000-0000000000a1'
const P1 = 'aaaaaaaa-0000-0000-0000-0000000000a1' // A選手
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const p = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`
}
const SERVICE = jwt({ role: 'service_role' })
const USER = jwt({ role: 'authenticated', sub: U1, aud: 'authenticated' })
const rest = async (p, init = {}) => {
  const r = await fetch(REST + p, { ...init, headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json', prefer: 'return=representation', ...(init.headers ?? {}) } })
  const text = await r.text()
  return { status: r.status, data: text ? JSON.parse(text) : null }
}
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const bits = (...h) => h.reduce((m, x) => m | (1 << x), 0)
const FULL = (1 << 24) - 1

// --- 通信を操作できる中継(ブラウザ → この中継 → PostgREST) ---
const ctl = { writeDelays: [], failWrites: 0, failPermanent: 0, getDelays: [], writes: [] }
const isWrite = (req) => req.method !== 'GET' && /player_availability|event_attendance/.test(req.url)
const isScheduleGet = (req) => req.method === 'GET' && /player_availability|event_attendance/.test(req.url)
const proxy = http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = Buffer.concat(chunks)
  let delay = 0
  if (isWrite(req)) {
    delay = ctl.writeDelays.length ? ctl.writeDelays.shift() : 0
    ctl.writes.push({ url: req.url, body: body.toString() })
    if (ctl.failPermanent > 0) {
      // 送り直しても通らない失敗(権限エラー)
      ctl.failPermanent--
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: '42501', message: 'テスト用の権限エラー' }))
      return
    }
    if (ctl.failWrites > 0) {
      ctl.failWrites--
      await sleep(delay)
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ message: 'テスト用の失敗' }))
      return
    }
  } else if (isScheduleGet(req)) {
    delay = ctl.getDelays.length ? ctl.getDelays.shift() : 0
  }
  // 保存は、遅延させてからDBへ送る(遅い保存が後からDBに届く=保存の順番が入れ替わる)。
  // 取得は、DBから先に取り、応答だけを遅らせる(遅延の前の古い値が後から届く)
  const headers = { ...req.headers }
  delete headers.host
  if (isWrite(req)) await sleep(delay)
  const upstream = await fetch(REST + req.url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body })
  const text = await upstream.text()
  if (!isWrite(req)) await sleep(delay)
  const out = {}
  upstream.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding'].includes(k)) out[k] = v })
  res.writeHead(upstream.status, out)
  res.end(text)
})
await new Promise((r) => proxy.listen(5398, r))

// --- テスト用データ ---
const today = new Date()
const D = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
await rest('/team_feature_grants', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, feature_key: 'schedule', grant_type: 'developer', reason: '入力テスト' }]) })
await rest(`/player_availability?team_id=eq.${TEAM}`, { method: 'DELETE' })
await rest(`/event_attendance?team_id=eq.${TEAM}`, { method: 'DELETE' })
await rest(`/games?team_id=eq.${TEAM}&opponent_name=like.live*`, { method: 'DELETE' })
const game = (await rest('/games', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, game_type: 'practice', opponent_name: 'live練習', game_date: D, status: 'scheduled', start_time: '06:00', end_time: '07:00' }]) })).data[0]
const dbMask = async () => (await rest(`/player_availability?select=hour_mask&player_id=eq.${P1}&date=eq.${D}`)).data[0]?.hour_mask ?? null
// スクリメージは同じ日の練習(親)にまとまる(DBのトリガー)。出欠・予定は練習単位なので、練習の時刻を設定する
const sessionId = game.practice_session_id
await rest(`/practice_sessions?id=eq.${sessionId}`, { method: 'PATCH', body: JSON.stringify({ start_time: '06:00', end_time: '07:00', location: null }) })
// 初期データの今日の大会(時刻未定。041 の適用後)は終日の予定として今日の列全体を覆うため(入力できない)、このテストで使わない時間帯の大会にする
// (041 の適用前のDBでは列がないため 400 になる。その場合は何もしない)
await rest(`/tournaments?team_id=eq.${TEAM}&game_date=eq.${D}&start_time=is.null&end_time=is.null`, { method: 'PATCH', body: JSON.stringify({ start_time: '22:00', end_time: '23:00' }) }).catch(() => {})
const dbResponse = async () => (await rest(`/event_attendance?select=response&event_kind=eq.practice&event_id=eq.${sessionId}&player_id=eq.${P1}`)).data[0]?.response ?? null

const envDir = mkdtempSync(path.join(tmpdir(), 'live-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:5313\nVITE_SUPABASE_ANON_KEY=${USER}\n`)
const vite = await createServer({
  envDir,
  logLevel: 'error',
  server: { port: 5313, strictPort: true, proxy: { '/rest/v1': { target: 'http://127.0.0.1:5398', rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const URL_ = `http://localhost:5313/tests/schedule/live.html?team=${TEAM}&date=${D}`

async function openDevice() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  // ログイン済みのセッション(ローカル用の署名)・入力するメンバー・お知らせ既読を入れてから開く
  await ctx.addInitScript(seedConsent, CONSENT_KEY)
  await ctx.addInitScript(({ token, user, team, player }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem(`scheduleMember:${team}`, player)
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
    localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1, team: TEAM, player: P1 })
  const page = await ctx.newPage()
  await page.goto(URL_)
  await pickMember(page)
  return page
}
// 入力するメンバーは端末に記憶しないため、開くたびに「WHO ARE YOU?」で選ぶ
async function pickMember(page) {
  const picker = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 20000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await picker.waitFor({ state: 'hidden', timeout: 10000 })
  await page.locator(`[data-block="${D}|9"]`).waitFor({ timeout: 20000 })
}
// ブロックの表示の変化を記録する(ちらつきの検出用)
const record = (page, sel) => page.evaluate((s) => {
  window.__log = []
  const el = document.querySelector(s)
  const push = () => window.__log.push(document.querySelector(s)?.getAttribute('aria-pressed'))
  push()
  window.__obs?.disconnect()
  window.__obs = new MutationObserver(push)
  window.__obs.observe(el.parentElement.parentElement, { attributes: true, subtree: true, attributeFilter: ['aria-pressed'] })
}, sel)
const logOf = (page) => page.evaluate(() => window.__log.filter((v, i, a) => i === 0 || v !== a[i - 1]))
const pressed = async (page, b) => (await page.locator(`[data-block="${D}|${b}"]`).getAttribute('aria-pressed')) === 'true'
// 提出して、完了のポップアップの「こちら」でPRACTICEへ戻る(検証用のページではSCHEDULEに戻る。入力中は保存されない)
const leaveDone = async (page) => {
  const before = await page.evaluate(() => window.__practiceVisits ?? 0)
  await page.getByRole('button', { name: '自動的に戻らない場合はこちらをタップ' }).tap()
  await page.waitForFunction((n) => (window.__practiceVisits ?? 0) > n, before, { timeout: 5000 })
  // SCHEDULEを開き直すと、入力する選手はもう一度「WHO ARE YOU?」で選ぶ
  await pickMember(page)
}
const submitButton = (page) => page.getByRole('button', { name: /スケジュールを提出する|提出しています/ })
const saved = async (page) => {
  await submitButton(page).tap()
  const done = page.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました' })
  await done.waitFor({ timeout: 15000 })
  await leaveDone(page)
}
const visible = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const block = (page, b) => page.locator(`[data-block="${D}|${b}"]`)

try {
  const a = await openDevice()

  // 0. 座標を指定したタッチ操作(DOM要素の指定ではなく、指が触れた位置で判定されること)
  // ブロックの縦の位置は日の列の中での位置で比べる(日付の見出しの高さは、時刻未定の予定の表示などで変わるため)。
  // 終日ボタンは日付の見出し(スクロールしても上に固定)の中にあるため、縦の位置は比べない
  const rects = () => a.evaluate((iso) => [...document.querySelectorAll(`[data-block^="${iso}|"], [data-allday="${iso}"]`)].map((el) => { const g = document.querySelector('[data-testid="week-grid"]').getBoundingClientRect(); const c = el.parentElement.getBoundingClientRect(); const r = el.getBoundingClientRect(); return [r.x - g.x, el.dataset.block ? r.y - c.y : 'sticky', r.width, r.height].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)).join(',') }), D)
  // 横の隣の列(同じ週の前後の日)
  const nb = await a.evaluate((iso) => { const cols = [...document.querySelectorAll('[data-block$="|8"]')].map((el) => el.dataset.block.split('|')[0]); const i = cols.indexOf(iso); return cols[i + 1] ?? cols[i - 1] }, D)
  // この画面はbodyが縦スクロールする。測る前に、対象のブロックを画面の中央付近へ動かす(画面外の座標をタップしないように)
  const box = async (date, b) => {
    await a.evaluate((s) => { const el = document.querySelector(s); const r = el.getBoundingClientRect(); if (r.top < 200 || r.bottom > innerHeight - 150) el.scrollIntoView({ block: 'center' }) }, `[data-block="${date}|${b}"]`)
    return a.locator(`[data-block="${date}|${b}"]`).boundingBox()
  }
  const isOn = async (date, b) => (await a.locator(`[data-block="${date}|${b}"]`).getAttribute('aria-pressed')) === 'true'
  const before0 = await rects()
  const geo = await a.evaluate((iso) => {
    const out = []
    for (let b = 0; b < 11; b++) {
      const r1 = document.querySelector(`[data-block="${iso}|${b}"]`).getBoundingClientRect()
      const r2 = document.querySelector(`[data-block="${iso}|${b + 1}"]`).getBoundingClientRect()
      out.push(Math.abs(r1.bottom - r2.top) < 0.01)
    }
    return { contiguous: out.every(Boolean), touchAction: getComputedStyle(document.querySelector(`[data-block="${iso}|8"]`)).touchAction }
  }, D)
  check('ブロックの判定領域: 上下の隣のブロックと隙間・重なりなく接している', geo.contiguous, geo)
  check('ブロックはダブルタップでの拡大の判定対象外(touch-action: manipulation)', geo.touchAction === 'manipulation', geo)
  {
    const r8 = await box(D, 8)
    const edge = r8.y + r8.height // 16〜18時と18〜20時の境界
    const hit = await a.evaluate(({ x, y1, y2 }) => [y1, y2].map((y) => document.elementFromPoint(x, y)?.closest('[data-block]')?.dataset.block), { x: r8.x + r8.width / 2, y1: edge - 1, y2: edge + 1 })
    check('境界の1px上は上のブロック、1px下は下のブロックとして判定される', hit[0] === `${D}|8` && hit[1] === `${D}|9`, hit)
    // 中央をタップした直後に、下の隣のブロックの「近い側」(境界から3px)をタップ
    await a.touchscreen.tap(r8.x + r8.width / 2, r8.y + r8.height / 2)
    await a.touchscreen.tap(r8.x + r8.width / 2, edge + 3)
    check('座標タップ: 中央 → 下の隣の境界付近を続けて押すと、2つとも選択される(最初のブロックが解除されない)', (await isOn(D, 8)) && (await isOn(D, 9)), [await isOn(D, 8), await isOn(D, 9)])
    // 下のブロックの中央 → 上の隣の境界付近(解除)
    const r9 = await box(D, 9)
    await a.touchscreen.tap(r9.x + r9.width / 2, r9.y + r9.height / 2)
    await a.touchscreen.tap(r9.x + r9.width / 2, r9.y - 3)
    check('座標タップ: 下 → 上の隣の境界付近を続けて押すと、2つとも解除される', !(await isOn(D, 8)) && !(await isOn(D, 9)), [await isOn(D, 8), await isOn(D, 9)])
    // 横の隣の列の境界付近
    const left = (await box(D, 8)).x < (await box(nb, 8)).x
    await a.touchscreen.tap(r8.x + r8.width / 2, r8.y + r8.height / 2)
    const rn = await box(nb, 8)
    await a.touchscreen.tap(left ? rn.x + 2 : rn.x + rn.width - 2, rn.y + rn.height / 2)
    check('座標タップ: 横の隣の列の境界付近を続けて押すと、2つとも選択される', (await isOn(D, 8)) && (await isOn(nb, 8)), [await isOn(D, 8), await isOn(nb, 8)])
    // 上下左右の隣を、境界付近で高速に連続操作
    const seq = [[D, 7, 'bottom'], [D, 8, 'top'], [nb, 8, 'center'], [nb, 9, 'top'], [D, 9, 'top'], [D, 10, 'top']]
    for (const [date, b, where] of seq) {
      const r = await box(date, b)
      const y = where === 'top' ? r.y + 3 : where === 'bottom' ? r.y + r.height - 3 : r.y + r.height / 2
      await a.touchscreen.tap(r.x + r.width / 2, y)
    }
    // D: 7 選択, 8 解除, 9 選択, 10 選択 / nb: 8 解除, 9 選択
    const after = [await isOn(D, 7), await isOn(D, 8), await isOn(D, 9), await isOn(D, 10), await isOn(nb, 8), await isOn(nb, 9)]
    check('座標タップ: 上下左右の隣を境界付近で高速に連続操作しても、押した位置のブロックだけが切り替わる', JSON.stringify(after) === JSON.stringify([true, false, true, true, false, true]), after)
    await saved(a); await sleep(300)
    check('座標タップの連続操作: DBも一致', (await dbMask()) === bits(14, 15, 18, 19, 20, 21), await dbMask())
    { const after0 = await rects(); check('選択の前後で、ブロック・終日ボタンの位置と大きさが変わらない', JSON.stringify(after0) === JSON.stringify(before0), after0.map((r, i) => (r === before0[i] ? null : [i, before0[i], r])).filter(Boolean).slice(0, 5)) }
    // ブロックの上から始めたスクロール操作では、ブロックは切り替わらない
    const r6 = await box(D, 11)
    const cdp = await a.context().newCDPSession(a)
    const pressedCount = () => a.locator('[data-block][aria-pressed="true"]').count()
    const n0 = await pressedCount()
    await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(r6.x + r6.width / 2), y: Math.round(r6.y + r6.height / 2), yDistance: (await a.evaluate(() => document.body.scrollTop)) > 200 ? 150 : -150, gestureSourceType: 'touch', speed: 800 })
    await sleep(300)
    const moved = Math.abs((await a.locator(`[data-block="${D}|11"]`).boundingBox()).y - r6.y) > 20
    check('ブロックの上から始めたスクロールで、ブロックが切り替わらない(スクロールはできる)', (await pressedCount()) === n0 && moved, { n0, n: await pressedCount(), moved })
    // 元に戻す(この日は未入力、隣の日も未入力)
    for (const [date, b] of [[D, 7], [D, 9], [D, 10], [nb, 9]]) await a.locator(`[data-block="${date}|${b}"]`).tap()
    await saved(a); await sleep(300)
    check('座標タップのテストの後片付け: この日・隣の日とも未入力', (await dbMask()) === null && (await rest(`/player_availability?select=hour_mask&player_id=eq.${P1}&date=eq.${nb}`)).data[0]?.hour_mask == null)
    await a.evaluate(() => document.body.scrollTo(0, 0))
  }

  // 1. 選択 → 解除(タップした瞬間に反映、途中で元に戻らない)
  // 提出完了後はPRACTICEへ戻り(検証用のページではSCHEDULEを開き直す)画面が作り直されるため、表示の記録は提出ごとに取り直す
  await record(a, `[data-block="${D}|9"]`)
  await block(a, 9).tap()
  check('選択: タップした瞬間に表示される', await pressed(a, 9))
  await submitButton(a).tap()
  await a.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました' }).waitFor({ timeout: 15000 })
  await sleep(500)
  const log1 = await logOf(a)
  await leaveDone(a)
  await record(a, `[data-block="${D}|9"]`)
  await block(a, 9).tap()
  check('解除: タップした瞬間に消える', !(await pressed(a, 9)))
  await submitButton(a).tap()
  await a.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました' }).waitFor({ timeout: 15000 })
  await sleep(500)
  const log2 = await logOf(a)
  await leaveDone(a)
  check('選択 → 解除: 表示は false→true、true→false の1回ずつだけ(提出中に消えて再び現れるちらつきがない)', JSON.stringify(log1) === JSON.stringify(['false', 'true']) && JSON.stringify(log2) === JSON.stringify(['true', 'false']), { log1, log2 })
  check('選択 → 解除: DBも未入力', (await dbMask()) === null, await dbMask())

  // 2. 選択 → 解除 → 再選択を連続で
  await record(a, `[data-block="${D}|9"]`)
  await block(a, 9).tap(); await block(a, 9).tap(); await block(a, 9).tap()
  await saved(a); await sleep(500)
  check('選択 → 解除 → 再選択の連続操作: 最後の状態(選択)になり、DBも同じ', (await pressed(a, 9)) && (await dbMask()) === bits(18, 19), { db: await dbMask() })
  check('連続操作の後に表示が揺り戻らない', (await logOf(a)).at(-1) === 'true' && (await logOf(a)).length === 4, await logOf(a))

  // 3. 複数ブロックの高速連続入力
  for (const b of [3, 4, 5, 6, 7]) await block(a, b).tap()
  await saved(a); await sleep(300)
  check('複数ブロックの高速連続入力: すべて反映され、DBも一致', (await dbMask()) === bits(6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19) && (await Promise.all([3, 4, 5, 6, 7, 9].map((b) => pressed(a, b)))).every(Boolean), await dbMask())

  // 4. 入力中は保存しない。提出が遅くても二重送信しない(提出中はボタンを押せない)
  ctl.writes = []
  ctl.writeDelays = [2000]
  await record(a, `[data-block="${D}|0"]`)
  await block(a, 0).tap()
  await block(a, 1).tap()
  check('入力中: 押した瞬間に表示され、DBへの保存の通信はしない', (await pressed(a, 0)) && (await pressed(a, 1)) && ctl.writes.length === 0, ctl.writes.length)
  check('入力中: 未提出の件数を表示する', (await a.getByTestId('submit-status').textContent()).includes('未提出の変更が1件'))
  await submitButton(a).tap()
  await sleep(300)
  check('提出中: ボタンは「提出しています...」で押せない(二重送信しない)', (await submitButton(a).isDisabled()) && (await submitButton(a).textContent()).includes('提出しています'))
  await submitButton(a).tap({ force: true }).catch(() => {})
  const done4 = a.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました' })
  await done4.waitFor({ timeout: 15000 })
  await sleep(500)
  check('提出: 1回だけ保存し、表示が揺り戻らない', ctl.writes.length === 1 && JSON.stringify(await logOf(a)) === JSON.stringify(['false', 'true']), { writes: ctl.writes.length, log: await logOf(a) })
  check('提出: DBも一致', ((await dbMask()) & bits(0, 1, 2, 3)) === bits(0, 1, 2, 3), await dbMask())
  await leaveDone(a)
  check('提出完了: 「こちら」でPRACTICEへ戻る', true)

  // 5. 提出中に定期的な取り直し(画面復帰)が走り、保存前の古い値が返っても上書きされない
  ctl.writeDelays = [2500]
  await record(a, `[data-block="${D}|11"]`)
  await block(a, 11).tap()
  await submitButton(a).tap()
  await sleep(900) // 保存の送信が始まってから
  await visible(a) // 取り直し(保存前の値を返す)
  await a.getByRole('dialog').filter({ hasText: 'スケジュールを提出しました' }).waitFor({ timeout: 15000 })
  await sleep(800)
  check('提出中の取り直し: 古い値で表示が戻らない', JSON.stringify(await logOf(a)) === JSON.stringify(['false', 'true']), await logOf(a))
  await leaveDone(a)

  // 6. 応答の順番の入れ替わり: 提出より前に始めた取得(遅い)が、提出の後に古い値を返す
  ctl.getDelays = [3000, 3000]
  await record(a, `[data-block="${D}|10"]`)
  await visible(a) // 遅い取得を開始(この時点の値=10番ブロックは未選択)
  await sleep(200)
  await block(a, 10).tap()
  await saved(a); await sleep(3500) // 遅い取得の結果が届くのを待つ
  check('応答の順番の入れ替わり: 先に始めた取得の古い結果で、提出した値が消えない', (await pressed(a, 10)) && JSON.stringify(await logOf(a)) === JSON.stringify(['false', 'true']), await logOf(a))
  ctl.getDelays = []

  // 7. 終日ボタン: 未回答 → 終日OK → 終日NG → 未回答(一部入力済みの日は最初のタップで終日OK)
  const allDayBtn = a.locator(`[data-allday="${D}"]`)
  const dayState = () => allDayBtn.getAttribute('data-state')
  const states = [await dayState()]
  await allDayBtn.tap(); states.push(await dayState()) // 一部 → 終日OK
  check('終日: 一部入力済みの日は、最初のタップで終日OK(12ブロックとも選択)', states.join() === 'partial,allDay' && (await a.locator(`[data-block^="${D}|"][aria-pressed="true"]`).count()) === 12, states)
  await allDayBtn.tap(); states.push(await dayState())
  check('終日: 終日OK → 終日NG(全ブロック未選択・「終日NG」)', (await dayState()) === 'unavailable' && (await allDayBtn.textContent()).includes('終日NG') && (await a.locator(`[data-block^="${D}|"][aria-pressed="true"]`).count()) === 0)
  await saved(a)
  check('終日NG: DBは 0(未回答の null と区別する)', (await dbMask()) === 0, await dbMask())
  await allDayBtn.tap(); states.push(await dayState())
  await saved(a)
  check('終日: 終日NG → 未回答(DBも未入力)', (await dayState()) === 'unset' && (await dbMask()) === null, [await dayState(), await dbMask()])
  // 高速連続タップ: 押した回数分だけ進む(5回: 未回答→OK→NG→未回答→OK→NG)
  for (let i = 0; i < 5; i++) await allDayBtn.tap()
  check('終日ボタンの高速連続タップ: 押した回数分だけ切り替わる', (await dayState()) === 'unavailable', await dayState())
  await allDayBtn.tap(); await allDayBtn.tap() // → 未回答 → 終日OK
  await block(a, 6).tap() // 12-14時を解除
  await saved(a); await sleep(300)
  check('終日OKの直後の個別ブロックの解除: 最後の操作どおりで、DBも一致', (await dbMask()) === (FULL & ~bits(12, 13)) && !(await pressed(a, 6)) && (await dayState()) === 'partial', await dbMask())
  await allDayBtn.tap() // 一部 → 終日OK
  await block(a, 0).tap() // 0-2時を解除
  await saved(a); await sleep(300)

  // 8. 提出の失敗: エラーを表示し、入力内容を残して再提出できる(一時的な失敗・権限エラーとも)
  for (const kind of ['failWrites', 'failPermanent']) {
    const before8 = await dbMask()
    ctl[kind] = 1
    await block(a, 4).tap() // 8〜10時を切り替え
    await submitButton(a).tap()
    await a.getByRole('alert').waitFor({ timeout: 10000 })
    await sleep(300)
    check(`提出の失敗(${kind === 'failWrites' ? '一時的' : '権限エラー'}): 完了にせず、入力内容を残し、DBは変わらない`, (await a.getByRole('alert').textContent()).includes('保存できませんでした') && (await a.getByTestId('submit-status').textContent()).includes('未提出の変更が1件') && (await dbMask()) === before8, { db: await dbMask() })
    await saved(a)
    check(`提出の失敗(${kind === 'failWrites' ? '一時的' : '権限エラー'}) → 再提出: 保存される`, (await dbMask()) === (before8 ^ bits(8, 9)), await dbMask())
  }

  // 9. 再読み込み後もDBと一致(メンバーは選び直す)
  await a.reload()
  await pickMember(a)
  await sleep(800)
  check('再読み込み後: 表示がDBと一致する', (await a.locator(`[data-block^="${D}|"][aria-pressed="true"]`).count()) === 11)

  // 10. 複数端末: もう一方の端末で提出した変更が、画面復帰で反映される
  const b = await openDevice()
  await block(b, 5).tap()
  await saved(b)
  await visible(a)
  await a.waitForFunction((s) => document.querySelector(s)?.getAttribute('aria-pressed') === 'false', `[data-block="${D}|5"]`, { timeout: 10000 })
  check('複数端末: もう一方の端末で提出した変更が反映される', !(await pressed(a, 5)) && (await dbMask()) === (FULL & ~bits(0, 1, 10, 11)))

  // ===== 出欠(参加・未定・不参加): 押した回答はその場で表示し、提出で保存する =====
  const openSheet = async () => {
    await a.getByRole('button', { name: /練習 06:00〜07:00/ }).tap()
    await a.getByRole('dialog').getByTestId('event-sheet-member').waitFor()
  }
  const closeSheet = async () => {
    await a.keyboard.press('Escape')
    await a.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 })
  }
  const btn = (label) => a.getByRole('dialog').getByRole('button', { name: `A選手: ${label}` })
  await openSheet()
  ctl.writes = []
  await btn('参加').tap(); await btn('未定').tap(); await btn('不参加').tap()
  check('出欠: 押した瞬間に最後の回答(不参加)が表示され、保存の通信はしない', (await btn('不参加').getAttribute('aria-pressed')) === 'true' && ctl.writes.length === 0 && (await dbResponse()) === null)
  check('出欠: 未提出であることを表示する', (await a.getByTestId('event-unsubmitted').count()) === 1)
  await closeSheet()
  await saved(a)
  check('出欠: 提出でDBに保存する(最後の回答=不参加)', (await dbResponse()) === 'no' && ctl.writes.length === 1, { db: await dbResponse(), writes: ctl.writes.length })
  // 提出の失敗: 入力内容(参加)を残し、DBは不参加のまま
  await openSheet()
  await btn('参加').tap()
  await closeSheet()
  ctl.failWrites = 1
  await submitButton(a).tap()
  await a.getByRole('alert').waitFor({ timeout: 10000 })
  await openSheet()
  check('出欠の提出の失敗: 入力した回答(参加)を残し、DBは不参加のまま', (await btn('参加').getAttribute('aria-pressed')) === 'true' && (await dbResponse()) === 'no')
  await closeSheet()
  // 予定の変更: 別の端末で場所が変わった後に、古い内容のまま提出すると保存せず、予定を取り直す
  await rest(`/practice_sessions?id=eq.${sessionId}`, { method: 'PATCH', body: JSON.stringify({ location: '変更後の体育館' }) })
  await submitButton(a).tap()
  await a.getByRole('alert').filter({ hasText: '日時・場所が変更されていた' }).waitFor({ timeout: 10000 })
  check('出欠: 予定の変更後の古い回答は保存せず(DBは不参加のまま)、理由を表示する', (await dbResponse()) === 'no')
  await openSheet()
  const refreshed = await a.getByRole('dialog').getByText('変更後の体育館').first().waitFor({ timeout: 10000 }).then(() => true, () => false)
  check('出欠: 予定を自動で取り直し、最新の場所を表示する', refreshed)
  await btn('参加').tap()
  await closeSheet()
  await saved(a)
  check('出欠: 最新の予定で回答し直して提出すると保存される', (await dbResponse()) === 'yes', await dbResponse())
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 500))
} finally {
  await browser.close()
  await vite.close()
  proxy.close()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)
