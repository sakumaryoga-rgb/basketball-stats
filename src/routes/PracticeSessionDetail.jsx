import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, Clock, MapPin, Pencil, Plus, Trash2, Vote } from 'lucide-react'
import { usePracticeSessions } from '@/hooks/usePracticeSessions'
import { usePlayers } from '@/hooks/usePlayers'
import { useTeamScoresByGame } from '@/hooks/useTeamScoresByGame'
import { useShootingParticipants } from '@/hooks/useShootingParticipants'
import { useHeldSessions } from '@/hooks/useHeldSessions'
import { useScheduleBackend } from '@/hooks/useScheduleBackend'
import { useEntitlements } from '@/hooks/useEntitlements'
import { useAttendance } from '@/hooks/useAttendance'
import { useLegacyAttendance } from '@/hooks/useLegacyAttendance'
import { teamRoster } from '@/lib/roster'
import { formatEventTime } from '@/lib/schedule'
import { deletePracticeSession, sessionAsEvent, sessionHeld, sessionPlace, updatePracticeSession } from '@/lib/practiceSessions'
import { ScrimmageRow, ShootingRow, AttendanceLine } from '@/components/practice/PracticeSessionCard'
import { PracticeSessionSheet } from '@/components/practice/PracticeSessionSheet'
import { CreateScrimmageDialog, CreateShootingDialog } from '@/components/practice/CreatePracticeDialogs'
import { LegacyAnswers } from '@/components/schedule/EventSheet'
import { DateTile } from '@/components/fun/DateTile'
import { LoadingState } from '@/components/fun/LoadingState'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'

