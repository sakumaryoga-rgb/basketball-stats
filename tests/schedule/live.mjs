// 参加可能時間(2時間ブロック)と出欠の入力の、即時反映・連続操作・通信の遅延/失敗/順番の入れ替わり・定期的な取り直しとの競合を、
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
  await ctx.addInitScript(({ token, user, team, player }) => {
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    localStorage.setItem(`scheduleMember:${team}`, player)
    localStorage.setItem('scheduleDataNoticeSeen:v2', '1')
    localStorage.setItem('scheduleDemoOff', '1')
  }, { token: USER, user: U1, team: TEAM, player: P1 })
  const page = await ctx.newPage()
  await page.goto(URL_)
  // 入力するメンバーは端末に記憶しないため、毎回「WHO ARE YOU?」で選ぶ
  const picker = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
  await picker.waitFor({ timeout: 20000 })
  await picker.getByText('A選手', { exact: true }).tap()
  await picker.waitFor({ state: 'hidden', timeout: 10000 })
  await page.locator(`[data-block="${D}|9"]`).waitFor({ timeout: 20000 })
  return page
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
const saved = (page) => page.getByText('保存済み').waitFor({ timeout: 15000 })
const visible = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const block = (page, b) => page.locator(`[data-block="${D}|${b}"]`)

