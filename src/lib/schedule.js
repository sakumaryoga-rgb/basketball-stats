// 練習のスケジュール調整(参加可能日時・練習予定・出欠)の計算まわり。
// 参加可能日時は「選手×日付」ごとに0〜23時の1時間枠をビットで持つ(supabase/migrations/036_practice_schedule.sql)。
//   null(行なし) = 未入力 / 0 = 終日参加不可 / FULL_MASK = 終日参加可能 / それ以外 = 一部の時間帯のみ
//   UNDECIDED = 未定(Migration 048 の player_availability.undecided。DBでは hour_mask = null・undecided = true)。
//     画面の中では数値のマスクと区別するための値として持ち、時間帯の計算では「時間帯なし」として扱う(参加可能・終日NGとして数えない)
import { parseLocalDate, toDateStr } from '@/lib/dates'

export const HOURS = Array.from({ length: 24 }, (_, h) => h)
export const FULL_MASK = (1 << 24) - 1

export const DAY_STATUS = { unset: 'unset', allDay: 'allDay', partial: 'partial', unavailable: 'unavailable', undecided: 'undecided' }

// 未定(回答済みだが、参加できる時間帯はまだ決まっていない)。数値のマスクとは別の値
export const UNDECIDED = 'undecided'
export function isUndecided(value) {
  return value === UNDECIDED
}
// 時間帯の計算に使う値(未定・未入力は null)
export function asMask(value) {
  return typeof value === 'number' ? value : null
}

// [startHour, endHour) の1時間枠のビット(例: rangeMask(12, 22) = 12:00〜22:00 = 12〜21時の10枠)
export function rangeMask(startHour, endHour) {
  let m = 0
  for (let h = startHour; h < endHour; h++) m |= 1 << h
  return m
}
// 共有リンクの日付ごとの回答の「午前のみOK」(0:00〜12:00)・「午後のみOK」(12:00〜22:00)。境界の12時は午後に含め、重ならない
export const MORNING_MASK = rangeMask(0, 12)
export const AFTERNOON_MASK = rangeMask(12, 22)

export function dayStatus(mask) {
  if (mask === UNDECIDED) return DAY_STATUS.undecided
  if (mask == null) return DAY_STATUS.unset
  if (mask === 0) return DAY_STATUS.unavailable
  if (mask === FULL_MASK) return DAY_STATUS.allDay
  return DAY_STATUS.partial
}

export function hasHour(mask, hour) {
  return typeof mask === 'number' && (mask & (1 << hour)) !== 0
}

export function setHour(mask, hour, on) {
  const base = asMask(mask) ?? 0
  return on ? base | (1 << hour) : base & ~(1 << hour)
}

export function hourCount(mask) {
  let n = 0
  for (let h = 0; h < 24; h++) if (hasHour(mask, h)) n++
  return n
}

// 範囲選択(ドラッグ)の結果。0枠になったら、もともと「終日参加不可」だった日を除いて未入力に戻す
export function normalizeMask(prev, next) {
  if (next === 0 && asMask(prev) !== 0) return null
  return next
}

// 連続した時間帯を「18:00〜21:00」のような区間にまとめる
export function maskRanges(mask) {
  const ranges = []
  let start = null
  for (let h = 0; h <= 24; h++) {
    const on = h < 24 && hasHour(mask, h)
    if (on && start === null) start = h
    if (!on && start !== null) {
      ranges.push([start, h])
      start = null
    }
  }
  return ranges
}

export function formatHourRange([start, end]) {
  return `${start}:00〜${end}:00`
}

// --- 2時間ブロック(入力の単位) ---
// 入力は2時間ごとのブロック(0:00〜2:00、2:00〜4:00 … 22:00〜24:00 の12個)をタップして選択・解除する。
// データは従来どおり1時間ごとのビット(24bit)で持ち、ブロックの操作ではその2時間分だけをまとめて更新する。
// 以前の1時間単位の入力で片方の1時間だけ選ばれているブロックは「一部」として表示し、タップするまで変更しない
export const BLOCK_HOURS = 2
export const BLOCKS = Array.from({ length: 24 / BLOCK_HOURS }, (_, i) => i)

export function blockMask(block) {
  return ((1 << BLOCK_HOURS) - 1) << (block * BLOCK_HOURS)
}

export function formatBlock(block) {
  const start = block * BLOCK_HOURS
  return `${String(start).padStart(2, '0')}:00〜${String(start + BLOCK_HOURS).padStart(2, '0')}:00`
}

