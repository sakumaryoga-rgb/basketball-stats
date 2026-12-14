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
  { id: 'e', start_time: null, end_time: '20:00' },
])
check('同じ日に重なる予定は横に並べ、重ならない予定は全幅、開始未設定(終了だけ)の予定は対象外',
  lanes.get('a').lanes === 2 && lanes.get('b').lanes === 2 && lanes.get('a').lane !== lanes.get('b').lane && lanes.get('c').lanes === 1 && !lanes.has('e'), Object.fromEntries(lanes))
// 終日の予定(開始・終了とも未設定)は表示上だけ 0:00〜24:00。同じ日のほかの予定と横に分け合う(DBの時刻は null のまま)
check('終日の予定(練習・大会)は 0:00〜24:00 の縦列全体(表示用の範囲)。開始または終了のどちらかがある予定・時刻のない公式戦は従来どおり',
  S.isAllDayEvent({ start_time: null, end_time: null }) && JSON.stringify(S.eventDisplaySpan({ start_time: null, end_time: null })) === '[0,1440]' &&
  JSON.stringify(S.eventDisplaySpan({ start_time: '09:00', end_time: null })) === '[540,600]' && S.eventDisplaySpan({ start_time: null, end_time: '10:00' }) === null &&
  S.isAllDayEvent({ kind: 'tournament', start_time: null, end_time: null }) && !S.isAllDayEvent({ kind: 'official', start_time: null, end_time: null }) &&
  S.eventDisplaySpan({ kind: 'official', start_time: null, end_time: null }) === null)
const allDayLanes = S.eventLanes([{ id: 'd', start_time: null, end_time: null }, { id: 'x', start_time: '19:00', end_time: '21:00' }])
const soloAllDay = S.eventLanes([{ id: 'd', start_time: null, end_time: null }])
check('終日の予定は同じ日の時刻のある予定と横に並び、1件だけなら列の全幅',
  allDayLanes.get('d').lanes === 2 && allDayLanes.get('x').lanes === 2 && allDayLanes.get('d').lane !== allDayLanes.get('x').lane && soloAllDay.get('d').lanes === 1)
// --- メモ(043) ---
check('メモ: 前後の空白(全角を含む)を除き、空・空白だけは null。途中の改行は残す',
  S.normalizeNote('  30分遅れます　') === '30分遅れます' && S.normalizeNote('　 \n ') === null && S.normalizeNote('') === null && S.normalizeNote(null) === null && S.normalizeNote(' a\nb ') === 'a\nb')
check('メモ: 練習・大会だけ(公式戦は対象外)。上限は300文字',
  S.noteAllowed({ kind: 'practice' }) && S.noteAllowed({ kind: 'tournament' }) && !S.noteAllowed({ kind: 'official' }) && S.NOTE_MAX === 300)

// --- 7. カレンダーの日付タップ(個人のスケジュール調整は開かない) ---
const daySessions = [
  { id: 's1', session_date: '2026-12-10', start_time: '19:00' },
  { id: 's2', session_date: '2026-12-12', start_time: '10:00' },
  { id: 's3', session_date: '2026-12-12', start_time: '08:00' },
]
const dayOfficials = [
  { id: 'g4', game_date: '2026-12-13', tournament_id: 't1', start_time: '13:00' },
  { id: 'g5', game_date: '2026-12-13', tournament_id: 't1', start_time: '10:00' },
  { id: 'g6', game_date: '2026-12-14', tournament_id: null, start_time: null },
]
const day = (date) => S.practiceDayAction(date, { sessions: daySessions, officialGames: dayOfficials })
const a1 = day('2026-12-10'), a2 = day('2026-12-12'), a3 = day('2026-12-11'), a4 = day('2026-12-13'), a5 = day('2026-12-14')
check('練習が1件の日 → その練習(親)の画面', a1.type === 'open' && a1.url === '/practice/sessions/s1', a1)
check('練習が複数の日 → 先に選ぶ(開始時刻順)', a2.type === 'choose' && a2.targets.map((t) => t.session.id).join() === 's3,s2', a2)
check('予定がない日 → チーム全体の予定(その日を選んだ状態)', a3.type === 'team' && a3.url === '/practice/schedule?mode=team&date=2026-12-11', a3)
check('同じ大会の公式戦2試合 → 1つの大会として大会の画面', a4.type === 'open' && a4.url === '/games/t/t1', a4)
check('大会に属さない公式戦 → 試合の画面', a5.type === 'open' && a5.url === '/games/g6', a5)

