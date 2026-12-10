// 共有する日付を選ぶ月のカレンダー(components/schedule/ShareCalendar.jsx)の日付の計算。日付は 'YYYY-MM-DD'(端末の日付。SCHEDULE と同じ)
import { addDays } from '@/lib/schedule'
import { parseLocalDate, toDateStr } from '@/lib/dates'

export function monthStartOf(date) {
  return `${date.slice(0, 7)}-01`
}

export function shiftMonth(month, delta) {
  const d = parseLocalDate(month)
  return toDateStr(new Date(d.getFullYear(), d.getMonth() + delta, 1))
}

// 月のカレンダーの日付(日曜始まり。前後の月の日は null)
export function monthCells(month) {
  const first = parseLocalDate(month)
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const cells = Array(first.getDay()).fill(null)
  for (let i = 0; i < days; i++) cells.push(addDays(month, i))
  while (cells.length % 7) cells.push(null)
  return cells
}

