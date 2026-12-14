import { useMemo, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ChevronLeft, Clock, CloudOff, MapPin, Pencil, Plus, Shirt, Swords, Trash2, Vote } from 'lucide-react'
import { useTournamentScheduleAvailable, useTournaments } from '@/hooks/useTournaments'
import { useProPlan } from '@/hooks/useProPlan'
import { useAttendance, useNotesAvailable } from '@/hooks/useAttendance'
import { tournamentAsEvent, tournamentLastDate, tournamentPlanned } from '@/lib/practiceSessions'
import { useToday } from '@/hooks/useToday'
import { AttendanceOverview } from '@/components/schedule/AttendanceOverview'
import { EventAttendanceAnswer } from '@/components/schedule/EventAttendanceAnswer'
import { ProLockedPreview } from '@/components/pro/ProLockedPreview'
import { useGames } from '@/hooks/useGames'
import { usePlayers } from '@/hooks/usePlayers'
import { teamRoster } from '@/lib/roster'
import { useGameSetupDraft } from '@/hooks/useGameSetupDraft'
import { finishGameSetup } from '@/lib/gameSetup'
import { useTeamScoresByGame } from '@/hooks/useTeamScoresByGame'
import { summarizeRecord } from '@/lib/record'
import { formatEventTime, trimTime, validateTimes } from '@/lib/schedule'
import { GameScoreCard } from '@/components/fun/GameScoreCard'
import { TournamentLeaders } from '@/components/fun/TournamentLeaders'
import { EmptyState } from '@/components/fun/EmptyState'
import { LoadingState } from '@/components/fun/LoadingState'
import { DateTile } from '@/components/fun/DateTile'
import { ResultDots } from '@/components/fun/ResultDots'
import { GameSetupSheet, OpponentField, SetupSection } from '@/components/fun/GameSetupSheet'
import { LineupEditor } from '@/components/fun/LineupEditor'
import { TimeRangeFields } from '@/components/fun/TimeRangeFields'
import { GuestDraftField } from '@/components/fun/GuestDraftField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogClose,
} from '@/components/ui/alert-dialog'