// --- 5. 人数の上限なし ---
const many = Array.from({ length: 150 }, (_, i) => `p${i}`)
const masks = new Map(many.map((id) => [id, S.FULL_MASK]))
const counts = S.hourCounts(masks, many)
check('同じ時間帯の参加可能人数に上限がない(150人全員を数える)', counts.every((c) => c === 150) && S.maxConcurrent(counts).max === 150, counts.slice(0, 3))
const roster = many.map((id) => ({ id }))
check('日付単位の内訳も全員を返す', S.playersOnDay(roster, masks).available.length === 150)
const dayMasks = new Map([['a', bits(18)], ['b', 0], ['c', S.FULL_MASK]])
const onDay = S.playersOnDay([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], dayMasks)
check('日付単位: 一部でも参加可能な時間がある選手は参加可能、終日NGは参加不可、未回答は未回答', onDay.available.map((p) => p.id).join() === 'a,c' && onDay.unavailable.map((p) => p.id).join() === 'b' && onDay.unset.map((p) => p.id).join() === 'd', onDay)

// --- 4. 終日参加可能は各時間帯の人数に含まれる ---
const mixed = new Map([['x', S.FULL_MASK], ['y', bits(18, 19)], ['z', 0]])
const c2 = S.hourCounts(mixed, ['x', 'y', 'z'])
check('終日参加可能のメンバーは全時間帯に数え、参加不可は数えない', c2[3] === 1 && c2[18] === 2 && c2[20] === 1, c2)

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
const aMixed = S.practiceDayAction('2026-12-13', { sessions: [{ id: 's9', session_date: '2026-12-13', start_time: '09:00' }], officialGames: [officialEvent, { ...officialEvent, id: 'g2' }] })
check('日付タップ: 同じ日に練習と(大会に属さない)公式戦2試合があれば、3つから選ぶ', aMixed.type === 'choose' && aMixed.targets.length === 3, aMixed)
check('予定の種類の表示: 練習 = PRACTICE、公式戦 = GAME', S.eventTypeLabel({ kind: 'practice' }) === 'PRACTICE' && S.eventTypeLabel(officialEvent) === 'GAME')
check('共有メッセージ: メンバーの名前・回答状況は入れない', !/未回答|参加者|人/.test(m1 + m2 + m3 + m4 + m6 + m7))
check('共有URL: /s#トークン(トークンは # 以降)', H.shareUrl('abc', 'https://example.com') === 'https://example.com/s#abc')
check('共有URL(v23.4.1): 画面のない環境・本番では本番の正規のURL', H.shareUrl('abc') === 'https://basketball-stats-mu.vercel.app/s#abc' && H.shareOrigin() === 'https://basketball-stats-mu.vercel.app')
// 日付を個別に選ぶ共有(v23.4.1・Migration 047)
const pe = [
  { id: 'p1', kind: 'practice', game_date: '2026-12-13', start_time: '19:00:00', end_time: '21:00:00', location: '高円寺体育館' },
  { id: 'p2', kind: 'practice', game_date: '2026-12-13', start_time: '09:00:00', end_time: '11:00:00', location: null },
  { id: 'g1', kind: 'official', game_date: '2026-12-27', start_time: '10:00:00', end_time: null, location: '市民体育館', opponent_name: '相手' },
]
const sundays = ['2026-12-20', '2026-12-06', '2026-12-27', '2026-12-13']
const plan = H.planShareDays(sundays, pe)
check('自動判定: 日付の順・予定のない日は参加可能時間・予定のある日は出欠(連続しない日曜日だけ)', plan.map((d) => `${d.date}:${d.type}:${d.chosen.length}`).join(',') === '2026-12-06:availability:0,2026-12-13:attendance:2,2026-12-20:availability:0,2026-12-27:attendance:1')
const req = H.datesShareRequest(H.planShareDays(sundays, pe, new Set(['p2'])))
check('送る値: 選んだ日付・参加可能時間の日・選んだ予定だけ(外した予定 p2 を含めない・間の日を含めない)', JSON.stringify(req) === JSON.stringify({ dates: ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'], availabilityDates: ['2026-12-06', '2026-12-20'], eventIds: ['p1', 'g1'] }), req)
check('回答の種類: 混在 = 出欠・参加可能時間の両方', JSON.stringify(H.shareKindsOf(plan)) === JSON.stringify(['attendance', 'availability']) && JSON.stringify(H.shareKindsOf(H.planShareDays(['2026-12-06'], pe))) === JSON.stringify(['availability']))
const vd = (days, deadline = null, today = '2026-12-01') => H.validateDatesShare({ days, deadline }, today)
check('検証: 日付なし・予定をすべて外した日・62日を超える範囲・過去の回答期限', vd([]) === '共有する日付を選んでください' && vd(H.planShareDays(['2026-12-13'], pe, new Set(['p1', 'p2']))).includes('予定がある日') && vd(H.planShareDays(['2026-12-02', '2027-02-05'], [])).includes('62日') && vd(plan, '2026-11-30') === '回答期限は今日以降にしてください' && vd(plan) === null)
check('日付の一覧の表示: 連続する日をまとめる', H.formatDateList(['2026-12-03', '2026-12-01', '2026-12-02', '2026-12-06', '2026-12-08', '2026-12-09']) === '12/1(火)〜12/3(木)・12/6(日)・12/8(火)・12/9(水)')
const dm = H.buildDatesShareMessage({ teamName: 'WEST PALACE', days: H.planShareDays(sundays, pe, new Set(['p2'])), deadline: '2026-12-05', url: 'https://x/s#t' })
check('自動メッセージ: チーム名・参加可能時間の日・出欠の予定(外した予定なし)・回答期限・依頼文・最後にURL', dm === '【WEST PALACE｜スケジュール確認】\n\n■ 参加できる時間帯の入力\n12/6(日)・12/20(日)\n\n■ 出欠の回答\n12/13(日)19:00〜21:00 練習\n高円寺体育館\n12/27(日)10:00〜 公式戦 vs 相手\n市民体育館\n\n回答期限:12/5(土)\n\n参加できる時間帯の入力と、出欠の回答をお願いします。\n\nhttps://x/s#t', dm)
const dmA = H.buildDatesShareMessage({ teamName: 'T', days: H.planShareDays(['2026-12-06'], []), url: 'u' })
check('自動メッセージ: 参加可能時間だけ', dmA === '【T｜スケジュール確認】\n\n■ 参加できる時間帯の入力\n12/6(日)\n\n参加できる時間帯の入力をお願いします。\n\nu', dmA)
check('自動メッセージ: メンバーの名前・回答状況は入れない', !/未回答|参加者|人/.test(dm + dmA))
const C = await vite.ssrLoadModule('/src/lib/shareCalendar.js')
check('カレンダー: 月の日付(日曜始まり・前後は空)・月の移動(年をまたぐ)', C.monthCells('2026-12-01').filter(Boolean).length === 31 && C.monthCells('2026-12-01').indexOf('2026-12-01') === 2 && C.monthCells('2026-12-01').length % 7 === 0 && C.shiftMonth('2026-12-01', 1) === '2027-01-01' && C.shiftMonth('2027-01-01', -1) === '2026-12-01' && C.monthStartOf('2026-12-27') === '2026-12-01')

// 発行済みのリンクの一覧の対象日(047 の選んだ日付。047 の適用前のリンクは開始日〜終了日)
check('一覧の対象日: 047 の適用前のリンク(選んだ日付なし)は従来どおり 開始日〜終了日', H.formatIssuedDates({ selectedDates: null, startDate: '2026-12-13', endDate: '2026-12-19' }) === '12/13〜12/19')
check('一覧の対象日: 1日 = 12/13', H.formatIssuedDates({ selectedDates: ['2026-12-13'], startDate: '2026-12-13', endDate: '2026-12-13' }) === '12/13')
check('一覧の対象日: 連続する日 = 12/13〜12/15', H.formatIssuedDates({ selectedDates: ['2026-12-15', '2026-12-13', '2026-12-14'], startDate: '2026-12-13', endDate: '2026-12-15' }) === '12/13〜12/15')
check('一覧の対象日: 連続しない日 = 12/13・12/20・12/27', H.formatIssuedDates({ selectedDates: ['2026-12-13', '2026-12-20', '2026-12-27'], startDate: '2026-12-13', endDate: '2026-12-27' }) === '12/13・12/20・12/27')
check('一覧の対象日: 連続する日と連続しない日の混在 = 12/13〜12/15・12/20', H.formatIssuedDates({ selectedDates: ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-20'], startDate: '2026-12-13', endDate: '2026-12-20' }) === '12/13〜12/15・12/20')
check('一覧の対象日: 多数(まとまりが4つ以上) = 12/13ほか8日間', H.formatIssuedDates({ selectedDates: ['2026-12-13', '2026-12-15', '2026-12-17', '2026-12-19', '2026-12-21', '2026-12-23', '2026-12-25', '2026-12-27', '2026-12-29'], startDate: '2026-12-13', endDate: '2026-12-29' }) === '12/13ほか8日間')
check('一覧の対象日: 月・年をまたぐ連続 = 12/31〜1/2', H.formatIssuedDates({ selectedDates: ['2026-12-31', '2027-01-01', '2027-01-02'], startDate: '2026-12-31', endDate: '2027-01-02' }) === '12/31〜1/2')


// --- 共有の発行画面の期間ボタン(今週・来週・来月)。基準は日本時間の今日 ---
{
  const range = (a, b) => { const out = []; for (let d = a; d <= b; d = S.addDays(d, 1)) out.push(d); return out }
  check('JST の今日: UTC 14:59 は同じ日・15:00 以降は翌日(年をまたぐ)', H.jstToday(Date.UTC(2026, 11, 31, 14, 59)) === '2026-12-31' && H.jstToday(Date.UTC(2026, 11, 31, 15, 0)) === '2027-01-01')
  const T = '2026-12-29' // 火曜日
  const last = S.addDays(T, 120)
  check('今週: 今日を含む日曜〜土曜のうち今日以降(過去の日を含めない・当日は含める・年をまたぐ)', JSON.stringify(H.presetDates('thisWeek', T, last)) === JSON.stringify(range('2026-12-29', '2027-01-02')), H.presetDates('thisWeek', T, last))
  check('来週: 翌週の日曜〜土曜(年をまたぐ)', JSON.stringify(H.presetDates('nextWeek', T, last)) === JSON.stringify(range('2027-01-03', '2027-01-09')))
  check('来月: 翌月の1日〜末日(年をまたぐ: 2027年1月の31日間)', JSON.stringify(H.presetDates('nextMonth', T, last)) === JSON.stringify(range('2027-01-01', '2027-01-31')))
  check('来月: うるう年の2月は29日まで(2028年)・平年は28日まで(2027年)', H.presetDates('nextMonth', '2028-01-15', '2028-06-01').at(-1) === '2028-02-29' && H.presetDates('nextMonth', '2028-01-15', '2028-06-01').length === 29 && H.presetDates('nextMonth', '2027-01-31', '2027-06-01').length === 28)
  check('来週: 月をまたぐ週も正しく選ぶ(2026-11-25 → 11/29〜12/5)', JSON.stringify(H.presetDates('nextWeek', '2026-11-25', '2027-01-01')) === JSON.stringify(range('2026-11-29', '2026-12-05')))
  check('今週: 土曜日が今日なら土曜日だけ', JSON.stringify(H.presetDates('thisWeek', '2026-12-12', '2027-01-01')) === JSON.stringify(['2026-12-12']))
  check('期間ボタン: 選べる最後の日より後は含めない', H.presetDates('nextMonth', T, '2027-01-10').at(-1) === '2027-01-10')
}

// --- 共有リンクの回答画面の表示形式(TYPE: ブロック形式 / カレンダー形式。日数・連続性による自動の切り替えはしない) ---
{
  const L = H.availabilityLayout
  const j = (x) => JSON.stringify(x)
  check('TYPE の既定はブロック形式・選択肢はブロック形式とカレンダー形式(案内文つき)', H.DEFAULT_DISPLAY_TYPE === 'block' && j(H.DISPLAY_TYPES.map((t) => [t.key, t.hint])) === j([['block', '短期間や単発の予定におすすめ'], ['calendar', '長期間のスケジュール調整におすすめ']]))
  const cases = { single: ['2026-12-15'], consecutive: ['2026-12-14', '2026-12-15', '2026-12-16'], nonConsecutive: ['2026-12-14', '2026-12-16', '2026-12-18'], months: ['2026-12-30', '2026-12-31', '2027-01-01', '2027-02-03'] }
  check('ブロック形式: 単一日・連続日・非連続日・複数月のどれも、すべて日付ごとのブロック(カレンダーにしない)', Object.values(cases).every((ds) => j(L(ds, 'block')) === j({ calendarWeeks: [], blockDates: ds })))
  check('カレンダー形式: 単一日・連続日・非連続日も、日付を含む週のカレンダー(ブロックにしない)', j(L(cases.single, 'calendar')) === j({ calendarWeeks: ['2026-12-13'], blockDates: [] }) && j(L(cases.consecutive, 'calendar')) === j({ calendarWeeks: ['2026-12-13'], blockDates: [] }) && j(L(cases.nonConsecutive, 'calendar')) === j({ calendarWeeks: ['2026-12-13'], blockDates: [] }))
  check('カレンダー形式: 複数月・年をまたぐ日付は、日付を含む週ごと(日付のない週は出さない)', j(L(cases.months, 'calendar')) === j({ calendarWeeks: ['2026-12-27', '2027-01-31'], blockDates: [] }))
  check('表示形式のないリンク(048 の前に発行・null)は、従来どおりカレンダー形式', j(L(cases.nonConsecutive, null)) === j(L(cases.nonConsecutive, 'calendar')) && j(L(H.datesInRange('2026-12-19', '2026-12-26'), undefined)) === j({ calendarWeeks: ['2026-12-13', '2026-12-20'], blockDates: [] }))
  check('表示形式は日付を増やしも減らしもしない(入力できる日は同じ)', j([...L(cases.months, 'block').blockDates].sort()) === j(cases.months))
}

// --- 日付ごとの回答の値(既存の参加可能時間の保存形式と同じ1時間枠のビット) ---
{
  const A = await vite.ssrLoadModule('/src/lib/availabilityAnswers.js')
  check('午前のみOK = 0:00〜12:00(0〜11時の12枠)・午後のみOK = 12:00〜22:00(12〜21時の10枠)。重ならず、すき間もない', S.MORNING_MASK === bits(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11) && S.AFTERNOON_MASK === bits(12, 13, 14, 15, 16, 17, 18, 19, 20, 21) && (S.MORNING_MASK & S.AFTERNOON_MASK) === 0 && S.maskRanges(S.MORNING_MASK | S.AFTERNOON_MASK).length === 1)
  check('午前・午後の表示: 0:00〜12:00 / 12:00〜22:00', S.maskRanges(S.MORNING_MASK).map(S.formatHourRange).join() === '0:00〜12:00' && S.maskRanges(S.AFTERNOON_MASK).map(S.formatHourRange).join() === '12:00〜22:00')
  const v = Object.fromEntries(A.DAY_ANSWERS.filter((a) => 'mask' in a).map((a) => [a.key, a.mask]))
  check('回答の値: 終日OK = 全ビット / 終日NG = 0 / 未定 = UNDECIDED(未回答の null・終日NG の 0 と別の値)', v.allDay === S.FULL_MASK && v.unavailable === 0 && v.undecided === S.UNDECIDED && v.undecided !== null && v.undecided !== 0)
  check('選択中の回答: 値から判定(未定 = UNDECIDED / 未回答 = null)', A.dayAnswerOf(S.MORNING_MASK) === 'morning' && A.dayAnswerOf(S.AFTERNOON_MASK) === 'afternoon' && A.dayAnswerOf(S.FULL_MASK) === 'allDay' && A.dayAnswerOf(0) === 'unavailable' && A.dayAnswerOf(null) === null && A.dayAnswerOf(S.UNDECIDED) === 'undecided' && A.dayAnswerOf(bits(18, 19)) === 'detail')
  const r = S.playersOnDay([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], new Map([['a', 0], ['c', S.AFTERNOON_MASK], ['d', S.UNDECIDED]]))
  check('チーム全体の集計: 参加可能・未定・参加不可・未回答を区別する(未定は参加可能にも参加不可にも数えない)', r.available.map((p) => p.id).join() === 'c' && r.undecided.map((p) => p.id).join() === 'd' && r.unavailable.map((p) => p.id).join() === 'a' && r.unset.map((p) => p.id).join() === 'b')
  const counts = S.hourCounts(new Map([['c', S.AFTERNOON_MASK], ['d', S.UNDECIDED], ['a', 0]]), ['a', 'c', 'd'])
  check('未定は参加可能人数・時間帯の集計に含めない(時間帯ごとの人数・同じ時間に集まれる最大人数)', counts[12] === 1 && counts[0] === 0 && S.maxConcurrent(counts).max === 1)
  check('未定は予定に参加できる人にも数えない', S.availableForEvent([{ id: 'd' }, { id: 'c' }], new Map([['d', S.UNDECIDED], ['c', S.FULL_MASK]]), { start_time: null, end_time: null }).map((p) => p.id).join() === 'c')
  check('未定の日の入力: ブロックをタップすると時間帯の入力(未定は外れる)・終日ボタンは終日OKから・状態は undecided', S.toggleBlock(S.UNDECIDED, 9) === bits(18, 19) && S.cycleAllDay(S.UNDECIDED) === S.FULL_MASK && S.dayStatus(S.UNDECIDED) === 'undecided' && S.blockState(S.UNDECIDED, 9) === 'none' && S.setBlock(S.UNDECIDED, 0, false) === null)
}

// --- v23.4.3: 練習・大会の予定の判定(PRACTICE・GAMES 共通)と、カレンダーの参加可能人数 ---
{
  const P = await vite.ssrLoadModule('/src/lib/practiceSessions.js')
  const T = '2026-12-14'
  const held = new Set(['g-held'])
  const session = (date, games = []) => ({ session_date: date, games })
  check('予定日を過ぎたか: 前日 = 過ぎた / 当日・翌日 = 過ぎていない / 日付なし = 過ぎていない',
    P.eventPast('2026-12-13', T) && !P.eventPast(T, T) && !P.eventPast('2026-12-15', T) && !P.eventPast(null, T))
  check('練習: 過去は小要素の有無・記録の有無にかかわらず予定にしない',
    !P.sessionPlanned(session('2026-12-13'), held, T) && !P.sessionPlanned(session('2025-01-01', [{ id: 'g1', status: 'scheduled' }]), held, T) && !P.sessionPlanned(session('2026-12-13', [{ id: 'g-held' }]), held, T))
  check('練習: 当日・未来は従来どおり(記録がなければ予定、記録があれば予定にしない)',
    P.sessionPlanned(session(T), held, T) && P.sessionPlanned(session('2026-12-20', [{ id: 'g1', status: 'scheduled' }]), held, T) && !P.sessionPlanned(session(T, [{ id: 'g-held' }]), held, T))
  check('練習: 日付が変わると予定を解除する(同じ練習で today だけ変える)', P.sessionPlanned(session(T), held, T) && !P.sessionPlanned(session(T), held, '2026-12-15'))
  const sched = [{ status: 'scheduled', game_date: '2026-12-14' }]
  const fin = [{ status: 'finished', game_date: '2026-12-14' }]
  check('大会: 過去は試合の有無・状態にかかわらず予定にしない',
    !P.tournamentPlanned([], '2026-12-13', T) && !P.tournamentPlanned(sched, '2026-12-13', T) && !P.tournamentPlanned(fin, '2026-12-13', T))
  check('大会: 当日・未来は従来どおり(試合なし・開始前の試合あり = 予定、終了した試合だけ = 予定にしない)',
    P.tournamentPlanned([], T, T) && P.tournamentPlanned(sched, '2026-12-20', T) && !P.tournamentPlanned(fin, T, T))
  check('大会の予定日: 大会の日程と試合の開催日のうち最も遅い日(試合なし = 大会の日程)',
    P.tournamentLastDate({ game_date: '2026-12-10' }, [{ game_date: '2026-12-12' }, { game_date: '2026-12-11' }]) === '2026-12-12' && P.tournamentLastDate({ game_date: '2026-12-10' }, []) === '2026-12-10')
  // 参加可能人数(バッジ = playersOnDay の available の人数。上限なし)
  const N = [0, 1, 4, 5, 6, 10, 98, 99, 100, 150]
  const ok = N.every((n) => {
    const roster = Array.from({ length: n + 3 }, (_, i) => ({ id: `p${i}` }))
    const masks = new Map()
    // 時間帯がばらばら(午前だけ・午後だけ・夜だけ)でも、参加可能な人を全員数える
    for (let i = 0; i < n; i++) masks.set(`p${i}`, [S.FULL_MASK, bits(9, 10, 11), bits(13, 14, 15), bits(19, 20)][i % 4])
    masks.set(`p${n}`, S.UNDECIDED) // 未定
    masks.set(`p${n + 1}`, 0) // 終日NG
    // p{n+2} は未回答
    const d = S.playersOnDay(roster, masks)
    return d.available.length === n && d.undecided.length === 1 && d.unavailable.length === 1 && d.unset.length === 1
  })
  check('参加可能人数: 0・1・4・5・6・10・98・99・100・150人を正確に数える(時間帯が違っても数える。未定・参加不可・未回答は含めない)', ok)
  check('人数バッジの表示: 99人までは実際の人数、100人以上は「99+」',
    S.countBadgeLabel(0) === '0' && S.countBadgeLabel(5) === '5' && S.countBadgeLabel(6) === '6' && S.countBadgeLabel(98) === '98' && S.countBadgeLabel(99) === '99' && S.countBadgeLabel(100) === '99+' && S.countBadgeLabel(150) === '99+')
}

await vite.close()
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
