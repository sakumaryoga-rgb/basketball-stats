import { useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CalendarClock, CalendarPlus, ChevronRight, Dumbbell, Lock, Trophy, X } from 'lucide-react'
import { PageHeader } from '@/components/fun/PageHeader'
import { EmptyState } from '@/components/fun/EmptyState'
import { LoadingState } from '@/components/fun/LoadingState'
import { PracticeHeatmap } from '@/components/fun/PracticeHeatmap'
import { usePlayers } from '@/hooks/usePlayers'
import { teamRoster } from '@/lib/roster'
import { MemberPickerSheet } from '@/components/schedule/MemberPickerSheet'
import { useTeamScoresByGame } from '@/hooks/useTeamScoresByGame'
import { useShootingParticipants } from '@/hooks/useShootingParticipants'
import { usePracticeSessions } from '@/hooks/usePracticeSessions'
import { formatEventTime, practiceDayAction } from '@/lib/schedule'
import { createPracticeSession, officialAsEvent, sessionAsEvent, sessionHeld, sessionPlace } from '@/lib/practiceSessions'
import { useHeldSessions } from '@/hooks/useHeldSessions'
import { useScheduleBackend } from '@/hooks/useScheduleBackend'
import { useEntitlements } from '@/hooks/useEntitlements'
import { PracticeSessionCard } from '@/components/practice/PracticeSessionCard'
import { PracticeSessionSheet } from '@/components/practice/PracticeSessionSheet'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatDate } from '@/lib/format'

const PAGE = 10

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