// 練習の画面: 開催日・場所・時刻と、その練習のスクリメージ・シューティング。ここから直接作成・閲覧でき、練習の編集・削除もできる。
// スクリメージ・シューティングの作成では、開催日・場所を入力しない(練習のものを使う)。出欠は回答がある場合だけ表示し、記録には使わない
export function PracticeSessionDetail({ teamId }) {
  const { id: rawId } = useParams()
  const id = decodeURIComponent(rawId)
  const navigate = useNavigate()
  const { sessions, loading, available, refresh, createGame } = usePracticeSessions(teamId)
  const session = sessions.find((s) => s.id === id) ?? null
  const { players: allPlayers, addPlayer } = usePlayers(teamId)
  const players = useMemo(() => teamRoster(allPlayers), [allPlayers])
  const games = session?.games ?? []
  const scrimmages = games.filter((g) => g.game_type === 'practice')
  const shootings = games.filter((g) => g.game_type === 'shooting')
  const scores = useTeamScoresByGame(scrimmages.map((g) => g.id), 'player_practice_game_stats')
  const shootingSummaries = useShootingParticipants(shootings.map((g) => g.id))
  const heldIds = useHeldSessions(games)
  const { backend: scheduleBackend } = useScheduleBackend()
  const { feature } = useEntitlements(teamId, scheduleBackend)
  const attendanceBackend = feature('schedule')?.active ? scheduleBackend : null
  // (useAttendance・useLegacyAttendance は予定の中身で比較するため、毎回作り直してよい)
  const events = session && !session.virtual ? [sessionAsEvent(session)] : []
  const attendance = useAttendance(attendanceBackend, teamId, events, players)
  const legacy = useLegacyAttendance(attendanceBackend, teamId, events, attendance.byEvent)
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [create, setCreate] = useState(null) // 'practice' | 'shooting'
  const [warning, setWarning] = useState('')

  if (!session) {
    return loading ? (
      <LoadingState />
    ) : (
      <div className="flex flex-col gap-4">
        <Link to="/practice" className="flex items-center gap-1 text-sm text-muted-foreground">
          <ChevronLeft className="size-4" />
          PRACTICE
        </Link>
        <p className="rounded-xl bg-muted px-3 py-6 text-center text-sm text-muted-foreground">この練習は見つかりませんでした(削除された可能性があります)</p>
      </div>
    )
  }

  const place = sessionPlace(session)
  const held = sessionHeld(session, heldIds)
  const editable = !session.virtual && available !== false
  const hasAttendance = !session.virtual && attendanceBackend

  async function handleDelete() {
    setDeleting(true)
    setDeleteError('')
    try {
      await deletePracticeSession(session.id)
      await refresh()
      navigate('/practice', { replace: true })
    } catch (err) {
      setDeleteError(err?.message ?? '削除できませんでした')
      setDeleting(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Link to="/practice" className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        PRACTICE
      </Link>

      <div className={cn('flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-xs', !held && 'border-dashed')}>
        <DateTile date={session.session_date} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-heading text-[10px] tracking-[0.2em] text-muted-foreground">
            PRACTICE
            {!held && <span className="rounded-full border border-dashed border-primary px-1.5 font-sans text-[9px] font-bold tracking-normal text-primary">予定</span>}
          </p>
          <h1 className="font-heading text-2xl leading-tight tracking-wide" data-testid="session-title">
            {formatDate(session.session_date)} 練習
          </h1>
          <p className="flex items-center gap-1 truncate text-sm">
            <MapPin className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate" data-testid="session-place">{place || '場所未定'}</span>
          </p>
          {session.start_time && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
              <Clock className="size-3 shrink-0" />
              {formatEventTime(session)}
            </p>
          )}
        </div>
        {editable && (
          <div className="flex shrink-0 flex-col gap-1.5">
            <Button variant="outline" size="icon-sm" aria-label="練習を編集" onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" />
            </Button>
            <Button variant="outline" size="icon-sm" aria-label="練習を削除" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        )}
      </div>

      <section className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          <Button className="h-11 rounded-xl" onClick={() => setCreate('practice')}>
            <Plus className="size-4" />
            スクリメージ
          </Button>
          <Button variant="outline" className="h-11 rounded-xl" onClick={() => setCreate('shooting')}>
            <Plus className="size-4" />
            シューティング
          </Button>
        </div>
        {warning && <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{warning}</p>}
        {games.length > 0 && (
          <ul className="divide-y overflow-hidden rounded-2xl border bg-card shadow-xs" data-testid="session-menus">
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
      </section>

      {hasAttendance && (
        <section className="flex flex-col gap-2">
          <div className="overflow-hidden rounded-2xl border bg-card shadow-xs">
            <AttendanceLine session={session} roster={players} responses={attendance.byEvent.get(session.id)} legacy={legacy.get(session.id)} />
            {legacy.get(session.id) && (
              <div className="border-t px-3 py-2">
                <LegacyAnswers legacy={legacy.get(session.id)} roster={players} />
              </div>
            )}
          </div>
          <Link
            to={`/practice/schedule?date=${session.session_date}&event=${session.id}`}
            className="press flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-bold hover:bg-muted"
          >
            <Vote className="size-4" />
            出欠を入力する
          </Link>
        </section>
      )}

      <PracticeSessionSheet
        open={editing}
        onOpenChange={setEditing}
        session={session}
        onSave={async (form) => {
          await updatePracticeSession(session.id, {
            session_date: form.date,
            location: form.location.trim() || null,
            start_time: form.start || null,
            end_time: form.end || null,
          })
          await refresh()
        }}
      />

      {create === 'practice' && (
        <CreateScrimmageDialog
          teamId={teamId}
          createGame={createGame}
          players={players}
          addPlayer={addPlayer}
          session={session}
          open
          onOpenChange={(next) => !next && setCreate(null)}
          onLineupWarning={setWarning}
          onCreated={(game) => {
            refresh()
            navigate(`/games/${game.id}`)
          }}
        />
      )}
      {create === 'shooting' && (
        <CreateShootingDialog
          teamId={teamId}
          createGame={createGame}
          players={players}
          session={session}
          open
          onOpenChange={(next) => !next && setCreate(null)}
          onCreated={() => refresh()}
        />
      )}

      <Dialog open={confirmDelete} onOpenChange={(next) => !deleting && setConfirmDelete(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>この練習を削除しますか？</DialogTitle>
            <DialogDescription>
              {games.length > 0
                ? `スクリメージ${scrimmages.length}件・シューティング${shootings.length}件と、その記録もすべて削除されます。元に戻せません。`
                : 'この練習を削除します。元に戻せません。'}
            </DialogDescription>
          </DialogHeader>
          {deleteError && <p className="text-sm text-destructive">{deleteError}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setConfirmDelete(false)}>
              キャンセル
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={handleDelete}>
              {deleting ? '削除中...' : '削除する'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
