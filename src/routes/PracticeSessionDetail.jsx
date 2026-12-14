import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, Clock, CloudOff, MapPin, Pencil, Plus, Trash2, Vote } from 'lucide-react'
import { usePracticeSessions } from '@/hooks/usePracticeSessions'
import { usePlayers } from '@/hooks/usePlayers'
import { useTeamScoresByGame } from '@/hooks/useTeamScoresByGame'
import { useShootingParticipants } from '@/hooks/useShootingParticipants'
import { useHeldSessions } from '@/hooks/useHeldSessions'
import { useProPlan } from '@/hooks/useProPlan'
import { useAttendance, useNotesAvailable } from '@/hooks/useAttendance'
import { teamRoster } from '@/lib/roster'
import { formatEventTime } from '@/lib/schedule'
import { deletePracticeSession, sessionAsEvent, sessionPlace, sessionPlanned, updatePracticeSession } from '@/lib/practiceSessions'
import { useToday } from '@/hooks/useToday'
import { ScrimmageRow, ShootingRow } from '@/components/practice/PracticeSessionCard'
import { PracticeSessionSheet } from '@/components/practice/PracticeSessionSheet'
import { CreateScrimmageDialog, CreateShootingDialog } from '@/components/practice/CreatePracticeDialogs'
import { AttendanceOverview } from '@/components/schedule/AttendanceOverview'
import { EventAttendanceAnswer } from '@/components/schedule/EventAttendanceAnswer'
import { ProLockedPreview } from '@/components/pro/ProLockedPreview'
import { DateTile } from '@/components/fun/DateTile'
import { LoadingState } from '@/components/fun/LoadingState'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'

// 練習の画面: 開催日・場所・時刻と、その練習のスクリメージ・シューティング。ここから直接作成・閲覧でき、練習の編集・削除もできる。
// スクリメージ・シューティングの作成では、開催日・場所を入力しない(練習のものを使う)。
// この練習(親)の出欠の参加状況とメモを表示する(プロ版の機能。記録には使わない)。予定の練習では、画面下の「出欠状況を回答する」から
// この練習の出欠だけを回答できる(EventAttendanceAnswer。参加可能時間の入力・スケジュール調整はPRACTICEのSCHEDULEと共有リンクだけ)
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
  const today = useToday()
  // 参加状況はプロ版の機能。利用できないチームでは出欠を取得せず(attendanceBackend = null)、固定のダミーのプレビューを表示する
  const pro = useProPlan(teamId)
  const attendanceBackend = pro.attendanceBackend
  // この練習(親)単位の出欠(event_attendance)。仮の練習(040の適用前)には出欠がない
  // (useAttendance は予定の日時・場所の値で取り直しを判定するため、毎回の配列の作り直しでは取得し直さない)
  const attendanceEvents = session && !session.virtual && attendanceBackend ? [sessionAsEvent(session)] : []
  const attendance = useAttendance(attendanceBackend, teamId, attendanceEvents, players)
  const notesEnabled = useNotesAvailable(attendanceBackend)
  const [readOnlyNotice, setReadOnlyNotice] = useState('')
  // Previewは本番DBにつながっているため、開発・テスト専用チーム以外では出欠を変更しない(SCHEDULEと同じ)
  function blockedInPreview() {
    if (!pro.previewReadOnly) return false
    setReadOnlyNotice('Preview版では、開発・テスト専用チーム以外の出欠は変更できません(閲覧のみ)')
    return true
  }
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
  // 予定の表示・出欠の回答: 予定日を過ぎた練習は、記録がなくても予定にしない(sessionPlanned。GAMES の大会と同じ判定)
  const planned = sessionPlanned(session, heldIds, today)
  const editable = !session.virtual && available !== false
  const hasAttendance = !session.virtual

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

      <div className={cn('flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-xs', planned && 'border-dashed')}>
        <DateTile date={session.session_date} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-heading text-[10px] tracking-[0.2em] text-muted-foreground">
            PRACTICE
            {planned && <span className="rounded-full border border-dashed border-primary px-1.5 font-sans text-[9px] font-bold tracking-normal text-primary">予定</span>}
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
        <section className="flex flex-col gap-2 rounded-2xl border bg-card p-3 shadow-xs" data-testid="session-attendance">
          <p className="flex items-center gap-1.5 font-heading text-sm tracking-wide">
            <Vote className="size-4" />
            参加状況
            <span className="font-sans text-[10px] font-normal tracking-normal text-muted-foreground">(出欠の回答)</span>
          </p>
          {!pro.loaded ? (
            <LoadingState />
          ) : !pro.active ? (
            <ProLockedPreview />
          ) : attendance.error && !attendance.loaded ? (
            <p className="flex items-center gap-1.5 text-xs font-bold text-destructive">
              <CloudOff className="size-4 shrink-0" />
              出欠を読み込めませんでした
            </p>
          ) : !attendance.loaded ? (
            <LoadingState />
          ) : (
            <AttendanceOverview event={attendanceEvents[0]} roster={players} responses={attendance.byEvent.get(session.id)} />
          )}
          {readOnlyNotice && <p className="rounded-xl border border-dashed border-orange-400 px-3 py-2 text-xs font-bold text-orange-700 dark:text-orange-300">{readOnlyNotice}</p>}
        </section>
      )}

      {/* 予定の練習だけ(実施済みの練習には出さない)。プロ版を利用できるチームで、出欠を読み込めた後 */}
      {hasAttendance && planned && pro.active && attendanceBackend && attendance.loaded && attendanceEvents[0] && (
        <EventAttendanceAnswer
          teamId={teamId}
          event={attendanceEvents[0]}
          roster={players}
          backend={attendanceBackend}
          attendance={attendance}
          notesEnabled={notesEnabled}
          notesWritable={pro.notesSaving}
          onNotesStopped={pro.refresh}
          blocked={blockedInPreview}
        />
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
                ? `スクリメージ${scrimmages.length}件・シューティング${shootings.length}件と、その記録、この練習の出欠の回答もすべて削除されます。元に戻せません。`
                : 'この練習と、この練習の出欠の回答を削除します。元に戻せません。'}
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
