// スケジュール調整の計算(src/lib/schedule.js)の単体テスト。Viteで読み込むため、@/ のパスもそのまま使える
//   実行: node tests/schedule/unit.mjs
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const S = await vite.ssrLoadModule('/src/lib/schedule.js')
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const bits = (...hours) => hours.reduce((m, h) => m | (1 << h), 0)

// --- 1. 2時間ブロック ---
check('1日12ブロック(00:00〜02:00 … 22:00〜24:00)', S.BLOCKS.length === 12 && S.formatBlock(0) === '00:00〜02:00' && S.formatBlock(11) === '22:00〜24:00', S.BLOCKS)
check('ブロックの状態: 2時間とも=full / 1時間だけ=partial / なし=none / 未入力=none',
  S.blockState(bits(18, 19), 9) === 'full' && S.blockState(bits(18), 9) === 'partial' && S.blockState(bits(19), 9) === 'partial' && S.blockState(0, 9) === 'none' && S.blockState(null, 9) === 'none')
check('未入力の日にタップ → その2時間だけ選択', S.toggleBlock(null, 9) === bits(18, 19), S.toggleBlock(null, 9))
check('選択済みのブロックを再タップ → その2時間だけ解除し、ほかの時間は変えない', S.toggleBlock(bits(8, 9, 18, 19), 9) === bits(8, 9), S.toggleBlock(bits(8, 9, 18, 19), 9))
check('以前の1時間単位の入力(18時だけ)を含むブロックをタップ → 2時間とも選択(ほかの1時間単位の入力はそのまま)',
  S.toggleBlock(bits(7, 18), 9) === bits(7, 18, 19), S.toggleBlock(bits(7, 18), 9))
check('最後のブロックを解除 → 未入力に戻す(もともと終日参加不可の日は0のまま)', S.toggleBlock(bits(18, 19), 9) === null && S.toggleBlock(0, 9) === bits(18, 19))
check('終日参加可能の日から1ブロック解除 → そのブロックだけ外れる', S.toggleBlock(S.FULL_MASK, 0) === (S.FULL_MASK & ~bits(0, 1)))
check('表示するだけではデータを変えない(blockStateは値を返すだけ)', (() => { const m = bits(3, 18); S.BLOCKS.forEach((b) => S.blockState(m, b)); return m === bits(3, 18) })())
check('既存データの互換: 1時間単位で入力した24通りすべてで、ブロックの状態がpartialまたはnoneになり値は失われない',
  S.HOURS.every((h) => S.blockState(bits(h), Math.floor(h / 2)) === 'partial' && S.toggleBlock(bits(h), Math.floor(h / 2)) === bits(h - (h % 2), h - (h % 2) + 1)))

// --- 2. 練習予定の表示位置 ---
check('開始〜終了の分', JSON.stringify(S.eventMinuteSpan({ start_time: '18:30:00', end_time: '21:00:00' })) === '[1110,1260]')
check('終了未定は開始の1時間後、時刻未定はnull', JSON.stringify(S.eventMinuteSpan({ start_time: '09:00', end_time: null })) === '[540,600]' && S.eventMinuteSpan({ start_time: null }) === null)
const lanes = S.eventLanes([
  { id: 'a', start_time: '18:00', end_time: '20:00' },
  { id: 'b', start_time: '19:00', end_time: '21:00' },
  { id: 'c', start_time: '21:00', end_time: '22:00' },
  { id: 'd', start_time: null },
])
check('同じ日に重なる予定は横に並べ、重ならない予定は全幅、時刻未定は対象外',
  lanes.get('a').lanes === 2 && lanes.get('b').lanes === 2 && lanes.get('a').lane !== lanes.get('b').lane && lanes.get('c').lanes === 1 && !lanes.has('d'), Object.fromEntries(lanes))

// --- 7. カレンダーの日付タップ ---
const games = [
  { id: 'g1', game_date: '2026-12-10', game_type: 'practice', start_time: '19:00' },
  { id: 'g2', game_date: '2026-12-12', game_type: 'shooting', start_time: '10:00' },
  { id: 'g3', game_date: '2026-12-12', game_type: 'practice', start_time: '08:00' },
  { id: 'g4', game_date: '2026-12-13', game_type: 'official', start_time: null },
]
const a1 = S.practiceDayAction('2026-12-10', games)
const a2 = S.practiceDayAction('2026-12-12', games)
const a3 = S.practiceDayAction('2026-12-11', games)
const a4 = S.practiceDayAction('2026-12-13', games)
check('練習予定が1件の日 → その予定の出欠入力', a1.type === 'event' && a1.url === '/practice/schedule?date=2026-12-10&event=g1', a1)
check('練習予定が複数の日 → 先に予定を選ぶ(開始時刻順)', a2.type === 'choose' && a2.events.map((e) => e.id).join() === 'g3,g2', a2)
check('練習予定がない日 → メンバーを選んでからその日の入力', a3.type === 'input' && a3.url === '/practice/schedule?date=2026-12-11&input=day', a3)
check('公式戦は練習予定として扱わない', a4.type === 'input', a4)

// --- 5. 人数の上限なし ---
const many = Array.from({ length: 150 }, (_, i) => `p${i}`)
const masks = new Map(many.map((id) => [id, S.FULL_MASK]))
const counts = S.hourCounts(masks, many)
check('同じ時間帯の参加可能人数に上限がない(150人全員を数える)', counts.every((c) => c === 150) && S.maxConcurrent(counts).max === 150, counts.slice(0, 3))
const roster = many.map((id) => ({ id }))
check('時間帯の内訳も全員を返す', S.playersAtHour(roster, masks, 18).available.length === 150)

// --- 4. 終日参加可能は各時間帯の人数に含まれる ---
const mixed = new Map([['x', S.FULL_MASK], ['y', bits(18, 19)], ['z', 0]])
const c2 = S.hourCounts(mixed, ['x', 'y', 'z'])
check('終日参加可能のメンバーは全時間帯に数え、参加不可は数えない', c2[3] === 1 && c2[18] === 2 && c2[20] === 1, c2)

await vite.close()
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
