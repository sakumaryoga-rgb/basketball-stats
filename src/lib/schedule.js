// 練習のスケジュール調整(参加可能日時・練習予定・出欠)の計算まわり。
// 参加可能日時は「選手×日付」ごとに0〜23時の1時間枠をビットで持つ(supabase/migrations/036_practice_schedule.sql)。
//   null(行なし) = 未入力 / 0 = 終日参加不可 / FULL_MASK = 終日参加可能 / それ以外 = 一部の時間帯のみ
import { parseLocalDate, toDateStr } from '@/lib/dates'

export const HOURS = Array.from({ length: 24 }, (_, h) => h)
export const FULL_MASK = (1 << 24) - 1

export const DAY_STATUS = { unset: 'unset', allDay: 'allDay', partial: 'partial', unavailable: 'unavailable' }

export function dayStatus(mask) {
  if (mask == null) return DAY_STATUS.unset
  if (mask === 0) return DAY_STATUS.unavailable
  if (mask === FULL_MASK) return DAY_STATUS.allDay
  return DAY_STATUS.partial
}

export function hasHour(mask, hour) {
  return mask != null && (mask & (1 << hour)) !== 0
}

export function setHour(mask, hour, on) {
  const base = mask ?? 0
  return on ? base | (1 << hour) : base & ~(1 << hour)
}

export function hourCount(mask) {
  let n = 0
  for (let h = 0; h < 24; h++) if (hasHour(mask, h)) n++
  return n
}

// 範囲選択(ドラッグ)の結果。0枠になったら、もともと「終日参加不可」だった日を除いて未入力に戻す
export function normalizeMask(prev, next) {
  if (next === 0 && prev !== 0) return null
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

export function formatEventTime(event) {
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

export function eventTypeLabel(event) {
  return event.game_type === 'shooting' ? 'SHOOTING' : 'SCRIMMAGE'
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

// ある1時間枠についての、選手の状態: 参加可能 / 参加不可(その日は入力済みでこの枠は不可) / 未入力
export function playersAtHour(roster, masksByPlayer, hour) {
  const available = []
  const unavailable = []
  const unset = []
  for (const p of roster) {
    const mask = masksByPlayer.get(p.id)
    if (mask == null) unset.push(p)
    else if (hasHour(mask, hour)) available.push(p)
    else unavailable.push(p)
  }
  return { available, unavailable, unset }
}

// 予定の時間帯すべてに参加可能な選手(時間未定の予定は、その日に参加可能な時間がある選手)
export function availableForEvent(roster, masksByPlayer, event) {
  const span = eventHourSpan(event)
  return roster.filter((p) => {
    const mask = masksByPlayer.get(p.id)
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
