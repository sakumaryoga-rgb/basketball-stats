import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Flame } from 'lucide-react'
import { cn } from '@/lib/utils'
import { parseLocalDate, toDateStr } from '@/lib/dates'
import { useAvailability } from '@/hooks/useAvailability'
import { useAttendance } from '@/hooks/useAttendance'
import { attendingByDate, hourCounts, maxConcurrent } from '@/lib/schedule'
import { officialAsEvent, sessionAsEvent, sessionHeld } from '@/lib/practiceSessions'

// 日本のカレンダーアプリと同じ日曜始まりにする(見慣れた並びと揃えるため)
const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']

function sundayOf(d) {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  s.setDate(s.getDate() - s.getDay())
  return s
}

// 練習(親)と公式戦を、実際の月間カレンダーに日付入りで並べるヒーローカード。体育館の床(ウッド)をイメージした背景。
// 日付の表示:
//   練習 = 記録のある練習(スクリメージ・シューティングのどれかに記録がある)。塗りつぶし
//   公式戦 = その日に公式戦がある。金色の点
//   予定 = まだ記録のない練習・公式戦(今後の予定や、予定として作っただけのもの)。点線の枠(練習の塗りつぶし・公式戦の点と併用)
//   今日 = 枠線(ほかの表示と併用)
// 各日付の人数バッジ:
//   練習・公式戦がある日 = その日の練習・公式戦に「参加」と回答した人数(同じ日に予定が複数あっても同じメンバーは1人として数える)
//   練習予定がない今日以降の日 = 参加可能日時から求めた「同じ時間帯に参加できる最大人数」(時間帯の違う人を足し合わせない)
// availabilityBackend: 参加可能人数・出欠を表示するときのデータ取得先('supabase' | 'demo')。
// 有料機能を利用できないチームでは null を渡し、人数は表示しない(カレンダー自体は無料)
// sessions: 練習(親)の一覧(usePracticeSessions)。heldIds: 記録のあるスクリメージ・シューティングのID(useHeldSessions)
export function PracticeHeatmap({ sessions, officialGames = [], heldIds, teamId, roster = [], onDayClick, availabilityBackend = null }) {
  // 表示中の月(0 = 今月、-1 = 先月、1 = 来月 ...)。練習の予定を立てるため未来の月にも進める
  const [monthOffset, setMonthOffset] = useState(0)
  const monthFirst = new Date(new Date().getFullYear(), new Date().getMonth() + monthOffset, 1)
  const monthFrom = toDateStr(monthFirst)
  const monthTo = toDateStr(new Date(monthFirst.getFullYear(), monthFirst.getMonth() + 1, 0))
  const { byDate: availabilityByDate } = useAvailability(availabilityBackend, teamId, monthFrom, monthTo, roster)
  // 表示中の月の練習・公式戦と、その出欠(SCHEDULEと同じ取得・集計。仮の練習(040の適用前)には出欠がない)。
  // 同じ日に練習と公式戦、複数の公式戦があっても、日付の参加人数では同じ選手を1人として数える
  const monthEvents = useMemo(
    () => [
      ...sessions.filter((s) => !s.virtual && s.session_date >= monthFrom && s.session_date <= monthTo).map(sessionAsEvent),
      ...officialGames.filter((g) => g.game_date >= monthFrom && g.game_date <= monthTo).map(officialAsEvent),
    ],
    [sessions, officialGames, monthFrom, monthTo]
  )
  const { byEvent: attendanceByEvent } = useAttendance(availabilityBackend, teamId, monthEvents, roster)
  const attendingMap = useMemo(() => attendingByDate(monthEvents, attendanceByEvent, roster), [monthEvents, attendanceByEvent, roster])
  // 日付ごとの { max: 同じ時間帯に参加できる最大人数, entered: その日を入力済みの人数 }。
  // max=0でも、入力済みの人がいれば「全員参加不可」(0人)、誰もいなければ「未入力」として区別する
  const maxByDate = useMemo(() => {
    const ids = roster.map((p) => p.id)
    const idSet = new Set(ids)
    const map = new Map()
    for (const [date, masks] of availabilityByDate) {
      const entered = [...masks.keys()].filter((id) => idSet.has(id)).length
      map.set(date, { max: maxConcurrent(hourCounts(masks, ids)).max, entered })
    }
    return map
  }, [availabilityByDate, roster])
  const rosterSize = roster.length
  const todayKey = toDateStr(new Date())

  const { year, month, weeks, monthCount, weekStreak, total } = useMemo(() => {
    const now = new Date()
    const nowStr = toDateStr(now)
    // 練習回数・WEEK STREAKは、記録のある練習(親)の数(予定として作っただけの練習は数えない)
    const held = sessions.filter((s) => sessionHeld(s, heldIds))
    const byDate = new Map()
    const entryOf = (date) => byDate.get(date) ?? byDate.set(date, { practice: 0, official: 0, planned: 0 }).get(date)
    for (const s of sessions) {
      const entry = entryOf(s.session_date)
      if (sessionHeld(s, heldIds)) entry.practice++
      else entry.planned++
    }
    for (const g of officialGames) {
      if (!g.game_date) continue
      const entry = entryOf(g.game_date)
      entry.official++
      if (g.status === 'scheduled') entry.planned++
    }

    const first = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1)
    const year = first.getFullYear()
    const month = first.getMonth()
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const cells = []
    for (let i = 0; i < first.getDay(); i++) cells.push(null)
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day)
      const key = toDateStr(date)
      const entry = byDate.get(key)
      cells.push({
        key,
        day,
        weekday: date.getDay(),
        practice: entry?.practice ?? 0,
        official: entry?.official ?? 0,
        planned: entry?.planned ?? 0,
        isToday: key === nowStr,
        isFuture: key > nowStr,
      })
    }
    while (cells.length % 7 !== 0) cells.push(null)
    const weeks = []
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))

    const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`
    const monthCount = held.filter((s) => s.session_date.startsWith(monthPrefix)).length

    // 今週から遡って、練習のある週(日〜土)が何週続いているか(今週がまだ0回なら先週から数える)
    const weekKeys = new Set(held.map((s) => toDateStr(sundayOf(parseLocalDate(s.session_date)))))
    const cursor = sundayOf(now)
    if (!weekKeys.has(toDateStr(cursor))) cursor.setDate(cursor.getDate() - 7)
    let weekStreak = 0
    while (weekKeys.has(toDateStr(cursor))) {
      weekStreak++
      cursor.setDate(cursor.getDate() - 7)
    }
    return { year, month, weeks, monthCount, weekStreak, total: held.length }
  }, [sessions, officialGames, monthOffset, heldIds])

  return (
    <div
      className="relative overflow-hidden rounded-2xl p-4 text-[oklch(0.3_0.06_55)] shadow-md animate-rise-in"
      style={{
        background:
          'repeating-linear-gradient(90deg, oklch(0.86 0.07 70) 0 38px, oklch(0.83 0.075 68) 38px 40px), oklch(0.86 0.07 70)',
      }}
    >
      <div className="absolute inset-x-0 top-0 h-1 bg-primary" />
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-heading text-[10px] tracking-[0.2em] opacity-70">
            {monthOffset === 0 ? 'THIS MONTH' : `${year}.${month + 1}`}
          </p>
          <p className="font-heading text-5xl leading-none tabular-nums">
            {monthCount}
            <span className="ml-1 text-base">SESSIONS</span>
          </p>
          <p className="mt-1 text-[11px] opacity-80">通算 {total} 回の練習を記録</p>
        </div>
        <div className="flex flex-col items-center rounded-xl bg-white/50 px-3 py-2 backdrop-blur-sm">
          <Flame className={cn('size-5', weekStreak > 0 ? 'text-primary' : 'opacity-30')} />
          <span className="font-heading text-2xl leading-none tabular-nums">{weekStreak}</span>
          <span className="font-heading text-[9px] tracking-widest opacity-70">WEEK STREAK</span>
        </div>
      </div>

      <div className="mt-3 rounded-xl bg-white/55 p-2.5 backdrop-blur-sm">
        <div className="mb-1 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setMonthOffset((m) => m - 1)}
            aria-label="前の月"
            className="-m-1.5 flex size-10 items-center justify-center rounded-full hover:bg-white/60 active:scale-90"
          >
            <ChevronLeft className="size-4" />
          </button>
          <p className="text-sm font-bold tabular-nums">
            {year}年{month + 1}月
          </p>
          <button
            type="button"
            onClick={() => setMonthOffset((m) => m + 1)}
            aria-label="次の月"
            className="-m-1.5 flex size-10 items-center justify-center rounded-full hover:bg-white/60 active:scale-90"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-bold">
          {DAY_LABELS.map((l, i) => (
            <span key={l} className={cn(i === 0 ? 'text-red-600' : i === 6 ? 'text-blue-600' : 'opacity-60')}>
              {l}
            </span>
          ))}
        </div>
        <div key={`${year}-${month}`} className="flex flex-col gap-1 animate-in fade-in duration-200">
          {weeks.map((cells, w) => (
            <div key={w} className="grid grid-cols-7 gap-1">
              {cells.map((cell, i) => {
                if (!cell) return <div key={`empty-${i}`} />
                const count = cell.practice
                const hasEvents = count + cell.planned > 0 || cell.official > 0
                // 練習予定がある日は「参加」と回答した人数。出欠を使えないチームでは表示しない
                const attending = availabilityBackend && hasEvents ? (attendingMap.get(cell.key)?.size ?? 0) : null
                // 参加可能人数は日程を決めるための情報なので、練習予定のない今日以降の日付だけに表示する
                const avail = !hasEvents && cell.key >= todayKey ? maxByDate.get(cell.key) : null
                const max = avail?.max ?? 0
                const allUnavailable = !!avail && avail.entered > 0 && max === 0
                const ratio = rosterSize ? max / rosterSize : 0
                return (
                  <button
                    type="button"
                    key={cell.key}
                    onClick={() => onDayClick?.(cell.key)}
                    aria-label={`${cell.key} ${cell.practice ? `練習${cell.practice}回・` : ''}${cell.official ? `公式戦${cell.official}試合・` : ''}${cell.planned ? `予定${cell.planned}件・` : ''}${attending != null ? `参加${attending}人` : avail ? (allUnavailable ? '入力した全員が参加不可' : `同じ時間帯に参加できる最大${max}人`) : '参加可能日時は未入力'}。タップでスケジュールを開く`}
                    className={cn(
                      'press relative flex h-10 flex-col items-center justify-center rounded-md text-xs font-bold tabular-nums leading-none',
                      count > 0
                        ? 'bg-primary text-primary-foreground'
                        : max > 0
                          ? ratio >= 0.75
                            ? 'bg-emerald-500 text-white'
                            : ratio >= 0.5
                              ? 'bg-emerald-400/60'
                              : ratio >= 0.25
                                ? 'bg-emerald-300/50'
                                : 'bg-emerald-200/50'
                          : cell.isFuture
                            ? 'bg-white/30'
                            : 'bg-white/70',
                      count === 0 && max === 0 && cell.weekday === 0 && 'text-red-600',
                      count === 0 && max === 0 && cell.weekday === 6 && 'text-blue-600',
                      cell.isToday && 'ring-2 ring-secondary ring-offset-1 ring-offset-white/0',
                      cell.planned > 0 && (count > 0 ? 'outline-2 outline-dashed outline-white/90 -outline-offset-4' : 'outline-2 outline-dashed outline-primary -outline-offset-2')
                    )}
                    data-practice={count > 0 || undefined}
                    data-official={cell.official > 0 || undefined}
                    data-planned={cell.planned > 0 || undefined}
                    data-today={cell.isToday || undefined}
                  >
                    {cell.day}
                    {cell.official > 0 && <span className="mt-1 size-1.5 rounded-full bg-chart-3 ring-1 ring-black/10" />}
                    {attending > 0 && (
                      <span
                        data-testid={`attending-${cell.key}`}
                        className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-secondary px-0.5 font-heading text-[9px] leading-none text-secondary-foreground ring-1 ring-white/80"
                      >
                        {attending}
                      </span>
                    )}
                    {(max > 0 || allUnavailable) && (
                      <span
                        className={cn(
                          'absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-0.5 font-heading text-[9px] leading-none ring-1 ring-white/80',
                          max > 0 ? 'bg-secondary text-secondary-foreground' : 'bg-white text-destructive'
                        )}
                      >
                        {max}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[10px] opacity-75" data-testid="calendar-legend">
          <span className="flex items-center gap-1">
            <span className="flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-secondary px-0.5 font-heading text-[9px] text-secondary-foreground">8</span>
            {availabilityBackend ? '参加人数' : '同じ時間に参加できる最大人数'}
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-sm bg-primary" />
            練習
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-chart-3 ring-1 ring-black/10" />
            公式戦
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-sm outline-2 outline-dashed outline-primary" />
            予定
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-sm ring-2 ring-secondary" />
            今日
          </span>
        </div>
      </div>
    </div>
  )
}
