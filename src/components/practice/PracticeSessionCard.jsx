import { Link } from 'react-router-dom'
import { ChevronRight, MapPin, Swords, Target } from 'lucide-react'
import { DateTile } from '@/components/fun/DateTile'
import { WinRing } from '@/components/fun/WinRing'
import { gameResult } from '@/lib/record'
import { formatEventTime, attendanceSummary } from '@/lib/schedule'
import { menuTitle, sessionAsEvent, sessionPlace } from '@/lib/practiceSessions'
import { RESPONSES } from '@/components/schedule/responses'
import { cn } from '@/lib/utils'

// 成功率に応じてリングの色を変える(よく入った日は金色でちょっと特別感を出す)
function ringColor(rate) {
  if (rate == null) return 'var(--muted-foreground)'
  if (rate >= 0.5) return 'var(--chart-3)'
  if (rate >= 0.35) return 'var(--primary)'
  return 'var(--secondary)'
}


// スクリメージ1件の結果(得点)。記録画面へのリンク
export function ScrimmageRow({ game, index, teamScore }) {
  const result = gameResult(game, teamScore)
  const hasScore = game.status !== 'scheduled'
  return (
    <Link to={`/games/${game.id}`} className="press flex items-center gap-2.5 px-3 py-2 hover:bg-muted/60" data-testid="scrimmage-row">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <Swords className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold">{menuTitle(game, index)}</span>
        <span className="block font-heading text-[9px] tracking-widest text-muted-foreground">
          {game.status === 'in_progress' ? 'LIVE' : game.status === 'scheduled' ? 'UPCOMING' : `FINAL${result === 'W' ? ' · WIN' : result === 'L' ? ' · LOSE' : result === 'T' ? ' · DRAW' : ''}`}
        </span>
      </span>
      {hasScore ? (
        <span className="flex shrink-0 items-center rounded-md bg-secondary px-2 py-1 font-heading text-lg leading-none tabular-nums text-secondary-foreground">
          <span className={cn(result === 'W' && 'text-lime-300', result === 'L' && 'opacity-70')}>{teamScore ?? 0}</span>
          <span className="mx-1 text-xs opacity-40">-</span>
          <span className={cn(result === 'L' && 'text-red-300', result === 'W' && 'opacity-70')}>{game.opponent_score ?? 0}</span>
        </span>
      ) : (
        <span className="shrink-0 rounded-md border border-dashed px-2 py-1 font-heading text-sm leading-none text-muted-foreground">VS</span>
      )}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}

// シューティング1件の結果(成功数・成功率)。記録画面へのリンク
export function ShootingRow({ game, index, summary }) {
  const rate = summary?.attempts ? summary.makes / summary.attempts : null
  return (
    <Link to={`/shooting/${game.id}`} className="press flex items-center gap-2.5 px-3 py-2 hover:bg-muted/60" data-testid="shooting-row">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[oklch(0.5_0.11_75)] text-white">
        <Target className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold">{menuTitle(game, index)}</span>
        <span className="block text-[11px] text-muted-foreground tabular-nums">
          {summary?.attempts ? (
            <>
              <span className="font-heading text-sm text-foreground">{summary.makes}</span>/{summary.attempts} 本成功・{summary.participants.length}人
            </>
          ) : (
            'まだ記録がありません'
          )}
        </span>
      </span>
      <WinRing value={rate} size={38} stroke={4} color={ringColor(rate)} track="var(--foreground)">
        <span className="font-heading text-[11px] tabular-nums">
          {rate == null ? '-' : Math.round(rate * 100)}
          {rate != null && <span className="text-[7px]">%</span>}
        </span>
      </WinRing>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}

// 出欠の回答(回答した人がいるときだけ表示。参加・未定・欠席ごとに名前を並べる)。legacy: メニューごとに回答が分かれていた人
export function AttendanceLine({ session, roster, responses, legacy, compact = false }) {
  if (!responses && !legacy) return null
  const { groups } = attendanceSummary(roster, responses ?? new Map(), sessionAsEvent(session))
  const legacyCount = legacy ? roster.filter((p) => legacy.has(p.id)).length : 0
  const answered = groups.yes.length + groups.maybe.length + groups.no.length + groups.stale.length + legacyCount
  if (answered === 0) return null
  const labels = { yes: '参加', maybe: '未定', no: '欠席' }
  return (
    <div className={cn('flex flex-col gap-1 border-t px-3 py-2 text-xs', compact && 'py-1.5')} data-testid="attendance-line">
      {RESPONSES.map((r) =>
        groups[r.key].length > 0 ? (
          <p key={r.key} className="flex min-w-0 items-baseline gap-1.5">
            <span className={cn('shrink-0 rounded px-1 font-bold', r.on)}>
              {r.mark} {labels[r.key]} {groups[r.key].length}
            </span>
            <span className="min-w-0 truncate text-muted-foreground">{groups[r.key].map((p) => p.name).join('・')}</span>
          </p>
        ) : null
      )}
      {groups.stale.length > 0 && (
        <p className="text-amber-700 dark:text-amber-400">再確認待ち {groups.stale.length}人</p>
      )}
      {legacyCount > 0 && <p className="text-muted-foreground">メニューごとに回答が分かれている人 {legacyCount}人</p>}
    </div>
  )
}

// PRACTICE一覧の練習カード: 開催日・場所・時刻と、その日のスクリメージ・シューティングの結果。出欠は回答があるときだけ表示する
export function PracticeSessionCard({ session, index = 0, held, scores, shootingSummaries, roster, responses, legacy }) {
  const place = sessionPlace(session)
  const scrimmages = session.games.filter((g) => g.game_type === 'practice')
  const shootings = session.games.filter((g) => g.game_type === 'shooting')
  return (
    <div className={cn('animate-rise-in overflow-hidden rounded-2xl border bg-card shadow-xs', !held && 'border-dashed')} style={{ '--i': index }} data-testid="practice-card">
      <Link to={`/practice/sessions/${encodeURIComponent(session.id)}`} className="press flex items-center gap-3 p-2.5 hover:bg-muted/40">
        <DateTile date={session.session_date} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 font-heading text-[10px] tracking-[0.2em] text-muted-foreground">
            PRACTICE
            {!held && <span className="rounded-full border border-dashed border-primary px-1.5 font-sans text-[9px] font-bold tracking-normal text-primary">予定</span>}
          </span>
          <span className="flex items-center gap-1 truncate font-bold">
            <MapPin className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{place || '場所未定'}</span>
          </span>
          {session.start_time && <span className="block text-xs text-muted-foreground tabular-nums">{formatEventTime(session)}</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
      {session.games.length > 0 && (
        <ul className="divide-y border-t">
          {scrimmages.map((g, i) => (
            <li key={g.id}>
              <ScrimmageRow game={g} index={scrimmages.length > 1 ? i : 0} teamScore={scores[g.id]} />
            </li>
          ))}
          {shootings.map((g, i) => (
            <li key={g.id}>
              <ShootingRow game={g} index={shootings.length > 1 ? i : 0} summary={shootingSummaries[g.id]} />
            </li>
          ))}
        </ul>
      )}
      <AttendanceLine session={session} roster={roster} responses={responses} legacy={legacy} compact />
    </div>
  )
}
