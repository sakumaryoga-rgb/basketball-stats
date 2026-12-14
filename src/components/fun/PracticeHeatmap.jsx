import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Flame, Share2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { parseLocalDate, toDateStr } from '@/lib/dates'
import { useAvailability } from '@/hooks/useAvailability'
import { countBadgeLabel, playersOnDay, tournamentsByDate } from '@/lib/schedule'
import { eventPast, sessionHeld } from '@/lib/practiceSessions'
import { useToday } from '@/hooks/useToday'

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
//   大会・公式戦 = その日に大会がある(大会の日程・大会の公式戦の開催日。試合がまだない大会も含む。同じ大会は1つ)。金色の点
//   予定 = 今日以降の、まだ記録のない練習・公式戦(今後の予定や、予定として作っただけのもの)。点線の枠(練習の塗りつぶし・公式戦の点と併用)。
//     予定日を過ぎた練習・大会は、スクリメージ・シューティング・試合の作成や記録の有無にかかわらず予定にしない(sessionPlanned・tournamentPlanned と同じ判定)。
//     記録のない過去の練習は、練習の日として塗りつぶす(練習回数・WEEK STREAK は従来どおり記録のある練習だけを数える)
//   今日 = 枠線(ほかの表示と併用)
// 各日付の人数バッジ:
//   練習・公式戦がある日 = 表示しない(出欠の回答者・参加人数はカレンダーに出さない。練習の参加状況は練習(親)の画面で確認する)
//   練習予定がない今日以降の日 = 参加可能人数(その日に一部でも参加可能な時間帯を登録している選手の数。日付の詳細の画面の「参加可能 N人」と同じ集計)。
//     人数の上限は設けない(100人以上は「99+」と表示し、実際の人数と参加者は日付の詳細の画面で確認する)。
//     参加可能な人が1人以上いる日だけ表示する(参加不可(NG)・未定・未回答の人数はカレンダーに出さない。内訳は日付の詳細の画面で確認する)
// availabilityBackend: 参加可能人数を表示するときのデータ取得先('supabase' | 'demo')。
// 有料機能を利用できないチームでは null を渡し、人数は表示しない(カレンダー自体は無料)
// sessions: 練習(親)の一覧(usePracticeSessions)。heldIds: 記録のあるスクリメージ・シューティングのID(useHeldSessions)
// onShare: スケジュールの共有(WEEK STREAK の左の共有ボタン)。共有できるチーム(プロ版の利用権限・共有リンクが使える)だけ渡す
// today: 今日の日付(useToday。省略時はこの部品の中で求める)
export function PracticeHeatmap({ sessions, officialGames = [], tournaments = [], heldIds, teamId, roster = [], onDayClick, availabilityBackend = null, onShare = null, today: todayProp = null }) {
  const todayOwn = useToday()
  const todayKey = todayProp ?? todayOwn
  // 表示中の月(0 = 今月、-1 = 先月、1 = 来月 ...)。練習の予定を立てるため未来の月にも進める
  const [monthOffset, setMonthOffset] = useState(0)
  const todayDate = parseLocalDate(todayKey)
  const monthFirst = new Date(todayDate.getFullYear(), todayDate.getMonth() + monthOffset, 1)
  const monthFrom = toDateStr(monthFirst)
  const monthTo = toDateStr(new Date(monthFirst.getFullYear(), monthFirst.getMonth() + 1, 0))
  const { byDate: availabilityByDate } = useAvailability(availabilityBackend, teamId, monthFrom, monthTo, roster)
  // 日付ごとの参加可能人数(playersOnDay の available。未定・終日NG・未回答は数えない。上限なし)
  const availableByDate = useMemo(() => {
    const map = new Map()
    for (const [date, masks] of availabilityByDate) map.set(date, playersOnDay(roster, masks).available.length)
    return map
  }, [availabilityByDate, roster])
  const rosterSize = roster.length

  const { year, month, weeks, monthCount, weekStreak, total } = useMemo(() => {
    const now = parseLocalDate(todayKey)
    const nowStr = todayKey
    // 練習回数・WEEK STREAKは、記録のある練習(親)の数(予定として作っただけの練習は数えない)
    const held = sessions.filter((s) => sessionHeld(s, heldIds))
    const byDate = new Map()
    const entryOf = (date) => byDate.get(date) ?? byDate.set(date, { practice: 0, official: 0, planned: 0 }).get(date)
    for (const s of sessions) {
      const entry = entryOf(s.session_date)
      // 記録のある練習、または予定日を過ぎた練習(記録がなくても予定にしない) = 練習の日。今日以降の記録のない練習 = 予定
      if (sessionHeld(s, heldIds) || eventPast(s.session_date, nowStr)) entry.practice++
      else entry.planned++
    }
    // 大会(大会の日程と、その大会の公式戦の開催日)。同じ日の同じ大会は1件。まだ記録のない(予定の)試合がある、または試合がまだない大会は「予定」
    for (const [date, day] of tournamentsByDate(tournaments, officialGames)) {
      const entry = entryOf(date)
      for (const { games } of day.values()) {
        entry.official++
        // 予定日を過ぎた日は、試合の作成・記録の有無にかかわらず予定にしない
        if (!eventPast(date, nowStr) && (games.length === 0 || games.some((g) => g.status === 'scheduled'))) entry.planned++
      }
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
  }, [sessions, officialGames, tournaments, monthOffset, heldIds, todayKey])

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
        <div className="min-w-0">
          <p className="font-heading text-[10px] tracking-[0.2em] opacity-70">
            {monthOffset === 0 ? 'THIS MONTH' : `${year}.${month + 1}`}
          </p>
          <p className="font-heading text-5xl leading-none tabular-nums">
            {monthCount}
            <span className="ml-1 text-base">SESSIONS</span>
          </p>
          <p className="mt-1 text-[11px] opacity-80">通算 {total} 回の練習を記録</p>
        </div>
        <div className="flex shrink-0 items-start gap-2">
          {onShare && (
            <button
              type="button"
              onClick={onShare}
              aria-label="スケジュールを共有"
              className="press flex size-11 items-center justify-center rounded-xl bg-white/50 backdrop-blur-sm hover:bg-white/70"
              data-testid="practice-share"
            >
              <Share2 className="size-5" />
            </button>
          )}
          <div className="flex flex-col items-center rounded-xl bg-white/50 px-3 py-2 backdrop-blur-sm">
            <Flame className={cn('size-5', weekStreak > 0 ? 'text-primary' : 'opacity-30')} />
            <span className="font-heading text-2xl leading-none tabular-nums">{weekStreak}</span>
            <span className="font-heading text-[9px] tracking-widest opacity-70">WEEK STREAK</span>
          </div>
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
                // 参加可能人数は日程を決めるための情報なので、練習予定のない今日以降の日付だけに表示する
                const max = !hasEvents && cell.key >= todayKey ? (availableByDate.get(cell.key) ?? 0) : 0
                const ratio = rosterSize ? max / rosterSize : 0
                return (
                  <button
                    type="button"
                    key={cell.key}
                    onClick={() => onDayClick?.(cell.key)}
                    aria-label={`${cell.key} ${cell.practice ? `練習${cell.practice}回・` : ''}${cell.official ? `大会${cell.official}件・` : ''}${cell.planned ? `予定${cell.planned}件・` : ''}${max > 0 ? `参加可能${max}人` : '参加可能な人はまだいません'}。タップで予定・参加状況を開く`}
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
                    {max > 0 && (
                      <span
                        className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center whitespace-nowrap justify-center rounded-full bg-secondary px-0.5 font-heading text-[9px] leading-none text-secondary-foreground ring-1 ring-white/80"
                        data-testid="calendar-available-badge"
                        data-count={max}
                      >
                        {countBadgeLabel(max)}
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
            参加可能人数
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-sm bg-primary" />
            練習
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-chart-3 ring-1 ring-black/10" />
            大会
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