// PRACTICE: 練習(親。開催日・場所・時刻)ごとに、その日のスクリメージ・シューティングの結果を並べる。
// 練習を作成するときに入力するのは日付と場所(と任意の時刻)だけで、スクリメージ・シューティングは練習の画面から追加する。
// 出欠は任意(スタッツの記録には使わない)。回答がある練習だけ、回答した人と回答を表示する
export function Practice({ teamId }) {
  const location = useLocation()
  const navigate = useNavigate()
  // スケジュール調整(有料拡張)を使えるチームだけ、カレンダーに参加可能人数・出欠を出す
  const { backend: scheduleBackend } = useScheduleBackend()
  const { feature } = useEntitlements(teamId, scheduleBackend)
  const scheduleFeature = feature('schedule')
  const scheduleEntitled = !!scheduleFeature?.active
  const attendanceBackend = scheduleEntitled ? scheduleBackend : null
  const { sessions, officialGames, loading, available, refresh } = usePracticeSessions(teamId)
  const { players: allPlayers } = usePlayers(teamId)
  const players = useMemo(() => teamRoster(allPlayers), [allPlayers])
  const practiceGames = useMemo(() => sessions.flatMap((s) => s.games), [sessions])
  const heldIds = useHeldSessions(practiceGames)
  const [shown, setShown] = useState(PAGE)
  const visible = sessions.slice(0, shown)
  const visibleGames = visible.flatMap((s) => s.games)
  const scrimmageScores = useTeamScoresByGame(
    visibleGames.filter((g) => g.game_type === 'practice').map((g) => g.id),
    'player_practice_game_stats'
  )
  const shootingSummaries = useShootingParticipants(visibleGames.filter((g) => g.game_type === 'shooting').map((g) => g.id))
  // 表示中の練習の出欠(回答した人がいる練習だけ表示する)
  // シューティング画面で「ワークアウトを完了する」を押した直後だけ表示する完了メッセージ
  const [flashMessage, setFlashMessage] = useState(location.state?.flashMessage ?? null)
  const [creating, setCreating] = useState(false)
  const [schedulePicker, setSchedulePicker] = useState(false) // SCHEDULEを開く前の「WHO ARE YOU?」
  // 同じ日に練習が複数あるとき、どの練習を開くかを選ぶ
  const [dayChoice, setDayChoice] = useState(null) // { date, sessions }

  function openSession(session) {
    navigate(`/practice/sessions/${encodeURIComponent(session.id)}`)
  }

  // カレンダーの日付をタップしたとき:
  //   スケジュール調整を使えるチーム: 練習がある日 → その練習の出欠入力 / ない日 → メンバーを選んでからその日の参加可能時間の入力
  //   それ以外: 練習がある日 → その練習の画面 / ない日 → SCHEDULEの紹介
  function handleDayClick(date) {
    const daySessions = sessions.filter((s) => s.session_date === date)
    if (scheduleEntitled) {
      const dayEvents = [
        ...daySessions.filter((s) => !s.virtual).map(sessionAsEvent),
        ...officialGames.filter((g) => g.game_date === date).map(officialAsEvent),
      ]
      const action = practiceDayAction(date, dayEvents)
      if (action.type === 'choose') setDayChoice({ date, sessions: daySessions, officials: dayEvents.filter((e) => e.kind === 'official'), schedule: true })
      else navigate(action.url)
      return
    }
    if (daySessions.length === 1) openSession(daySessions[0])
    else if (daySessions.length > 1) setDayChoice({ date, sessions: daySessions, schedule: false })
    else navigate(`/practice/schedule?date=${date}`)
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
        sessions={sessions}
        officialGames={officialGames}
        heldIds={heldIds}
        teamId={teamId}
        roster={players}
        availabilityBackend={attendanceBackend}
        onDayClick={handleDayClick}
      />

      <Dialog open={!!dayChoice} onOpenChange={(next) => !next && setDayChoice(null)}>
        <DialogContent>
          {dayChoice && (
            <>
              <DialogHeader>
                <DialogTitle>{formatDate(dayChoice.date)} の予定</DialogTitle>
                <DialogDescription>{dayChoice.schedule ? '出欠を入力する予定を選んでください' : '開く練習を選んでください'}</DialogDescription>
              </DialogHeader>
              <ul className="flex flex-col gap-2">
                {dayChoice.sessions.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => (dayChoice.schedule && !s.virtual ? navigate(`/practice/schedule?date=${dayChoice.date}&event=${s.id}`) : openSession(s))}
                      className="press flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left hover:bg-muted"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-white">
                        <Dumbbell className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold tabular-nums">{formatEventTime(s)}</span>
                        <span className="block truncate text-xs text-muted-foreground">{sessionPlace(s) || '場所未定'}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
                {(dayChoice.officials ?? []).map((g) => (
                  <li key={g.id}>
                    <button
                      type="button"
                      onClick={() => navigate(`/practice/schedule?date=${dayChoice.date}&event=${g.id}`)}
                      className="press flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left hover:bg-muted"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
                        <Trophy className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold">{g.opponent_name ? `公式戦 vs ${g.opponent_name}` : '公式戦'}</span>
                        <span className="block truncate text-xs text-muted-foreground">{formatEventTime(g)}{g.location ? ` ・ ${g.location}` : ''}</span>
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
        onClick={(e) => {
          // 利用できるチームでは、毎回「WHO ARE YOU?」で入力する選手を選んでから開く(他の選手の予定を誤って更新しないため)。
          // キャンセルした場合はSCHEDULEへ移らない
          if (!scheduleEntitled || players.length === 0) return
          e.preventDefault()
          setSchedulePicker(true)
        }}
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
      <MemberPickerSheet
        open={schedulePicker}
        onOpenChange={setSchedulePicker}
        roster={players}
        selectedId={null}
        onSelect={(id) => navigate('/practice/schedule', { state: { scheduleMemberId: id } })}
      />

      <div className="flex flex-col gap-3">
        <SectionHeader icon={Dumbbell} title="PRACTICE" sub="練習(スクリメージ・シューティング)">
          <Button size="sm" onClick={() => setCreating(true)} disabled={available === false}>
            <CalendarPlus className="size-4" />
            練習を作成
          </Button>
        </SectionHeader>
        {available === false && (
          <p className="rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground" data-testid="sessions-unavailable">
            練習の作成・日付や場所の変更は、データベースの更新(Migration 040)の適用後に使えます。表示中の練習は、これまでの記録を開催日ごとにまとめたものです。
          </p>
        )}
        {loading && sessions.length === 0 ? (
          <LoadingState />
        ) : sessions.length === 0 ? (
          <EmptyState title="まだ練習が登録されていません" description="日付と場所を決めて練習を作成し、その中でスクリメージやシューティングを記録しよう" />
        ) : (
          <>
            <ul className="flex flex-col gap-2.5">
              {visible.map((s, i) => (
                <li key={s.id}>
                  <PracticeSessionCard
                    session={s}
                    index={i}
                    held={sessionHeld(s, heldIds)}
                    scores={scrimmageScores}
                    shootingSummaries={shootingSummaries}
                    roster={players}
                  />
                </li>
              ))}
            </ul>
            {sessions.length > shown && (
              <Button variant="outline" className="h-11 rounded-xl" onClick={() => setShown((n) => n + PAGE)}>
                さらに表示
              </Button>
            )}
          </>
        )}
      </div>

      <PracticeSessionSheet
        open={creating}
        onOpenChange={setCreating}
        onSave={async (form) => {
          const session = await createPracticeSession(teamId, form)
          await refresh()
          openSession(session)
        }}
      />
    </div>
  )
}
