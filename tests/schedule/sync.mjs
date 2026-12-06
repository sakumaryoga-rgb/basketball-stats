// SCHEDULEで登録した出欠が、PRACTICEのカレンダーの参加人数に反映されることを、ローカルのDB(PostgREST)で確認する。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh
//   実行: node tests/schedule/sync.mjs
// Supabaseクライアントの接続先は、このテストで作る一時的な設定(ローカルのPostgRESTへ中継)にする。本番には接続しない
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
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const p = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`
}
const SERVICE = jwt({ role: 'service_role' })
const rest = async (p, init = {}) => {
  const r = await fetch(REST + p, { ...init, headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json', prefer: 'return=representation', ...(init.headers ?? {}) } })
  const text = await r.text()
  return { status: r.status, data: text ? JSON.parse(text) : null }
}
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)

// テスト用データ: チームAに無料開放と、今月の練習(10日に1つ。20日はスクリメージ+シューティングの練習と、別にもう1つの練習)
const now = new Date()
const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
const D10 = `${ym}-10`
const D20 = `${ym}-20`
await rest('/team_feature_grants', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, feature_key: 'schedule', grant_type: 'developer', reason: '同期テスト' }]) })
await rest(`/event_attendance?team_id=eq.${TEAM}`, { method: 'DELETE' })
await rest(`/practice_sessions?team_id=eq.${TEAM}&session_date=in.(${D10},${D20})`, { method: 'DELETE' })
await rest(`/games?team_id=eq.${TEAM}&opponent_name=like.sync*`, { method: 'DELETE' })
// 他の練習(seed)の日付と重ならないよう、seedの練習は今月以外へ移す
await rest(`/games?team_id=eq.${TEAM}&game_type=in.(practice,shooting)`, { method: 'PATCH', body: JSON.stringify({ game_date: '2000-01-01' }) })
// スクリメージ・シューティングを作ると、同じ日の練習(親)にまとまる(DBのトリガー)
await rest('/games', { method: 'POST', body: JSON.stringify([
  { team_id: TEAM, game_type: 'practice', opponent_name: 'syncA', game_date: D10, status: 'scheduled', start_time: '19:00', end_time: '21:00' },
  { team_id: TEAM, game_type: 'practice', opponent_name: 'syncB', game_date: D20, status: 'scheduled', start_time: '09:00', end_time: '11:00' },
  { team_id: TEAM, game_type: 'shooting', opponent_name: 'syncC', game_date: D20, status: 'scheduled', start_time: '13:00', end_time: '15:00' },
]) })
await rest('/practice_sessions', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, session_date: D20, location: 'sync2', start_time: '18:00', end_time: '20:00' }]) })

// 一時的な環境変数(接続先をローカルのPostgRESTへの中継にする)
const envDir = mkdtempSync(path.join(tmpdir(), 'sync-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:5312\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'authenticated', sub: U1 })}\n`)
const vite = await createServer({
  envDir,
  logLevel: 'error',
  server: { port: 5312, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const device = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const URL_ = `http://localhost:5312/tests/schedule/sync.html?team=${TEAM}`
const badge = (page, date) => page.getByTestId('heatmap').getByTestId(`attending-${date}`)
// 人数のバッジは0人のとき表示されないため、表示の有無と人数を1回で読む(読む途中でバッジが消えても待ち続けない)
const badgeNum = (page, date) => page.evaluate((id) => Number(document.querySelector(`[data-testid="heatmap"] [data-testid="${id}"]`)?.textContent ?? 0), `attending-${date}`)
const waitBadge = async (page, date, n) => {
  for (let i = 0; i < 40; i++) {
    if ((await badgeNum(page, date)) === n) return true
    await page.waitForTimeout(150)
  }
  return false
}
async function respond(page, event, member, label) {
  await page.getByRole('button', { name: `open ${event}` }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByTestId('event-sheet-member').waitFor()
  const exact = new RegExp(`(^|\\s)${member}(\\s|$)`)
  if (!exact.test((await dialog.getByTestId('event-sheet-member').textContent()).trim())) {
    await dialog.getByRole('button', { name: /出欠を入力中のメンバー/ }).click()
    await dialog.getByRole('list', { name: '出欠を入力するメンバー' }).getByRole('button', { name: exact }).click()
  }
  await dialog.getByRole('button', { name: `${member}: ${label}` }).click()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  // 回答は提出で保存する
  const n = Number(await page.getByTestId('submit-count').textContent())
  await page.getByRole('button', { name: 'submit', exact: true }).click()
  await page.waitForFunction((prev) => Number(document.querySelector('[data-testid="submit-count"]').textContent) > prev, n, { timeout: 15000 })
}
const dbYes = async (date) => (await rest(`/event_attendance?select=player_id,response,practice_sessions!inner(session_date)&team_id=eq.${TEAM}&practice_sessions.session_date=eq.${date}&response=eq.yes`)).data

try {
  const a = await (await browser.newContext(device)).newPage()
  const b = await (await browser.newContext(device)).newPage()
  await a.goto(URL_)
  await b.goto(URL_)
  await a.getByRole('button', { name: 'open syncA' }).waitFor()
  await b.getByRole('button', { name: 'open syncA' }).waitFor()
  check('初期状態: 回答がなければ参加人数は表示しない', (await badgeNum(a, D10)) === 0)

  await respond(a, 'syncA', 'A選手', '参加')
  check('未回答 → 参加: カレンダーの人数が1人増える(画面の再読み込みなし)', await waitBadge(a, D10, 1), await badgeNum(a, D10))
  await respond(a, 'syncA', 'A選手', '不参加')
  check('参加 → 不参加: 1人減る', await waitBadge(a, D10, 0), await badgeNum(a, D10))
  await respond(a, 'syncA', 'A選手', '参加')
  await respond(a, 'syncA', 'A選手', '未定')
  // 直前も0人のため、保存が終わってから確かめる(途中の「参加」の反映を、次の確認に持ち越さない)
  for (let i = 0; i < 40 && (await rest(`/event_attendance?select=response&team_id=eq.${TEAM}&player_id=eq.aaaaaaaa-0000-0000-0000-0000000000a1&response=eq.maybe`)).data.length === 0; i++) await a.waitForTimeout(150)
  await a.waitForTimeout(500)
  check('参加 → 未定: 1人減る', await waitBadge(a, D10, 0), await badgeNum(a, D10))
  // 人数の表示の変化をすべて記録し、古い取得結果で人数が戻る(2→1、1→0 など)ことがないかを確かめる
  await a.evaluate((id) => {
    const read = () => Number(document.querySelector(`[data-testid="heatmap"] [data-testid="${id}"]`)?.textContent ?? 0)
    window.__badge = [read()]
    new MutationObserver(() => { const v = read(); if (window.__badge.at(-1) !== v) window.__badge.push(v) }).observe(document.querySelector('[data-testid="heatmap"]'), { subtree: true, childList: true, characterData: true })
  }, `attending-${D10}`)
  await respond(a, 'syncA', 'A選手', '参加')
  await respond(a, 'syncA', 'A選手2', '参加')
  check('複数メンバーの回答を集計する(2人)', await waitBadge(a, D10, 2), await badgeNum(a, D10))
  await a.waitForTimeout(800)
  const badgeLog = await a.evaluate(() => window.__badge)
  check('人数の表示は 0→1→2(または 0→2)の順にだけ変わり、古い値に戻らない', ['[0,1,2]', '[0,2]'].includes(JSON.stringify(badgeLog)), badgeLog)
  check('SCHEDULEの予定ごとの参加人数とカレンダーの人数が一致する', Number(await a.getByTestId('schedule-yes-syncA').textContent()) === (await badgeNum(a, D10)))
  // 同じ回答の再保存(DBは予定×メンバーで1行。upsertで重複しない)
  await rest('/event_attendance?on_conflict=event_kind,event_id,player_id', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify([{ team_id: TEAM, event_kind: 'practice', event_id: (await rest(`/games?select=practice_session_id&opponent_name=eq.syncA`)).data[0].practice_session_id, player_id: 'aaaaaaaa-0000-0000-0000-0000000000a1', response: 'yes', schedule_key: `${D10}|19:00|21:00|` }]) })
  check('同じ回答を繰り返しても重複して数えない(DB上も1行)', (await dbYes(D10)).filter((r) => r.player_id === 'aaaaaaaa-0000-0000-0000-0000000000a1').length === 1)

  // 練習(親)単位: 同じ日のスクリメージとシューティングは1つの練習(1つの予定)
  check('同じ日のスクリメージとシューティングは1つの練習として表示される(予定は1件)', (await a.getByRole('button', { name: 'open syncB+syncC' }).count()) === 1 && (await a.getByRole('button', { name: /open syncC$/ }).count()) === 0)
  // 同じ日に別の練習がもう1つある場合
  await respond(a, 'syncB+syncC', 'A選手', '参加')
  await respond(a, 'sync2', 'A選手', '参加')
  check('同じ日に2つの練習: 同じメンバーが両方に参加しても日付の人数は1人', await waitBadge(a, D20, 1), await badgeNum(a, D20))
  await respond(a, 'sync2', 'A選手2', '参加')
  check('同じ日に2つの練習: 別のメンバーが片方に参加すると2人', await waitBadge(a, D20, 2), await badgeNum(a, D20))
  check('練習ごとの集計は別々(syncB+syncC 1人・sync2 2人)', (await a.getByTestId('schedule-yes-syncB+syncC').textContent()) === '1' && (await a.getByTestId('schedule-yes-sync2').textContent()) === '2')

  // 別の端末: アプリに戻ったとき(既存の同期)に反映
  await b.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  check('別の端末: アプリに戻ると同じ人数になる(10日 2人・20日 2人)', (await waitBadge(b, D10, 2)) && (await waitBadge(b, D20, 2)), { d10: await badgeNum(b, D10), d20: await badgeNum(b, D20) })
  await respond(b, 'syncA', 'A選手2', '不参加')
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  check('別の端末での変更(不参加)が、もう一方の端末にも反映される', await waitBadge(a, D10, 1), await badgeNum(a, D10))

  await a.reload()
  await a.getByRole('button', { name: 'open syncA' }).waitFor()
  check('再読み込み後も正しい人数(10日 1人・20日 2人)', (await waitBadge(a, D10, 1)) && (await waitBadge(a, D20, 2)), { d10: await badgeNum(a, D10), d20: await badgeNum(a, D20) })
  check('カレンダーの人数とDBの「参加」の人数が一致する', (await dbYes(D10)).length === 1 && new Set((await dbYes(D20)).map((r) => r.player_id)).size === 2)
  check('スケジュール機能を使えないチーム(backend=null)のカレンダーには人数を表示しない', (await a.getByTestId('heatmap-free').locator('[data-testid^="attending-"]').count()) === 0)
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 400))
} finally {
  await browser.close()
  await vite.close()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)