// 'full'(2時間とも参加可能)/ 'partial'(1時間だけ。以前の1時間単位の入力)/ 'none'
export function blockState(mask, block) {
  if (typeof mask !== 'number') return 'none'
  const bits = mask & blockMask(block)
  if (bits === 0) return 'none'
  return bits === blockMask(block) ? 'full' : 'partial'
}

// タップしたときの新しい値: 選択済みなら解除、未選択・一部なら2時間とも選択。ほかの時間帯のビットは変えない。
// すべての時間帯が未選択になったら、もともと「終日参加不可」だった日を除いて未入力に戻す
export function toggleBlock(mask, block) {
  const base = asMask(mask) ?? 0
  const next = blockState(mask, block) === 'full' ? base & ~blockMask(block) : base | blockMask(block)
  return normalizeMask(mask, next)
}

// 終日ボタンの3段階の切り替え: 未回答 → 終日OK → 終日NG → 未回答。
// 一部の時間帯だけ入力されている日は、最初のタップで終日OKにする(1日分を上書きする)。
// 未回答(null = 行なし)と終日NG(0)は別の値として扱う
export function cycleAllDay(mask) {
  const st = dayStatus(mask) // 未定は未回答と同じく、最初のタップで終日OK
  if (st === DAY_STATUS.allDay) return 0
  if (st === DAY_STATUS.unavailable) return null
  return FULL_MASK
}

// なぞる操作で、1つのブロックを選択(on)・解除(off)した値。すでにその状態なら同じ値を返す(反転しない)
export function setBlock(mask, block, on) {
  const base = asMask(mask) ?? 0
  const next = on ? base | blockMask(block) : base & ~blockMask(block)
  if (next === base && typeof mask === 'number') return mask
  return normalizeMask(mask, next)
}

// --- 週・日付 ---

// PRACTICEカレンダーと同じ日曜始まり
export function weekStartOf(dateStr) {
  const d = parseLocalDate(dateStr)
  d.setDate(d.getDate() - d.getDay())
  return toDateStr(d)
}

export function addDays(dateStr, days) {
  const d = parseLocalDate(dateStr)
  d.setDate(d.getDate() + days)
  return toDateStr(d)
}

export function weekDates(weekStart) {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
}

export function todayStr() {
  return toDateStr(new Date())
}

// --- 練習予定の時刻 ('HH:MM:SS' / 'HH:MM' / null) ---

export function trimTime(t) {
  return t ? t.slice(0, 5) : ''
}

function minutesOf(t) {
  if (!t) return null
  const [h, m] = t.split(':').map(Number)
  return h * 60 + (m || 0)
}

// 予定がかかる1時間枠 [開始枠, 終了枠)。時刻未定ならnull
export function eventHourSpan(event) {
  const start = minutesOf(event.start_time)
  if (start == null) return null
  const endRaw = minutesOf(event.end_time)
  const end = endRaw == null || endRaw <= start ? start + 60 : endRaw
  return [Math.floor(start / 60), Math.min(24, Math.ceil(end / 60))]
}

// 予定の開始・終了(0時からの分)。時刻未定ならnull。終了未定・開始以前の終了は開始の1時間後として扱う
export function eventMinuteSpan(event) {
  const start = minutesOf(event.start_time)
  if (start == null) return null
  const endRaw = minutesOf(event.end_time)
  const end = endRaw == null || endRaw <= start ? start + 60 : endRaw
  return [start, Math.min(24 * 60, end)]
}

// 週間グリッドで縦列全体を覆う終日の予定: 開始・終了の両方が未設定の練習・大会。DBの時刻は null のまま(0:00・24:00 などで上書きしない)。
// 公式戦(個別の試合。大会内の試合は時刻を持たない)は対象外で、時刻がなければ従来どおり日付の見出しの下に表示する
export function isAllDayEvent(event) {
  return !event.start_time && !event.end_time && event.kind !== 'official'
}

// 週間グリッドで予定を表示する範囲(0時からの分)。終日の予定(練習・大会)は表示上だけ 0:00〜24:00 の縦列全体、
// 時刻のある予定は eventMinuteSpan と同じ。時刻のない公式戦・開始が未設定で終了だけある予定は null(従来どおり日付の見出しの下に表示する)
export function eventDisplaySpan(event) {
  if (isAllDayEvent(event)) return [0, 24 * 60]
  return eventMinuteSpan(event)
}

