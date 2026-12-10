// 共有リンクの日付ごとの参加可能時間の回答(components/schedule/AvailabilityDayBlock.jsx)の種類と値。
import { AFTERNOON_MASK, DAY_STATUS, FULL_MASK, MORNING_MASK, UNDECIDED, dayStatus } from '@/lib/schedule'

// 値は既存の参加可能時間と同じ1時間枠のビット(lib/schedule.js):
//   午前のみOK = 0:00〜12:00 / 午後のみOK = 12:00〜22:00 / 終日OK = 全ビット / 終日NG = 0 /
//   未定 = UNDECIDED(Migration 048 の適用後は「未定」として保存し、開き直しても未定と表示する。未回答(null)とは区別する)
//   それ以外の時間帯(詳細な時間を入力した値)は「詳細な時間を入力する」を選択中として、時間帯を表示する
export const DAY_ANSWERS = [
  { key: 'morning', label: '午前のみOK', sub: '0:00〜12:00', mask: MORNING_MASK, on: 'border-emerald-600 bg-emerald-500 text-white' },
  { key: 'afternoon', label: '午後のみOK', sub: '12:00〜22:00', mask: AFTERNOON_MASK, on: 'border-emerald-600 bg-emerald-500 text-white' },
  { key: 'undecided', label: '未定', sub: '', mask: UNDECIDED, on: 'border-amber-500 bg-amber-400 text-amber-950' },
  { key: 'detail', label: '詳細な時間を入力する', sub: '', on: 'border-sky-600 bg-sky-500 text-white' },
  { key: 'allDay', label: '終日OK', sub: '', mask: FULL_MASK, on: 'border-emerald-700 bg-emerald-600 text-white' },
  { key: 'unavailable', label: '終日NG', sub: '', mask: 0, on: 'border-destructive bg-destructive text-white' },
]

// 選択中の回答(未回答 = null)
export function dayAnswerOf(mask) {
  if (mask === UNDECIDED) return 'undecided'
  if (mask == null) return null
  if (mask === MORNING_MASK) return 'morning'
  if (mask === AFTERNOON_MASK) return 'afternoon'
  const st = dayStatus(mask)
  if (st === DAY_STATUS.allDay) return 'allDay'
  if (st === DAY_STATUS.unavailable) return 'unavailable'
  return 'detail'
}

// 共有リンクのカレンダー形式の終日ボタンで選ぶ回答(components/schedule/AllDayAnswerSheet.jsx)。
//   全日OK = 全ビット(既存の終日OKと同じ)/ 未定 = UNDECIDED(hour_mask = null・undecided = true)/
//   終日NG = 0(undecided = false)/ 解除 = null(未回答。hour_mask = null・undecided = false)
export const ALL_DAY_CHOICES = [
  { key: 'allDay', label: '全日OK', mask: FULL_MASK, on: 'border-emerald-700 bg-emerald-600 text-white' },
  { key: 'undecided', label: '未定', mask: UNDECIDED, on: 'border-amber-500 bg-amber-400 text-amber-950' },
  { key: 'unavailable', label: '終日NG', mask: 0, on: 'border-destructive bg-destructive text-white' },
  { key: 'clear', label: '解除', sub: '未回答に戻す', mask: null, on: 'border-foreground/40 bg-muted text-foreground' },
]

// 現在の回答(選択肢のキー。一部の時間帯だけを入力している日は null)
export function allDayChoiceOf(mask) {
  const st = dayStatus(mask)
  if (st === DAY_STATUS.allDay) return 'allDay'
  if (st === DAY_STATUS.undecided) return 'undecided'
  if (st === DAY_STATUS.unavailable) return 'unavailable'
  if (st === DAY_STATUS.unset) return 'clear'
  return null
}