try {
  const a = await openDevice()

  // 0. 座標を指定したタッチ操作(DOM要素の指定ではなく、指が触れた位置で判定されること)
  // ブロックの縦の位置は日の列の中での位置で比べる(日付の見出しの高さは、時刻未定の予定の表示などで変わるため)。
  // 終日ボタンは日付の見出し(スクロールしても上に固定)の中にあるため、縦の位置は比べない
  const rects = () => a.evaluate((iso) => [...document.querySelectorAll(`[data-block^="${iso}|"], button[aria-label$="を終日参加可能にする"]`)].map((el) => { const g = document.querySelector('[data-testid="week-grid"]').getBoundingClientRect(); const c = el.parentElement.getBoundingClientRect(); const r = el.getBoundingClientRect(); return [r.x - g.x, el.dataset.block ? r.y - c.y : 'sticky', r.width, r.height].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)).join(',') }), D)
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
  await record(a, `[data-block="${D}|9"]`)
  await block(a, 9).tap()
  check('選択: タップした瞬間に表示される', await pressed(a, 9))
  await saved(a)
  await block(a, 9).tap()
  check('解除: タップした瞬間に消える', !(await pressed(a, 9)))
  await saved(a)
  await sleep(500)
  check('選択 → 解除: 表示は false→true→false の1往復だけ(消えて再び現れるちらつきがない)', JSON.stringify(await logOf(a)) === JSON.stringify(['false', 'true', 'false']), await logOf(a))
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

  // 4. 低速通信: 保存に2秒かかっても、続けて操作でき、表示は変わらない
  ctl.writeDelays = [2000, 2000, 2000]
  await record(a, `[data-block="${D}|0"]`)
  await block(a, 0).tap()
  await block(a, 1).tap()
  check('低速通信: 保存を待たずに続けて操作できる(2つとも即座に表示)', (await pressed(a, 0)) && (await pressed(a, 1)))
  await saved(a); await sleep(500)
  check('低速通信: 保存中・保存後に表示が揺り戻らない', JSON.stringify(await logOf(a)) === JSON.stringify(['false', 'true']), await logOf(a))
  check('低速通信: DBも一致', ((await dbMask()) & bits(0, 1, 2, 3)) === bits(0, 1, 2, 3), await dbMask())

  // 5. 保存中に定期的な取り直し(画面復帰)が走り、保存前の古い値が返っても上書きされない
  ctl.writeDelays = [2500]
  await record(a, `[data-block="${D}|11"]`)
  await block(a, 11).tap()
  await sleep(900) // 保存の送信が始まってから
  await visible(a) // 取り直し(保存前の値を返す)
  await saved(a); await sleep(800)
  check('保存中の取り直し: 古い値で表示が戻らない', JSON.stringify(await logOf(a)) === JSON.stringify(['false', 'true']), await logOf(a))

  // 6. 応答の順番の入れ替わり: 保存より前に始めた取得(遅い)が、保存の後に古い値を返す
  ctl.getDelays = [3000, 3000]
  await record(a, `[data-block="${D}|10"]`)
  await visible(a) // 遅い取得を開始(この時点の値=10番ブロックは未選択)
  await sleep(200)
  await block(a, 10).tap() // 保存はすぐ終わる
  await saved(a); await sleep(3500) // 遅い取得の結果が届くのを待つ
  check('応答の順番の入れ替わり: 先に始めた取得の古い結果で、後の入力が消えない', (await pressed(a, 10)) && JSON.stringify(await logOf(a)) === JSON.stringify(['false', 'true']), await logOf(a))
  ctl.getDelays = []

  // 7. 終日参加可能と個別ブロックの連続切り替え
  const allDay = a.getByRole('button', { name: /を終日参加可能にする/ }).first()
  const dayLabel = await a.locator(`[data-block="${D}|0"]`).evaluate(() => null)
  const allDayBtn = a.getByRole('button', { name: new RegExp(`${Number(D.slice(5, 7))}月${Number(D.slice(8, 10))}日を終日参加可能にする`) })
  await allDayBtn.tap() // 終日OK(すでに一部入力あり → 終日)
  await block(a, 9).tap() // 18-20 を解除
  await allDayBtn.tap() // 終日でない → 終日OK
  await block(a, 0).tap() // 0-2 を解除
  await saved(a); await sleep(300)
  check('終日と個別ブロックの連続切り替え: 最後の状態どおり(0〜2時だけ解除)で、DBも一致', (await dbMask()) === (FULL & ~bits(0, 1)) && !(await pressed(a, 0)) && (await pressed(a, 9)), await dbMask())
  void allDay; void dayLabel

  // 7b. 終日ボタンの選択・解除: 終日ボタンと全12ブロックの表示が、押した瞬間に変わり、保存中・保存後・取り直しで揺り戻らない
  const dayName = `${Number(D.slice(5, 7))}月${Number(D.slice(8, 10))}日`
  const recordAllDay = () => a.evaluate(({ name, iso }) => {
    const read = () => {
      const btn = document.querySelector(`button[aria-label="${name}を終日参加可能にする"]`)
      const n = document.querySelectorAll(`[data-block^="${iso}|"][aria-pressed="true"]`).length
      return `${btn?.getAttribute('aria-pressed')}:${n}`
    }
    window.__ad = [read()]
    window.__adObs?.disconnect()
    window.__adObs = new MutationObserver(() => { const v = read(); if (window.__ad.at(-1) !== v) window.__ad.push(v) })
    window.__adObs.observe(document.querySelector('[data-testid="week-grid"]'), { attributes: true, subtree: true, attributeFilter: ['aria-pressed'] })
  }, { name: dayName, iso: D })
  const allDayLog = () => a.evaluate(() => window.__ad)
  const before = await dbMask() // 終日(0〜2時以外)
  // 選択 → 保存 → 解除 → 保存
  await recordAllDay()
  await allDayBtn.tap()
  check('終日ボタン: 押した瞬間に終日と12ブロックが表示される', (await allDayLog()).at(-1) === 'true:12', await allDayLog())
  await saved(a)
  await allDayBtn.tap()
  check('終日ボタンの解除: 押した瞬間に12ブロックとも消える', (await allDayLog()).at(-1) === 'false:0', await allDayLog())
  await saved(a); await sleep(800)
  check('終日ボタンの選択 → 解除: 表示が揺り戻らない', JSON.stringify(await allDayLog()) === JSON.stringify([`false:11`, 'true:12', 'false:0']), { log: await allDayLog(), before })
  check('終日ボタンの選択 → 解除: DBも未入力', (await dbMask()) === null, await dbMask())
  // 低速通信で、選択 → 解除 → 選択 → 解除 → 選択を高速に。保存中に取り直しも走らせる
  ctl.writeDelays = [1500, 1500, 1500]
  await recordAllDay()
  for (let i = 0; i < 5; i++) await allDayBtn.tap()
  await sleep(900); await visible(a)
  await saved(a); await sleep(1500)
  const fast = await allDayLog()
  check('終日ボタンの高速連続タップ(低速通信・保存中の取り直しあり): 押した回数分だけ変化し、最後(選択)のまま', JSON.stringify(fast) === JSON.stringify(['false:0', 'true:12', 'false:0', 'true:12', 'false:0', 'true:12']), fast)
  check('終日ボタンの高速連続タップ: DBも終日', (await dbMask()) === FULL, await dbMask())
  // 終日を選んだ直後(保存前)に個別のブロックを解除
  ctl.writeDelays = [1500]
  await recordAllDay()
  await allDayBtn.tap() // 解除
  await allDayBtn.tap() // 選択
  await block(a, 6).tap() // 12-14時を解除
  await saved(a); await sleep(1500)
  check('終日を選んだ直後の個別ブロックの解除: 最後の操作どおりで、DBも一致', (await dbMask()) === (FULL & ~bits(12, 13)) && !(await pressed(a, 6)) && (await allDayLog()).at(-1) === 'false:11', { db: await dbMask(), log: await allDayLog() })
  // 元の状態(0〜2時以外)に戻す
  await allDayBtn.tap(); await block(a, 0).tap()
  await saved(a); await sleep(300)
  ctl.writeDelays = []

  // 8. 保存の失敗: エラーを表示し、入力は残して再試行できる(通信が戻ると保存される)
  ctl.failWrites = 1
  await block(a, 0).tap()
  await a.getByText('保存できませんでした').waitFor({ timeout: 10000 })
  check('保存の失敗: エラーを表示し、入力した値は消さない(再試行できる)', await pressed(a, 0))
  await a.getByRole('button', { name: /保存できませんでした/ }).tap()
  await saved(a)
  check('保存の失敗 → 再試行: 保存され、DBも一致', (await dbMask()) === FULL)

  // 8b. 送り直しても通らない失敗(権限エラー): 入力を取り消してDBの値に戻し、エラーを表示する。その後の入力・オフライン時の再試行は従来どおり
  const before8b = await dbMask()
  ctl.failPermanent = 1
  await block(a, 4).tap() // 8〜10時を解除(DBでは選択済み)
  check('権限エラー: 押した瞬間は表示が変わる', !(await pressed(a, 4)))
  await a.getByText('保存できませんでした').waitFor({ timeout: 10000 })
  await sleep(300)
  check('権限エラー: 入力を取り消してDBの値に戻し、エラーを表示する', (await pressed(a, 4)) && (await dbMask()) === before8b, { db: await dbMask() })
  check('権限エラー: 送信待ちに残さない(再試行しても送らない)', await a.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('scheduleAvailabilityOutbox:v2') || '{}')).length === 0))
  ctl.failWrites = 1 // 続けて一時的な失敗 → 入力は残り、再試行で保存される(既存の動き)
  await block(a, 4).tap()
  await a.getByRole('button', { name: /保存できませんでした/ }).waitFor({ timeout: 10000 })
  await sleep(300)
  check('権限エラーの後の一時的な失敗: 入力は残る(オフライン入力・再試行は従来どおり)', !(await pressed(a, 4)) && (await a.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('scheduleAvailabilityOutbox:v2') || '{}')).length === 1)))
  await a.getByRole('button', { name: /保存できませんでした/ }).tap()
  await saved(a)
  check('再試行で保存される', (await dbMask()) === (before8b & ~bits(8, 9)), await dbMask())
  await block(a, 4).tap() // 元に戻す
  await saved(a); await sleep(300)

  // 9. 再読み込み後もDBと一致
  await a.reload()
  await block(a, 9).waitFor()
  await sleep(800)
  check('再読み込み後: 表示がDBと一致する(終日)', (await a.locator(`[data-block^="${D}|"][aria-pressed="true"]`).count()) === 12)

  // 10. 複数端末: もう一方の端末の変更が、画面復帰で反映される
  const b = await openDevice()
  await block(b, 5).tap()
  await saved(b)
  await visible(a)
  await a.waitForFunction((s) => document.querySelector(s)?.getAttribute('aria-pressed') === 'false', `[data-block="${D}|5"]`, { timeout: 10000 })
  check('複数端末: もう一方の端末で解除したブロックが反映される', !(await pressed(a, 5)) && (await dbMask()) === (FULL & ~bits(10, 11)))

  // ===== 出欠(参加・未定・不参加) =====
  await a.getByRole('button', { name: /練習 06:00〜07:00/ }).tap()
  const dialog = a.getByRole('dialog')
  await dialog.getByTestId('event-sheet-member').waitFor()
  const btn = (label) => dialog.getByRole('button', { name: `A選手: ${label}` })
  await a.evaluate(() => {
    window.__att = []
    const read = () => [...document.querySelectorAll('[role="dialog"] button[aria-pressed="true"]')].map((b) => b.getAttribute('aria-label')).filter((l) => l?.startsWith('A選手:')).join('') || 'none'
    window.__att.push(read())
    new MutationObserver(() => { const v = read(); if (window.__att.at(-1) !== v) window.__att.push(v) }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['aria-pressed'] })
  })
  // 1件目の保存は遅く、2件目・3件目は速い(順番どおりに送らないと、遅い1件目が最後にDBへ残る)
  ctl.writeDelays = [2500, 0, 0]
  await btn('参加').tap(); await btn('未定').tap(); await btn('不参加').tap()
  check('出欠: 押した瞬間に最後の回答(不参加)が表示される', (await btn('不参加').getAttribute('aria-pressed')) === 'true')
  await visible(a) // 保存中の取り直し
  await sleep(4000)
  check('出欠: 連続で押しても、DBは最後の回答(不参加)になる(応答の順番に左右されない)', (await dbResponse()) === 'no', await dbResponse())
  const att = await a.evaluate(() => window.__att)
  check('出欠: 保存中・保存後に表示が揺り戻らない', att.at(-1) === 'A選手: 不参加' && !att.slice(att.indexOf('A選手: 不参加') + 1).length, att)
  // 保存の失敗: 回答を取り消してDBの値(不参加)に戻し、エラーを表示する
  ctl.failWrites = 1
  await btn('参加').tap()
  await dialog.getByText('回答を保存できませんでした').waitFor({ timeout: 10000 })
  await sleep(500)
  check('出欠の保存の失敗: エラーを表示し、DBの値(不参加)に戻す', (await btn('不参加').getAttribute('aria-pressed')) === 'true' && (await dbResponse()) === 'no')
  // 通常画面からの保存も、DBが最新の予定と照合する: 別の端末で場所が変わった後に、古い内容のまま回答すると保存しない
  await rest(`/practice_sessions?id=eq.${sessionId}`, { method: 'PATCH', body: JSON.stringify({ location: '変更後の体育館' }) })
  await btn('参加').tap()
  await dialog.getByText('予定の日時・場所が変更されていました').waitFor({ timeout: 10000 })
  await sleep(500)
  // (予定を取り直した後は、変更前の回答(不参加)は「再確認待ち」になり、どのボタンも押されていない表示になる)
  check('通常画面: 予定の変更後に古い内容で回答すると、DBが拒否してメッセージを表示し、DBの値(不参加)のまま', (await btn('参加').getAttribute('aria-pressed')) === 'false' && (await dbResponse()) === 'no', [await btn('参加').getAttribute('aria-pressed'), await dbResponse()])
  const refreshed = await dialog.getByText('変更後の体育館').first().waitFor({ timeout: 10000 }).then(() => true, () => false)
  check('通常画面: 予定を自動で取り直し、最新の場所を表示する(操作は増やさない)', refreshed)
  await btn('参加').tap()
  for (let i = 0; i < 40 && (await dbResponse()) !== 'yes'; i++) await sleep(150)
  check('通常画面: 押し直すだけで、最新の内容で保存できる', (await dbResponse()) === 'yes', await dbResponse())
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
