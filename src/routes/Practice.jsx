import { useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CalendarClock, ChevronRight, Lock, Swords, Target, X } from 'lucide-react'
import { useGames } from '@/hooks/useGames'
import { useTeamScoresByGame } from '@/hooks/useTeamScoresByGame'
import { PageHeader } from '@/components/fun/PageHeader'
import { EmptyState } from '@/components/fun/EmptyState'
import { LoadingState } from '@/components/fun/LoadingState'
import { GameScoreCard } from '@/components/fun/GameScoreCard'
import { PracticeHeatmap } from '@/components/fun/PracticeHeatmap'
import { WinRing } from '@/components/fun/WinRing'
import { DateTile } from '@/components/fun/DateTile'
import { usePlayers } from '@/hooks/usePlayers'
import { teamRoster } from '@/lib/roster'
import { CreateScrimmageDialog, CreateShootingDialog } from '@/components/practice/CreatePracticeDialogs'
import { useShootingParticipants } from '@/hooks/useShootingParticipants'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { formatEventTime, practiceDayAction, todayStr } from '@/lib/schedule'
import { useHeldSessions } from '@/hooks/useHeldSessions'
import { useScheduleBackend } from '@/hooks/useScheduleBackend'
import { useEntitlements } from '@/hooks/useEntitlements'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'

// 一覧の行に重ねて表示する参加選手アイコンの最大数。これを超える分は「+N」で示す
const MAX_VISIBLE_AVATARS = 3

// 左のアイコンが一番上に来るよう(左→右で徐々に奥へ)重ねて表示する
function ParticipantAvatars({ players }) {
  if (players.length === 0) return null
  const visible = players.slice(0, MAX_VISIBLE_AVATARS)
  const overflow = players.length - visible.length

  return (
    <div className="flex items-center shrink-0">
      {visible.map((p, i) => (
        <Avatar
          key={p.id}
          size="sm"
          className={cn('ring-2 ring-background', i > 0 && '-ml-2')}
          style={{ zIndex: visible.length - i }}
        >
          <AvatarImage src={p.photo_url} alt={p.name} />
          <AvatarFallback className="text-[10px]">{p.number ?? p.name?.[0] ?? '-'}</AvatarFallback>
        </Avatar>
      ))}
      {overflow > 0 && (
        <div
          className="flex size-6 items-center justify-center rounded-full bg-muted text-[10px] text-muted-foreground ring-2 ring-background -ml-2"
          style={{ zIndex: 0 }}
        >
          +{overflow}
        </div>
      )}
    </div>
  )
}

function SectionHeader({ icon: Icon, title, sub, children }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 leading-none">
          <h2 className="font-heading text-lg tracking-wide leading-none">{title}</h2>
          {sub && <p className="text-[10px] text-muted-foreground mt-0.5">{sub}</p>}
        </div>
      </div>
      {children}
    </div>
  )
}

// 成功率に応じてリングの色を変える(よく入った日は金色でちょっと特別感を出す)
function ringColor(rate) {
  if (rate == null) return 'var(--muted-foreground)'
  if (rate >= 0.5) return 'var(--chart-3)'
  if (rate >= 0.35) return 'var(--primary)'
  return 'var(--secondary)'
}