// 1つの大会に属する試合の一覧。大会単位でGAMEタブから遷移してくる。
// 日程・会場は大会作成時に入力済みのため、試合追加時は対戦相手のみ入力すればよい
export function TournamentGames({ teamId }) {
  const { tournamentId } = useParams()
  const navigate = useNavigate()
  const { tournaments, updateTournament, deleteTournament } = useTournaments(teamId)
  const { games, loading: gamesLoading, createGame } = useGames(teamId, 'official', tournamentId)
  const tournament = tournaments.find((t) => t.id === tournamentId)
  const teamScoresByGameId = useTeamScoresByGame(games.map((g) => g.id))
  const record = useMemo(() => summarizeRecord(games, teamScoresByGameId), [games, teamScoresByGameId])

  const today = useToday()
  const [open, setOpen] = useState(false)
  const [opponentName, setOpponentName] = useState('')
  // 大会内の試合には開始・終了時刻を入力しない(時刻は大会全体で設定する。既存の試合に登録済みの時刻は消さない)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const { players, addPlayer } = usePlayers(teamId)
  // 新しい試合の初期ロスターはチームの選手だけ(過去の試合のゲストは含めない)
  const roster = useMemo(() => teamRoster(players), [players])
  const draft = useGameSetupDraft(roster)
  const [lineupWarning, setLineupWarning] = useState('')
  const sheetBodyRef = useRef(null)

  const [editOpen, setEditOpen] = useState(false)
  const [editName, setEditName] = useState('')
  const [editGameDate, setEditGameDate] = useState('')
  const [editLocation, setEditLocation] = useState('')
  const [editTimes, setEditTimes] = useState({ start: '', end: '' })
  // 大会の開始・終了時刻と大会単位の出欠(migration 041 の適用後だけ使える。null = 確認中)
  const tournamentScheduleReady = useTournamentScheduleAvailable()
  // 大会自体の参加状況(プロ版の機能)。利用できないチームでは出欠を取得せず、固定のダミーのプレビューを表示する。
  // 大会に属する個別の公式戦の出欠(試合の画面)とは別の、大会単位の回答だけを表示する(試合の回答から推測しない)
  const pro = useProPlan(teamId)
  const tournamentEvent = tournament && tournamentScheduleReady ? tournamentAsEvent(tournament) : null
  const attendance = useAttendance(pro.attendanceBackend, teamId, tournamentEvent ? [tournamentEvent] : [], roster)
  const notesEnabled = useNotesAvailable(pro.attendanceBackend)
  const [readOnlyNotice, setReadOnlyNotice] = useState('')
  // Previewは本番DBにつながっているため、開発・テスト専用チーム以外では出欠を変更しない(SCHEDULEと同じ)
  function blockedInPreview() {
    if (!pro.previewReadOnly) return false
    setReadOnlyNotice('Preview版では、開発・テスト専用チーム以外の出欠は変更できません(閲覧のみ)')
    return true
  }
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')

  async function handleCreate(e) {
    e.preventDefault()
    if (draft.startersError) {
      setError(draft.startersError)
      return
    }
    setSaving(true)
    setError('')
    try {
      const game = await createGame({
        opponentName,
        gameDate: tournament.game_date,
        location: tournament.location,
        periodSystem: tournament.period_system,
      })
      // 作成画面で追加したゲストの登録と、変更したSTARTING FIVEの反映
      const warning = await finishGameSetup({
        gameId: game.id,
        roster,
        lineup: draft.lineup,
        draftGuests: draft.draftGuests,
        addPlayer,
      })
      if (warning) setLineupWarning(`「vs ${opponentName}」: ${warning}`)
      setOpponentName('')
      setOpen(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  function handleOpenChange(next) {
    if (next) {
      setOpponentName('')
      draft.reset()
      setError('')
      setLineupWarning('')
    }
    setOpen(next)
  }

  function openEdit() {
    setEditName(tournament.name)
    setEditGameDate(tournament.game_date)
    setEditLocation(tournament.location ?? '')
    setEditTimes({ start: trimTime(tournament.start_time), end: trimTime(tournament.end_time) })
    setEditError('')
    setEditOpen(true)
  }

  async function handleEditSubmit(e) {
    e.preventDefault()
    const timeError = tournamentScheduleReady ? validateTimes(editTimes.start, editTimes.end) : ''
    if (timeError) {
      setEditError(timeError)
      return
    }
    setEditSaving(true)
    setEditError('')
    try {
      // 解除した時刻は null(未設定)として保存する
      await updateTournament(tournamentId, {
        name: editName,
        game_date: editGameDate,
        location: editLocation || null,
        ...(tournamentScheduleReady ? { start_time: editTimes.start || null, end_time: editTimes.end || null } : {}),
      })
      setEditOpen(false)
    } catch (err) {
      setEditError(err.message)
    } finally {
      setEditSaving(false)
    }
  }

  async function handleConfirmDelete() {
    await deleteTournament(tournamentId)
    navigate('/games')
  }

  if (!tournament) {
    return <LoadingState />
  }

  return (
    <div className="flex flex-col gap-4">
      <button onClick={() => navigate('/games')} className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        大会一覧
      </button>

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <DateTile date={tournament.game_date} />
          <div className="min-w-0">
            <h1 className="text-2xl font-heading tracking-wide truncate leading-tight">{tournament.name}</h1>
            <p className="text-xs text-muted-foreground truncate flex items-center gap-1">
              {tournament.location && (
                <>
                  <MapPin className="size-3 shrink-0" />
                  {tournament.location} ・{' '}
                </>
              )}
              {tournament.period_system === '2q' ? '2Q制' : '4Q制'}
            </p>
            {tournamentScheduleReady && (
              <p className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums" data-testid="tournament-time">
                <Clock className="size-3 shrink-0" />
                {formatEventTime(tournament)}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button size="sm" onClick={() => handleOpenChange(true)}>
            <Plus className="size-4" />
            試合を追加
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label="大会を編集"
            onClick={openEdit}
          >
            <Pencil className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-destructive"
            aria-label="大会を削除"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      {lineupWarning && (
        <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{lineupWarning}</p>
      )}

      <GameSetupSheet
        open={open}
        onOpenChange={handleOpenChange}
        eyebrow="NEW GAME"
        title="試合を追加"
        description={`${tournament.name} の試合を追加します`}
        onSubmit={handleCreate}
        submitLabel="試合を作成"
        savingLabel="作成中..."
        saving={saving}
        error={error}
        bodyRef={sheetBodyRef}
      >
        <SetupSection icon={Swords} title="MATCHUP" sub="日程・会場・クォーター制は大会の設定を使います">
          <OpponentField
            id="opponent-name"
            label="対戦相手"
            required
            value={opponentName}
            onChange={setOpponentName}
            placeholder="ここにチーム名を入力"
          />
          <div className="flex items-center gap-3 rounded-2xl bg-muted px-3 py-2.5">
            <DateTile date={tournament.game_date} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{tournament.name}</p>
              <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                {tournament.location && (
                  <>
                    <MapPin className="size-3 shrink-0" />
                    <span className="truncate">{tournament.location}</span>
                  </>
                )}
              </p>
            </div>
            <span className="shrink-0 rounded-lg bg-secondary px-2 py-1 font-heading text-xs tracking-wider text-secondary-foreground">
              {tournament.period_system === '2q' ? '2Q制' : '4Q制'}
            </span>
          </div>
        </SetupSection>
        <SetupSection icon={Shirt} title="LINEUP" sub="この試合のSTARTING FIVE(PLAYERSタブの設定が初期値)とゲスト">
          <LineupEditor players={draft.editorPlayers} value={draft.lineup} onChange={draft.setLineupDraft} scrollRef={sheetBodyRef} />
          <GuestDraftField guests={draft.draftGuests} onAdd={draft.addGuest} onRemove={draft.removeGuest} />
        </SetupSection>
      </GameSetupSheet>

      {games.length > 0 && (
        <div className="flex items-center justify-between rounded-xl bg-muted px-3 py-2 animate-rise-in">
          <div className="flex items-baseline gap-2">
            <span className="font-heading text-[10px] tracking-[0.2em] text-muted-foreground">RECORD</span>
            <span className="font-heading text-xl tabular-nums leading-none">
              {record.wins}-{record.losses}
              {record.ties > 0 ? `-${record.ties}` : ''}
            </span>
          </div>
          {record.form.length > 0 ? (
            <ResultDots results={record.form} />
          ) : (
            <span className="text-xs text-muted-foreground">{games.length}試合 登録済み</span>
          )}
        </div>
      )}

      {games.length === 0 && gamesLoading ? (
        <LoadingState />
      ) : games.length === 0 ? (
        <EmptyState title="まだ試合が登録されていません" description="「試合を追加」で対戦相手を登録するとここに並びます" />
      ) : (
        <ul className="flex flex-col gap-2">
          {games.map((game, i) => (
            <li key={game.id}>
              <GameScoreCard
                game={game}
                teamScore={teamScoresByGameId[game.id]}
                to={`/games/${game.id}`}
                title={`vs ${game.opponent_name}`}
                showDate={false}
                index={i}
              />
            </li>
          ))}
        </ul>
      )}

      {games.length > 0 && <TournamentLeaders gameIds={games.map((g) => g.id)} players={players} />}

      <section className="flex flex-col gap-2 rounded-2xl border bg-card p-3 shadow-xs" data-testid="tournament-attendance">
        <p className="flex items-center gap-1.5 font-heading text-sm tracking-wide">
          <Vote className="size-4" />
          参加状況
          <span className="font-sans text-[10px] font-normal tracking-normal text-muted-foreground">(大会への出欠の回答)</span>
        </p>
        {!pro.loaded || tournamentScheduleReady == null ? (
          <LoadingState />
        ) : !pro.active ? (
          <ProLockedPreview />
        ) : !tournamentScheduleReady ? (
          <p className="rounded-xl bg-muted px-3 py-3 text-xs text-muted-foreground">大会の参加状況は、データベースの更新(Migration 041)の適用後に表示されます。</p>
        ) : attendance.error && !attendance.loaded ? (
          <p className="flex items-center gap-1.5 text-xs font-bold text-destructive">
            <CloudOff className="size-4 shrink-0" />
            出欠を読み込めませんでした
          </p>
        ) : !attendance.loaded ? (
          <LoadingState />
        ) : (
          <AttendanceOverview event={tournamentEvent} roster={roster} responses={attendance.byEvent.get(tournament.id)} />
        )}
        {readOnlyNotice && <p className="rounded-xl border border-dashed border-orange-400 px-3 py-2 text-xs font-bold text-orange-700 dark:text-orange-300">{readOnlyNotice}</p>}
      </section>

      {/* 予定の大会だけ(予定日を過ぎていない大会で、試合がまだない、または開始前の試合がある。開催済みの大会には出さない)。プロ版を利用できるチームで、出欠を読み込めた後 */}
      {tournamentEvent && !gamesLoading && tournamentPlanned(games, tournamentLastDate(tournament, games), today) && pro.active && pro.attendanceBackend && attendance.loaded && (
        <EventAttendanceAnswer
          teamId={teamId}
          event={tournamentEvent}
          roster={roster}
          backend={pro.attendanceBackend}
          attendance={attendance}
          notesEnabled={notesEnabled}
          notesWritable={pro.notesSaving}
          onNotesStopped={pro.refresh}
          blocked={blockedInPreview}
        />
      )}

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>大会を編集</DialogTitle>
            <DialogDescription>大会名・日程・会場を変更できます</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEditSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-tournament-name">大会名</Label>
              <Input id="edit-tournament-name" required value={editName} onChange={(e) => setEditName(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="edit-tournament-date">日程</Label>
                <Input id="edit-tournament-date" type="date" required value={editGameDate} onChange={(e) => setEditGameDate(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="edit-tournament-location">会場</Label>
                <Input id="edit-tournament-location" value={editLocation} onChange={(e) => setEditLocation(e.target.value)} placeholder="任意" />
              </div>
            </div>
            {tournamentScheduleReady && <TimeRangeFields idPrefix="edit-tournament-time" value={editTimes} onChange={setEditTimes} />}
            {editError && <p className="text-destructive text-sm">{editError}</p>}
            <DialogFooter>
              <Button type="submit" disabled={editSaving}>
                {editSaving ? '保存中...' : '保存する'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>本当に削除しますか?</AlertDialogTitle>
            <AlertDialogDescription>
              「{tournament.name}」とその中の試合・スタッツをすべて削除します。元に戻せません。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>キャンセル</AlertDialogClose>
            <Button variant="destructive" onClick={handleConfirmDelete}>削除する</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
