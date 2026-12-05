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
const ctl = { writeDelays: [], failWrites: 0, getDelays: [], writes: [] }
const isWrite = (req) => req.method !== 'GET' && /player_availability|practice_attendance/.test(req.url)
const isScheduleGet = (req) => req.method === 'GET' && /player_availability|practice_attendance/.test(req.url)
const proxy = http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = Buffer.concat(chunks)
  let delay = 0
  if (isWrite(req)) {
    delay = ctl.writeDelays.length ? ctl.writeDelays.shift() : 0
    ctl.writes.push({ url: req.url, body: body.toString() })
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
await rest(`/practice_attendance?team_id=eq.${TEAM}`, { method: 'DELETE' })
await rest(`/games?team_id=eq.${TEAM}&opponent_name=like.live*`, { method: 'DELETE' })
const game = (await rest('/games', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, game_type: 'practice', opponent_name: 'live練習', game_date: D, status: 'scheduled', start_time: '06:00', end_time: '07:00' }]) })).data[0]
const dbMask = async () => (await rest(`/player_availability?select=hour_mask&player_id=eq.${P1}&date=eq.${D}`)).data[0]?.hour_mask ?? null
const dbResponse = async () => (await rest(`/practice_attendance?select=response&game_id=eq.${game.id}&player_id=eq.${P1}`)).data[0]?.response ?? null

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

  // 8. 保存の失敗: エラーを表示し、入力は残して再試行できる(通信が戻ると保存される)
  ctl.failWrites = 1
  await block(a, 0).tap()
  await a.getByText('保存できませんでした').waitFor({ timeout: 10000 })
  check('保存の失敗: エラーを表示し、入力した値は消さない(再試行できる)', await pressed(a, 0))
  await a.getByRole('button', { name: /保存できませんでした/ }).tap()
  await saved(a)
  check('保存の失敗 → 再試行: 保存され、DBも一致', (await dbMask()) === FULL)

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
  await a.getByRole('button', { name: /SCRIM 06:00〜07:00/ }).tap()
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