export function Practice({ teamId }) {
  const location = useLocation()
  const navigate = useNavigate()
  // スケジュール調整(有料拡張)を使えるチームだけ、カレンダーに参加可能人数を出す
  const { backend: scheduleBackend } = useScheduleBackend()
  const { feature } = useEntitlements(teamId, scheduleBackend)
  const scheduleFeature = feature('schedule')
  const scheduleEntitled = !!scheduleFeature?.active
  const { games: scrimmages, loading: scrimmagesLoading, createGame: createScrimmage } = useGames(teamId, 'practice')
  const { games: shootingSessions, loading: shootingLoading, createGame: createShooting } = useGames(teamId, 'shooting')
  const { players: allPlayers, addPlayer } = usePlayers(teamId)
  // usePlayersは過去の試合のゲストも含むため、シューティングの選手選択や新しい試合の
  // 初期ロスターにはチームの恒久的なロスターだけを渡す
  const players = useMemo(() => teamRoster(allPlayers), [allPlayers])
  const [scrimmageLineupWarning, setScrimmageLineupWarning] = useState('')
  // useGamesは日付の新しい順に返すため、先頭5件が直近のワークアウトになる。
  // スケジュール画面で予定として作っただけの未来のシューティング(記録なし)は、予定なのでここには出さない
  const heldShootingIds = useHeldSessions(shootingSessions)
  const today = todayStr()
  const recentShootingSessions = shootingSessions
    .filter((s) => s.game_date <= today || heldShootingIds.has(s.id))
    .slice(0, 5)
  // 追加時に選んだだけの選手ではなく、実際にshooting_entriesへ記録がある選手だけを参加者とする
  const summaryByGame = useShootingParticipants(recentShootingSessions.map((s) => s.id))
  const scrimmageScores = useTeamScoresByGame(
    scrimmages.map((g) => g.id),
    'player_practice_game_stats'
  )
  const playersById = new Map(players.map((p) => [p.id, p]))
  // シューティング画面で「ワークアウトを完了する」を押した直後だけ表示する完了メッセージ
  const [flashMessage, setFlashMessage] = useState(location.state?.flashMessage ?? null)
  // 同じ日に練習予定が複数あるとき、どの予定の出欠を入力するかを選ぶ
  const [eventChoice, setEventChoice] = useState(null) // { date, events }

  // カレンダーの日付をタップしたとき(スケジュール調整を使えるチーム):
  // 練習予定がある日 → その予定の出欠入力画面(複数あれば先に選ぶ)/ ない日 → メンバーを選んでからその日の参加可能時間の入力
  function handleDayClick(date) {
    if (!scheduleEntitled) {
      navigate(`/practice/schedule?date=${date}`)
      return
    }
    const action = practiceDayAction(date, [...scrimmages, ...shootingSessions])
    if (action.type === 'choose') setEventChoice({ date, events: action.events })
    else navigate(action.url)
  }

  return (
    <div className="flex flex-col gap-6">
      {flashMessage && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-primary/10 px-3 py-2.5 text-sm text-primary">
          <span>{flashMessage}</span>
          <button onClick={() => setFlashMessage(null)} aria-label="閉じる" className="shrink-0">
            <X className="size-4" />
          </button>
        </div>
      )}

      <div>
        <PageHeader title="PRACTICE" eyebrow="GRIND TIME" />
        <p className="text-xs text-muted-foreground mt-2">
          ここで記録した内容は公式スタッツ(TEAM/個人記録)には反映されません
        </p>
      </div>

      <PracticeHeatmap
        sessions={[...scrimmages, ...shootingSessions]}
        teamId={teamId}
        roster={players}
        availabilityBackend={scheduleEntitled ? scheduleBackend : null}
        onDayClick={handleDayClick}
      />

      <Dialog open={!!eventChoice} onOpenChange={(next) => !next && setEventChoice(null)}>
        <DialogContent>
          {eventChoice && (
            <>
              <DialogHeader>
                <DialogTitle>{formatDate(eventChoice.date)} の練習予定</DialogTitle>
                <DialogDescription>出欠を入力する予定を選んでください</DialogDescription>
              </DialogHeader>
              <ul className="flex flex-col gap-2">
                {eventChoice.events.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => navigate(`/practice/schedule?date=${eventChoice.date}&event=${e.id}`)}
                      className="press flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left hover:bg-muted"
                    >
                      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg text-white', e.game_type === 'shooting' ? 'bg-[oklch(0.5_0.11_75)]' : 'bg-primary')}>
                        {e.game_type === 'shooting' ? <Target className="size-4" /> : <Swords className="size-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-heading text-[10px] tracking-[0.2em] text-muted-foreground">{e.game_type === 'shooting' ? 'SHOOTING' : 'SCRIMMAGE'}</span>
                        <span className="block truncate font-bold tabular-nums">{formatEventTime(e)}</span>
                        <span className="block truncate text-xs text-muted-foreground">{e.location || e.opponent_name || '場所未定'}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 非公開(限定公開中)の有料機能は、利用できるチーム以外には導線を出さない */}
      {(scheduleFeature || scheduleBackend === 'demo') && (
      <Link
        to="/practice/schedule"
        className="press -mt-3 flex items-center gap-3 rounded-2xl border bg-card px-3 py-3 shadow-xs hover:shadow-md"
      >
        <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <CalendarClock className="size-5" />
          {!scheduleEntitled && (
            <span className="absolute -right-1.5 -bottom-1.5 flex size-5 items-center justify-center rounded-full bg-chart-3 text-secondary ring-2 ring-card">
              <Lock className="size-3" />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="font-heading text-lg leading-none tracking-wide">SCHEDULE</span>
            {!scheduleEntitled && scheduleFeature?.is_public !== false && (
              <span className="rounded-full bg-chart-3/25 px-2 py-0.5 text-[10px] font-bold text-[oklch(0.45_0.1_75)] dark:text-chart-3">
                有料拡張・月額{scheduleFeature?.price_jpy ?? 200}円
              </span>
            )}
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">参加できる日時の入力・練習の日程調整と出欠</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
      )}

      <div className="flex flex-col gap-3">
        <SectionHeader icon={Swords} title="SCRIMMAGE" sub="スクリメージ">
          <CreateScrimmageDialog teamId={teamId} createGame={createScrimmage} players={players} addPlayer={addPlayer} onLineupWarning={setScrimmageLineupWarning} />
        </SectionHeader>
        {scrimmageLineupWarning && (
          <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{scrimmageLineupWarning}</p>
        )}
        {scrimmages.length === 0 && scrimmagesLoading ? (
          <LoadingState />
        ) : scrimmages.length === 0 ? (
          <EmptyState title="まだスクリメージが登録されていません" description="紅白戦や練習試合もGAME同様に記録できます" />
        ) : (
          <ul className="flex flex-col gap-2">
            {scrimmages.map((game, i) => (
              <li key={game.id}>
                <GameScoreCard
                  game={game}
                  teamScore={scrimmageScores[game.id]}
                  to={`/games/${game.id}`}
                  title={game.opponent_name ? `vs ${game.opponent_name}` : 'スクリメージ'}
                  index={i}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <SectionHeader icon={Target} title="SHOOTING" sub="シューティング(直近5件)">
          <CreateShootingDialog teamId={teamId} createGame={createShooting} players={players} />
        </SectionHeader>
        {recentShootingSessions.length === 0 && shootingLoading ? (
          <LoadingState />
        ) : recentShootingSessions.length === 0 ? (
          <EmptyState title="まだシューティング記録がありません" description="コートをタップしてゾーンごとの成功数を記録しよう" />
        ) : (
          <ul className="flex flex-col gap-2">
            {recentShootingSessions.map((session, i) => {
              const summary = summaryByGame[session.id]
              const participants = (summary?.participants ?? []).map((id) => playersById.get(id)).filter(Boolean)
              const rate = summary?.attempts ? summary.makes / summary.attempts : null
              return (
                <li key={session.id}>
                  <Link
                    to={`/shooting/${session.id}`}
                    className="press animate-rise-in flex items-center gap-3 rounded-xl border bg-card p-2.5 shadow-xs hover:shadow-md"
                    style={{ '--i': i }}
                  >
                    <DateTile date={session.game_date} />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">{session.opponent_name || 'シューティング'}</p>
                      {(session.start_time || session.location) && (
                        <p className="truncate text-[11px] text-muted-foreground tabular-nums">
                          {session.start_time ? formatEventTime(session) : ''}
                          {session.start_time && session.location ? ' ・ ' : ''}
                          {session.location ?? ''}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {summary?.attempts ? (
                          <>
                            <span className="font-heading text-sm text-foreground">{summary.makes}</span>
                            <span className="mx-0.5">/</span>
                            {summary.attempts} 本成功
                          </>
                        ) : (
                          'まだ記録がありません'
                        )}
                      </p>
                      <div className="mt-1.5">
                        <ParticipantAvatars players={participants} />
                      </div>
                    </div>
                    <WinRing value={rate} size={52} stroke={5} color={ringColor(rate)} track="var(--foreground)">
                      <span className="font-heading text-sm tabular-nums">
                        {rate == null ? '-' : Math.round(rate * 100)}
                        {rate != null && <span className="text-[8px]">%</span>}
                      </span>
                      <span className="font-heading text-[7px] tracking-widest text-muted-foreground">FG</span>
                    </WinRing>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
