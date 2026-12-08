import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { RESPONSES } from '@/components/schedule/responses'
import { AttendanceNoteList } from '@/components/schedule/AttendanceNote'
import { attendanceSummary } from '@/lib/schedule'
import { positionColor } from '@/lib/positionStyle'
import { cn } from '@/lib/utils'

// 予定(練習(親)・公式戦)の出欠の参加状況(確認専用)。event_attendance の回答だけを使い、参加可能時間(player_availability)は使わない。
// 回答のない選手は推測せず「未回答」として数える。日時・場所の変更前の回答は「再確認待ち」として分ける(attendanceSummary と同じ基準)
const GROUPS = [
  ...RESPONSES.map((r) => ({ key: r.key, label: `${r.mark} ${r.label}`, badge: r.on })),
  { key: 'stale', label: '再確認待ち', badge: 'bg-amber-100 text-amber-900 border-amber-300', note: '日時・場所の変更前に回答' },
  { key: 'none', label: '未回答', badge: 'bg-muted text-muted-foreground border-border' },
]

export function AttendanceOverview({ event, roster, responses }) {
  const { groups } = attendanceSummary(roster, responses ?? new Map(), event)
  return (
    <div className="flex flex-col gap-3" data-testid="attendance-overview">
      <div className="flex flex-wrap gap-1.5">
        {GROUPS.filter((g) => g.key !== 'stale' || groups.stale.length > 0).map((g) => (
          <span key={g.key} className={cn('rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums', g.badge)} data-testid={`attendance-count-${g.key}`}>
            {g.label} {groups[g.key].length}
          </span>
        ))}
      </div>
      {GROUPS.map((g) =>
        groups[g.key].length > 0 ? (
          <div key={g.key} className="flex flex-col gap-1">
            <p className="text-xs font-bold text-muted-foreground">
              {g.label}
              {g.note && <span className="ml-1 font-normal">({g.note})</span>}
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {groups[g.key].map((p) => (
                <li key={p.id} className="flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-2.5 pl-0.5">
                  <PlayerIcon player={p} color={positionColor(p.position)} className="size-6" />
                  <span className="max-w-[7rem] truncate text-xs font-bold">{p.name}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null
      )}
      <AttendanceNoteList event={event} roster={roster} responses={responses} />
    </div>
  )
}
