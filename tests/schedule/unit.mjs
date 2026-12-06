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

// --- 出欠の参加人数(PRACTICEのカレンダーとSCHEDULEで共通の集計) ---
const ev = (id, date) => ({ id, game_date: date, start_time: '19:00:00', end_time: '21:00:00', location: null })
const E1 = ev('e1', '2026-12-10'), E2 = ev('e2', '2026-12-20'), E3 = ev('e3', '2026-12-20')
const people = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
const ans = (event, entries) => [event.id, new Map(entries.map(([p, r]) => [p, { response: r, schedule_key: S.scheduleKey(event) }]))]
const count = (byEvent, date) => S.attendingByDate([E1, E2, E3], new Map(byEvent), people).get(date)?.size ?? 0
check('出欠: 未回答は0人 → 参加で1人', count([], '2026-12-10') === 0 && count([ans(E1, [['a', 'yes']])], '2026-12-10') === 1)
check('出欠: 参加 → 不参加・未定で0人', count([ans(E1, [['a', 'no']])], '2026-12-10') === 0 && count([ans(E1, [['a', 'maybe']])], '2026-12-10') === 0)
check('出欠: 複数メンバーの参加を数える', count([ans(E1, [['a', 'yes'], ['b', 'yes'], ['c', 'no']])], '2026-12-10') === 2)
check('出欠: 同じ日の2つの予定に同じメンバーが参加しても1人', count([ans(E2, [['a', 'yes']]), ans(E3, [['a', 'yes'], ['b', 'yes']])], '2026-12-20') === 2)
check('出欠: 日時・場所の変更前の回答(再確認待ち)は数えない(SCHEDULEの集計と同じ)', count([[E1.id, new Map([['a', { response: 'yes', schedule_key: 'old' }]])]], '2026-12-10') === 0)
check('出欠: ロスター外(削除済み)の選手は数えない', count([ans(E1, [['zzz', 'yes']])], '2026-12-10') === 0)
check('出欠: 予定ごとの集計(attendanceSummary)と日付の集計が一致する', S.attendanceSummary(people, new Map([ans(E1, [['a', 'yes'], ['b', 'yes']])]).get('e1'), E1).groups.yes.length === count([ans(E1, [['a', 'yes'], ['b', 'yes']])], '2026-12-10'))
check('出欠: 参加可能日時は数えない(出欠の回答だけを使う)', S.attendingByDate([E1], new Map(), people).get('2026-12-10').size === 0)