// 同じ日に時間が重なる予定を横に並べるための列の割り当て。戻り値: Map(eventId -> { lane, lanes })。
// 終日の予定も 0:00〜24:00 の予定として並べる(同じ日のほかの予定と横に分け合う)
export function eventLanes(events) {
  const timed = events
    .map((e) => ({ e, span: eventDisplaySpan(e) }))
    .filter((x) => x.span)
    .sort((a, b) => a.span[0] - b.span[0] || a.span[1] - b.span[1])
  const result = new Map()
  let group = []
  let groupEnd = -1
  const flush = () => {
    const laneEnds = []
    for (const x of group) {
      let lane = laneEnds.findIndex((end) => end <= x.span[0])
      if (lane < 0) lane = laneEnds.length
      laneEnds[lane] = x.span[1]
      result.set(x.e.id, { lane, lanes: 0 })
    }
    for (const x of group) result.get(x.e.id).lanes = laneEnds.length
    group = []
  }
  for (const x of timed) {
    if (group.length && x.span[0] >= groupEnd) flush()
    group.push(x)
    groupEnd = Math.max(groupEnd, x.span[1])
  }
  if (group.length) flush()
  return result
}

// 開始・終了の両方が未設定の予定は「終日」(練習・大会・公式戦で共通。週間グリッドでは 0:00〜24:00 の縦列全体に表示する)
export function formatEventTime(event) {
  if (!event.start_time && !event.end_time) return '終日'
  if (!event.start_time) return '時間未定'
  return event.end_time ? `${trimTime(event.start_time)}〜${trimTime(event.end_time)}` : `${trimTime(event.start_time)}〜`
}

// 開始・終了時刻の入力チェック。日付をまたぐ練習は扱わない(終了は開始より後)
export function validateTimes(startTime, endTime) {
  if (!startTime && endTime) return '終了時刻を入れる場合は開始時刻も入力してください'
  if (startTime && endTime && minutesOf(endTime) <= minutesOf(startTime)) {
    return '終了時刻は開始時刻より後にしてください(日付をまたぐ練習は登録できません)'
  }
  return ''
}

// 回答したときの開催日・開始/終了時刻・場所。これが変わったら、それまでの回答は「変更前の回答」として
// 再確認の対象にする(回答自体は消さない)。場所は前後の空白を無視して比べる
export function scheduleKey(event) {
  return `${event.game_date}|${trimTime(event.start_time)}|${trimTime(event.end_time)}|${(event.location ?? '').trim()}`
}

// --- 出欠のメモ(migration 043 の event_attendance.note) ---
// 練習・大会ごと、選手ごとに1件。任意入力で、空文字・空白だけは未設定(null)として扱う。上限はDBの制約と同じ
export const NOTE_MAX = 300

// 前後の空白(全角スペースを含む)を除き、空なら null。文字数の上限はDB・入力欄で確認する(ここでは切り詰めない)
export function normalizeNote(text) {
  if (text == null) return null
  const trimmed = String(text).replace(/^[\s　﻿]+|[\s　﻿]+$/g, '')
  return trimmed === '' ? null : trimmed
}

// メモを入力できる予定(練習・大会)。公式戦(個別の試合)にはメモを付けない(DBの制約と同じ)
export function noteAllowed(event) {
  return event?.kind === 'practice' || event?.kind === 'tournament'
}

// 大会(tournaments)が予定に入る日。大会の日程(game_date)と、その大会に属する公式戦の開催日(重複は1つ)。
// 試合がまだない大会も、大会の日程に表示する。戻り値: Map(date -> Map(tournamentId -> { tournament, games }))
export function tournamentsByDate(tournaments = [], officialGames = []) {
  const map = new Map()
  const byId = new Map(tournaments.map((t) => [t.id, t]))
  const add = (date, tournamentId, tournament, game) => {
    if (!date) return
    if (!map.has(date)) map.set(date, new Map())
    const day = map.get(date)
    if (!day.has(tournamentId)) day.set(tournamentId, { tournament, games: [] })
    if (game) day.get(tournamentId).games.push(game)
  }
  for (const t of tournaments) add(t.game_date, t.id, t, null)
  for (const g of officialGames) add(g.game_date, g.tournament_id ?? `game:${g.id}`, g.tournament_id ? (byId.get(g.tournament_id) ?? null) : null, g)
  return map
}

