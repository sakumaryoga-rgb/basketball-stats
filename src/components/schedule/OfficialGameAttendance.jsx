import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Vote } from 'lucide-react'
import { useScheduleBackend } from '@/hooks/useScheduleBackend'
import { useEntitlements } from '@/hooks/useEntitlements'
import { useAttendance } from '@/hooks/useAttendance'
import { officialAsEvent } from '@/lib/practiceSessions'
import { teamRoster } from '@/lib/roster'
import { AttendanceLine } from '@/components/practice/PracticeSessionCard'

// 公式戦の出欠(GAMESの試合詳細)。スケジュール機能を使えるチームで、回答した人がいるときだけ表示する。
// 出欠の「参加」と、実際に試合に出場した選手(スタッツ・出場時間)は別のもの。記録を始めるのに出欠は必要ない
export function OfficialGameAttendance({ teamId, game, players }) {
  const { backend } = useScheduleBackend()
  const { feature } = useEntitlements(teamId, backend)
  const attendanceBackend = feature('schedule')?.active ? backend : null
  const roster = useMemo(() => teamRoster(players), [players])
  const event = officialAsEvent(game)
  const attendance = useAttendance(attendanceBackend, teamId, attendanceBackend ? [event] : [], roster)
  const responses = attendance.byEvent.get(game.id)
  if (!attendanceBackend || !responses || responses.size === 0) return null
  return (
    <section className="overflow-hidden rounded-2xl border bg-card shadow-xs" data-testid="official-attendance">
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5">
        <p className="flex items-center gap-1.5 font-heading text-sm tracking-wide">
          <Vote className="size-4" />
          出欠
        </p>
        <Link to={`/practice/schedule?date=${game.game_date}&event=${game.id}`} className="text-xs font-bold text-primary">
          出欠を入力する
        </Link>
      </div>
      <AttendanceLine event={event} roster={roster} responses={responses} />
    </section>
  )
}