// --- 共有リンク: 期間の確定・発行できる設定・メッセージ ---
const H = await vite.ssrLoadModule('/src/lib/scheduleShare.js')
const rp = (key, today, custom) => { const r = H.resolvePeriod(key, today, custom); return `${r.start}..${r.end}` }
check('共有: 今日', rp('today', '2026-12-09') === '2026-12-09..2026-12-09')
check('共有: 今週・来週は日曜〜土曜(SCHEDULEと同じ)', rp('thisWeek', '2026-12-09') === '2026-12-06..2026-12-12' && rp('nextWeek', '2026-12-09') === '2026-12-13..2026-12-19')
check('共有: 日曜は「今週」の初日、土曜は最終日', rp('thisWeek', '2026-12-06') === '2026-12-06..2026-12-12' && rp('thisWeek', '2026-12-12') === '2026-12-06..2026-12-12')
check('共有: 年末の来週は年をまたぐ', rp('nextWeek', '2026-12-30') === '2027-01-03..2027-01-09', rp('nextWeek', '2026-12-30'))
check('共有: 今月・来月は1日〜月末(12月の来月は翌年1月)', rp('thisMonth', '2026-12-09') === '2026-12-01..2026-12-31' && rp('nextMonth', '2026-12-09') === '2027-01-01..2027-01-31')
check('共有: 月末(31日の月の来月が30日まで)', rp('nextMonth', '2027-03-31') === '2027-04-01..2027-04-30', rp('nextMonth', '2027-03-31'))
check('共有: うるう年の2月は29日まで、平年は28日まで', rp('nextMonth', '2028-01-31') === '2028-02-01..2028-02-29' && rp('thisMonth', '2027-02-10') === '2027-02-01..2027-02-28')
check('共有: 2100年はうるう年ではない(2月は28日まで)', rp('thisMonth', '2100-02-01') === '2100-02-01..2100-02-28')
check('共有: 期間指定はそのままの日付', rp('custom', '2026-12-09', { start: '2026-12-20', end: '2026-12-24' }) === '2026-12-20..2026-12-24')
check('共有: 期間の名前(今月・来月は月の名前)', H.resolvePeriod('thisMonth', '2026-12-09').title === '12月' && H.resolvePeriod('nextMonth', '2026-12-09').title === '1月' && H.resolvePeriod('custom', '2026-12-09', {}).title === '')
const v = (o, today = '2026-12-09') => H.validateShare({ kinds: ['availability'], deadline: null, ...o }, today)
check('共有: 62日までは発行できる、63日は発行できない', v({ start: '2026-12-09', end: '2027-02-08' }) === null && /62日/.test(v({ start: '2026-12-09', end: '2027-02-09' })), [v({ start: '2026-12-09', end: '2027-02-08' }), v({ start: '2026-12-09', end: '2027-02-09' })])
check('共有: 有効期限が発行から120日を超える期間は発行できない(終了日が今日の112日後まで)', v({ start: '2027-03-25', end: '2027-03-31' }) === null && /120日/.test(v({ start: '2027-03-25', end: '2027-04-01' })), [v({ start: '2027-03-25', end: '2027-03-31' }), v({ start: '2027-03-25', end: '2027-04-01' })])
check('共有: 内容なし・終了から1か月以上前は発行できない', !!v({ kinds: [], start: '2026-12-09', end: '2026-12-09' }) && !!v({ start: '2026-11-01', end: '2026-11-07' }))
check('共有: 回答期限は共有期間の終了日より後にも設定できる', v({ start: '2026-12-09', end: '2026-12-10', deadline: '2026-12-20' }) === null, v({ start: '2026-12-09', end: '2026-12-10', deadline: '2026-12-20' }))
check('共有: 回答期限は今日以降', /今日以降/.test(v({ start: '2026-12-09', end: '2026-12-10', deadline: '2026-12-08' }) ?? ''))
check('共有: 発行時点で有効期限が過ぎる設定は発行できない(終了日の7日後が昨日)・回答期限が先なら発行できる', /すでに過ぎる/.test(v({ start: '2026-11-25', end: '2026-12-01' }) ?? '') && v({ start: '2026-11-25', end: '2026-12-02' }) === null && v({ start: '2026-11-25', end: '2026-12-01', deadline: '2026-12-10' }) === null)
check('共有: 回答期限の7日後が発行から120日を超える設定は発行できない(回答期限は今日の112日後まで)', v({ start: '2026-12-09', end: '2026-12-10', deadline: '2027-03-31' }) === null && /120日/.test(v({ start: '2026-12-09', end: '2026-12-10', deadline: '2027-04-01' }) ?? '') && H.maxDeadline('2026-12-09') === '2027-03-31')
check('共有: リンクの有効期限は終了日と回答期限の遅い方の7日後', H.expiryDate('2026-12-12', '2026-12-10') === '2026-12-19' && H.expiryDate('2026-12-12', '2026-12-20') === '2026-12-27')
check('共有: 場所の前後の全角スペースは、出欠の照合に使う schedule_key から取り除く(DBと同じ)', S.scheduleKey({ game_date: '2026-12-09', start_time: '10:00:00', end_time: '12:00:00', location: '\u3000区民体育館\u3000' }) === '2026-12-09|10:00|12:00|区民体育館')
const shareEvents = [{ id: 'e1', game_type: 'practice', game_date: '2026-12-13', start_time: '19:00:00', end_time: '21:00:00', location: '高円寺体育館' }, { id: 'e2', game_type: 'shooting', game_date: '2026-12-20', start_time: '17:00', end_time: '19:00', location: null }]
const m1 = H.buildShareMessage({ teamName: 'WEST PALACE', kinds: ['events'], start: '2026-12-01', end: '2026-12-31', title: '12月', events: shareEvents, url: 'https://x/s#t' })
check('共有メッセージ: 練習予定(各予定に種類の行「練習」「公式戦」を入れる)', m1 === '【WEST PALACE｜12月の練習予定】\n\n12/13(日)19:00〜21:00\n練習\n高円寺体育館\n\n12/20(日)17:00〜19:00\n練習\n\n練習予定の確認をお願いします。\n\nhttps://x/s#t', m1)
check('共有内容の選択肢は「参加可能時間」「出欠回答」の2つ', JSON.stringify(H.SHARE_KINDS.map((k) => k.label)) === JSON.stringify(['参加可能時間', '出欠回答']) && H.KIND_LABELS.events === '練習予定')
const m5 = H.buildShareMessage({ teamName: 'T', kinds: ['attendance'], start: '2026-12-06', end: '2026-12-12', title: '今週', events: shareEvents, url: 'u' })
check('共有メッセージ: 出欠回答では、対象の練習予定の日付・時間・場所を載せる', m5.includes('12/13(日)19:00〜21:00\n練習\n高円寺体育館') && m5.includes('練習の出欠の回答をお願いします。'), m5)
const m2 = H.buildShareMessage({ teamName: 'WEST PALACE', kinds: ['availability'], start: '2026-12-06', end: '2026-12-12', title: '今週', url: 'https://x/s#t' })
check('共有メッセージ: 参加可能時間の入力依頼', m2 === '【WEST PALACE｜今週のスケジュール確認】\n\n対象期間:12/6〜12/12\n\n参加できる時間帯の入力をお願いします。\n\nhttps://x/s#t', m2)
const m3 = H.buildShareMessage({ teamName: 'T', kinds: ['availability', 'attendance'], start: '2026-12-06', end: '2026-12-12', title: '', events: [shareEvents[0]], deadline: '2026-12-10' })
check('共有メッセージ: 期間指定 × 参加可能時間+出欠、回答期限つき(URLは作成前の仮表示)', m3.startsWith('【T｜12/6〜12/12のスケジュール確認】') && m3.includes('回答期限:12/10(木)') && m3.includes('参加できる時間帯の入力と、練習の出欠の回答をお願いします。') && m3.endsWith('［共有URL］'), m3)
const m4 = H.buildShareMessage({ teamName: 'T', kinds: ['attendance'], start: '2026-12-13', end: '2026-12-13', events: [shareEvents[0]], singleEvent: true, url: 'u' })
check('共有メッセージ: 特定の練習予定 × 出欠回答', m4.startsWith('【T｜練習の出欠確認】') && m4.includes('12/13(日)19:00〜21:00') && m4.includes('練習の出欠の回答をお願いします。'), m4)
const officialEvent = { id: 'g1', kind: 'official', game_type: 'official', opponent_name: '相手チーム', game_date: '2026-12-13', start_time: '10:00', end_time: '12:00', location: '市民体育館' }
const m6 = H.buildShareMessage({ teamName: 'T', kinds: ['attendance'], start: '2026-12-13', end: '2026-12-13', events: [shareEvents[0], officialEvent], url: 'u' })
check('共有メッセージ: 練習と公式戦(同じ日)を種類の行で区別し、依頼文は「出欠の回答」', m6.includes('練習\n高円寺体育館') && m6.includes('公式戦 vs 相手チーム\n市民体育館') && m6.includes('出欠の回答をお願いします。') && !m6.includes('練習の出欠'), m6)
const m7 = H.buildShareMessage({ teamName: 'T', kinds: ['attendance'], start: '2026-12-13', end: '2026-12-13', events: [officialEvent], singleEvent: true, url: 'u' })
check('共有メッセージ: 公式戦1試合 × 出欠回答', m7.startsWith('【T｜公式戦の出欠確認】'), m7)
const aMixed = S.practiceDayAction('2026-12-13', [{ ...shareEvents[0], kind: 'practice' }, officialEvent, { ...officialEvent, id: 'g2' }])
check('日付タップ: 同じ日に練習と公式戦2試合があれば、3つから選ぶ', aMixed.type === 'choose' && aMixed.events.length === 3, aMixed)
check('予定の種類の表示: 練習 = PRACTICE、公式戦 = GAME', S.eventTypeLabel({ kind: 'practice' }) === 'PRACTICE' && S.eventTypeLabel(officialEvent) === 'GAME')
check('共有メッセージ: メンバーの名前・回答状況は入れない', !/未回答|参加者|人/.test(m1 + m2 + m3 + m4 + m6 + m7))
check('共有URL: /s#トークン(トークンは # 以降)', H.shareUrl('abc', 'https://example.com') === 'https://example.com/s#abc')

await vite.close()
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