// PRACTICEのカレンダーで日付をタップしたときの行き先(個人のスケジュール調整は開かない)。
//   予定がある日: その予定の既存の画面(練習 = 練習(親)の画面、大会 = 大会の画面、大会に属さない公式戦 = 試合の画面)。
//     同じ練習(親)のスクリメージ・シューティングは1つの練習、同じ大会(試合がまだない大会も含む)は1つの大会として扱う。複数あるときは選ぶ(開始時刻順)
//   予定がない日: チーム全体の予定(その日を選んだ状態。選手の選択は不要)
// sessions: 練習(親)(session_date)。officialGames: 公式戦(game_date・tournament_id)。tournaments: 大会(game_date・name)
export function practiceDayAction(date, { sessions = [], officialGames = [], tournaments = [] } = {}) {
  const targets = []
  for (const s of sessions) {
    if (s.session_date !== date) continue
    targets.push({ key: `session:${s.id}`, kind: 'practice', url: `/practice/sessions/${encodeURIComponent(s.id)}`, session: s, start: s.start_time })
  }
  for (const [id, { tournament, games }] of tournamentsByDate(tournaments, officialGames).get(date) ?? new Map()) {
    const starts = [tournament?.start_time, ...games.map((g) => g.start_time)].filter(Boolean).sort()
    if (id.startsWith('game:')) targets.push({ key: id, kind: 'official', url: `/games/${games[0].id}`, game: games[0], start: games[0].start_time })
    else targets.push({ key: `tournament:${id}`, kind: 'tournament', url: `/games/t/${id}`, tournamentId: id, tournament, games, start: starts[0] ?? null })
  }
  targets.sort((a, b) => (a.start ?? '99').localeCompare(b.start ?? '99'))
  if (targets.length === 0) return { type: 'team', url: `/practice/schedule?mode=team&date=${date}` }
  if (targets.length === 1) return { type: 'open', url: targets[0].url }
  return { type: 'choose', targets }
}

// 予定の種類の表示(練習(親)= PRACTICE、公式戦 = GAME)
export function eventTypeLabel(event) {
  if (event?.kind === 'tournament') return 'TOURNAMENT'
  return event?.kind === 'official' ? 'GAME' : 'PRACTICE'
}

// --- 集計 ---

// masksByPlayer: Map(playerId -> mask) のその日の分。rosterIdsにいない(削除済み・ゲスト)選手は数えない
export function hourCounts(masksByPlayer, rosterIds) {
  const counts = new Array(24).fill(0)
  for (const id of rosterIds) {
    const mask = masksByPlayer.get(id)
    if (!mask) continue
    for (let h = 0; h < 24; h++) if (hasHour(mask, h)) counts[h]++
  }
  return counts
}

// その日に「同じ時間帯に」集まれる最大人数と、その時間帯。午前5人+夜5人を10人とは数えない
export function maxConcurrent(counts) {
  let max = 0
  let hour = null
  counts.forEach((c, h) => {
    if (c > max) {
      max = c
      hour = h
    }
  })
  return { max, hour }
}


// その日の参加可能状況(チーム全体の日付単位の表示)。
//   available: その日に一部でも参加可能な時間帯を登録している選手(終日OKを含む)
//   unavailable: 終日NG(参加可能な時間帯がない回答)
//   undecided: 未定(回答済み。参加可能の人数・時間帯の集計には含めない)
//   unset: 未回答
export function playersOnDay(roster, masksByPlayer) {
  const available = []
  const undecided = []
  const unavailable = []
  const unset = []
  for (const p of roster) {
    const mask = masksByPlayer.get(p.id)
    if (mask === UNDECIDED) undecided.push(p)
    else if (typeof mask !== 'number') unset.push(p)
    else if (mask !== 0) available.push(p)
    else unavailable.push(p)
  }
  return { available, undecided, unavailable, unset }
}

// PRACTICE のカレンダーの人数バッジの表示(99人までは実際の人数、100人以上は「99+」。実際の人数は日付の詳細の画面で確認する)
export function countBadgeLabel(n) {
  return n > 99 ? '99+' : String(n)
}

// 予定の時間帯すべてに参加可能な選手(時間未定の予定は、その日に参加可能な時間がある選手)
export function availableForEvent(roster, masksByPlayer, event) {
  const span = eventHourSpan(event)
  return roster.filter((p) => {
    const mask = asMask(masksByPlayer.get(p.id))
    if (!mask) return false
    if (!span) return true
    for (let h = span[0]; h < span[1]; h++) if (!hasHour(mask, h)) return false
    return true
  })
}

// 出欠の集計。roster外(削除済み)の回答は数えない。
// 予定の日時・場所が変わる前の回答(stale)は、現在の予定に対する回答と混ざらないよう別に分け、
// ○△×の人数には含めない(groups.stale に入り、本人が回答し直すと通常の回答になる)
export function attendanceSummary(roster, responsesByPlayer, event) {
  const key = scheduleKey(event)
  const groups = { yes: [], maybe: [], no: [], none: [], stale: [] }
  const previous = new Map() // 変更前の回答: playerId -> response
  for (const p of roster) {
    const r = responsesByPlayer.get(p.id)
    if (!r?.response) groups.none.push(p)
    else if (r.schedule_key !== key) {
      groups.stale.push(p)
      previous.set(p.id, r.response)
    } else groups[r.response].push(p)
  }
  return { groups, previous }
}
