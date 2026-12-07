import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, CloudOff, Link2Off } from 'lucide-react'
import { supabase } from '@/supabaseClient'
import { fetchSharedSchedule, setShareToken } from '@/lib/scheduleApi'
import { useAvailability } from '@/hooks/useAvailability'
import { useAttendance } from '@/hooks/useAttendance'
import { usePersonalSchedule } from '@/hooks/usePersonalSchedule'
import { addDays, todayStr, weekDates, weekStartOf } from '@/lib/schedule'
import { dateWithDay } from '@/lib/scheduleShare'
import { Basketball } from '@/components/fun/Basketball'
import { FullScreenLoading } from '@/components/fun/LoadingState'
import { AttendanceButtons } from '@/components/schedule/AttendanceButtons'
import { SubmitBar } from '@/components/schedule/SubmitBar'
import { MemberSelectCard, PersonalScheduleDialogs, PersonalScheduleGrid, ScheduleEventCard, WeekNav } from '@/components/schedule/PersonalSchedule'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const STATUS_TEXT = {
  invalid: 'このリンクは無効です',
  revoked: 'このリンクは無効になりました',
  expired: 'このリンクは有効期限が切れています',
  unavailable: '現在このリンクは利用できません',
  rate_limited: 'アクセスが集中しています。時間をおいてもう一度開いてください',
}

function readToken() {
  try {
    return decodeURIComponent(window.location.hash.replace(/^#/, '')).trim()
  } catch {
    return ''
  }
}

function Shell({ children }) {
  return (
    <div className="min-h-svh bg-background text-foreground">
      <main className="mx-auto flex max-w-lg flex-col gap-3 px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))]">{children}</main>
    </div>
  )
}

function Center({ icon: Icon, title, children }) {
  return (
    <Shell>
      <div className="flex min-h-[60svh] flex-col items-center justify-center gap-3 text-center">
        {Icon ? <Icon className="size-9 text-muted-foreground" /> : <Basketball className="size-10 animate-ball-bounce" />}
        <p className="text-base font-bold">{title}</p>
        {children}
      </div>
    </Shell>
  )
}

// この端末(通常のアプリ)が、そのチームに参加しているかをサーバーで確かめる。
// 端末に保存されたログイン状態(セッション)を使って team_members を読み、RLS(自分が所属するチームの行だけが見える)で判定する。
// セッションの作成・匿名サインイン・チームへの参加はしない。セッションがない・無効・別のチームだけに所属している場合は false
async function checkJoinedTeam(teamId) {
  try {
    const { data } = await supabase.auth.getSession()
    const userId = data.session?.user?.id
    if (!userId || !teamId) return false
    const { data: rows, error } = await supabase.from('team_members').select('team_id').eq('team_id', teamId).eq('user_id', userId).limit(1)
    return !error && rows?.length === 1 && rows[0].team_id === teamId
  } catch {
    return false
  }
}

function useJoinedTeam(teamId) {
  const [joined, setJoined] = useState(false)
  useEffect(() => {
    if (!teamId) return
    let cancelled = false
    checkJoinedTeam(teamId).then((ok) => !cancelled && setJoined(ok))
    return () => {
      cancelled = true
    }
  }, [teamId])
  return joined
}

// 通常のアプリの、そのチームの画面へ移る(参加を確かめた後だけ呼ぶ)。行き先はアプリ内の固定のパスで、共有リンクのトークンは引き継がない
function openTeamApp(teamId, path = '/practice') {
  try {
    localStorage.setItem('activeTeamId', teamId)
  } catch {
    // 保存できない場合は、アプリで最後に表示していたチームが開く
  }
  window.location.replace(new URL(path, window.location.origin).href)
}

const COMPLETE_SECONDS = 3

// 提出後にアプリへ戻る(自動・手動で共通の処理)。
// 所属の確認はサーバーで行う(RLSで自分の所属だけが見える team_members を読む。checkJoinedTeam)。
//   ・そのチームに所属している認証済みの端末: そのチームのアプリ画面
//   ・所属していない・未認証の端末: オンボーディング画面(チームへの参加は、通常の招待URL・参加の手順でだけ行う)
// 共有リンクを使っただけではチームに参加しない。選手の選択は所属の確認ではない。team_members は作らない。
// 移動先のURLにはトークンを含めない(固定のパス。共有リンクの # 以降は引き継がない)
async function goToApp(teamId) {
  if (await checkJoinedTeam(teamId)) openTeamApp(teamId)
  else window.location.replace(new URL('/onboarding', window.location.origin).href)
}

// 提出の完了(画面中央のポップアップ)。3秒のカウントダウンの後、または「こちら」をタップしたときに goToApp で移動する
function CompletePopup({ teamId }) {
  const [left, setLeft] = useState(COMPLETE_SECONDS)
  const leaving = useRef(false)
  const leave = useCallback(() => {
    if (leaving.current) return
    leaving.current = true
    goToApp(teamId)
  }, [teamId])
  useEffect(() => {
    if (left <= 0) {
      leave()
      return
    }
    const timer = setTimeout(() => setLeft((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [left, leave])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6" role="dialog" aria-modal="true" aria-labelledby="shared-complete-title">
      <div className="flex w-full max-w-xs flex-col items-center gap-2 rounded-3xl bg-card px-6 py-7 text-center shadow-xl animate-in fade-in zoom-in-95 duration-200">
        <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white">
          <Check className="size-8" strokeWidth={3} />
        </span>
        <p id="shared-complete-title" className="mt-1 text-base font-bold leading-snug">
          スケジュールを提出しました。
          <br />
          ご協力ありがとうございます。
        </p>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          この画面はあと<span className="mx-0.5 font-heading text-lg tabular-nums text-foreground" data-testid="complete-countdown">{Math.max(left, 0)}</span>秒で自動的にアプリへ戻ります。
        </p>
        <button type="button" onClick={leave} className="mt-1 text-sm font-bold text-primary underline underline-offset-4">
          自動的に戻らない場合はこちらをタップ
        </button>
      </div>
    </div>
  )
}

// スケジュール共有リンク(/s#トークン)の画面。ログインせず(匿名ユーザーを作らず)、チームにも参加しない。
// 共有された内容(練習予定・参加可能時間の入力・出欠の回答)だけを表示し、選んだメンバー1人分の回答を確認・入力する。
// 個人のスケジュール調整の画面部品・入力中の状態・提出の処理は、通常のSCHEDULEと共通(PersonalSchedule / usePersonalSchedule)。
// 共有リンクで取得するのは、選んだ選手1人分の回答だけ(他の選手の回答・チーム全体の参加状況は表示しない)
export function SharedSchedule() {
  const [token] = useState(readToken)
  // トークンの形式(base64url 43文字)でなければ、サーバーに問い合わせずに無効と表示する
  const tokenValid = /^[A-Za-z0-9_-]{43}$/.test(token)
  const [meta, setMeta] = useState(null) // get_shared_schedule の結果(メンバー指定なし)
  const [loadError, setLoadError] = useState(false)
  const today = todayStr()

  const loadMeta = useCallback(async () => {
    if (!tokenValid) return
    setShareToken(token)
    try {
      const data = await fetchSharedSchedule(null)
      setMeta(data)
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }, [token, tokenValid])

  useEffect(() => {
    loadMeta()
  }, [loadMeta])

  // アプリに戻ったときに、リンクの状態(無効化・期限切れ)と予定の変更を取り直す
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && loadMeta()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [loadMeta])

  if (!tokenValid) {
    return (
      <Center icon={Link2Off} title={STATUS_TEXT.invalid}>
        <p className="max-w-72 text-xs text-muted-foreground">共有した人に、新しいリンクを送ってもらってください。</p>
      </Center>
    )
  }
  if (!meta && loadError) {
    return (
      <Center icon={CloudOff} title="読み込めませんでした">
        <p className="text-xs text-muted-foreground">通信状況を確認して、もう一度お試しください。</p>
        <Button variant="outline" onClick={loadMeta}>
          再試行
        </Button>
      </Center>
    )
  }
  if (!meta) return <FullScreenLoading />
  if (meta.status !== 'ok') {
    return (
      <Center icon={Link2Off} title={STATUS_TEXT[meta.status] ?? STATUS_TEXT.invalid}>
        <p className="max-w-72 text-xs text-muted-foreground">共有した人に、新しいリンクを送ってもらってください。</p>
      </Center>
    )
  }
  return <SharedContent meta={meta} today={today} onReload={loadMeta} />
}

function SharedContent({ meta, today, onReload }) {
  const { share } = meta
  const teamId = share.team_id
  const kinds = share.kinds
  const has = (k) => kinds.includes(k)
  const writable = has('availability') || has('attendance')
  const roster = meta.roster
  const events = meta.events
  const joined = useJoinedTeam(teamId)

  const firstWeek = weekStartOf(share.start_date)
  const lastWeek = weekStartOf(share.end_date)
  const [weekStart, setWeekStart] = useState(() => {
    const w = weekStartOf(today)
    return w >= firstWeek && w <= lastWeek ? w : firstWeek
  })
  const dates = useMemo(() => weekDates(weekStart), [weekStart])
  const editableDates = useMemo(() => new Set(dates.filter((d) => d >= share.start_date && d <= share.end_date)), [dates, share.start_date, share.end_date])

  // 選んだ選手1人分だけを取得する(選手を選ぶまでは取得しない)。他の選手の回答は取得・表示しない
  const [memberForFetch, setMemberForFetch] = useState(null)
  const memberRoster = useMemo(() => (memberForFetch ? [memberForFetch] : []), [memberForFetch])
  const availability = useAvailability(has('availability') && memberForFetch ? 'share' : null, teamId, weekStart, dates[6], memberRoster)
  const attendance = useAttendance(has('attendance') && memberForFetch ? 'share' : null, teamId, events, memberRoster)
  // 個人の予定の入力(通常のSCHEDULEと共通)。選手を選ぶまで回答の入力・提出はできない(最初に「WHO ARE YOU?」を開く)。共有期間外の日は変更しない
  const ctl = usePersonalSchedule({
    backend: 'share',
    teamId,
    roster,
    availability,
    attendance,
    isEditableDate: (date) => date >= share.start_date && date <= share.end_date,
    autoAsk: writable,
  })
  const { member } = ctl
  if (memberForFetch !== member) setMemberForFetch(member)

  // 提出: すべて保存できたら完了のポップアップを出し、3秒後にアプリへ戻る(goToApp)。一部でも保存できなかった場合は、完了にせず入力内容を残す
  const [completed, setCompleted] = useState(false)
  async function handleSubmit() {
    const result = await ctl.submit(() => Promise.all([has('availability') ? availability.refresh() : null, has('attendance') ? attendance.refresh() : null]))
    if (!result) return
    if (result.ok) {
      setCompleted(true)
      return
    }
    // リンクの無効化・期限切れなどは、リンクの状態を確かめ直して表示する。予定が変わっていた場合は、予定も取り直す
    if (result.stale > 0 || ['revoked', 'expired', 'invalid', 'unavailable', 'forbidden'].includes(result.error?.shareStatus)) onReload()
  }

  const pastDeadline = share.deadline && today > share.deadline
  const heading = share.title ? `${share.title}の${writable ? 'スケジュール確認' : '練習予定'}` : writable ? 'スケジュール確認' : '練習予定'
  const weekEvents = events.filter((e) => e.game_date >= dates[0] && e.game_date <= dates[6])

  return (
    <Shell>
      {completed && <CompletePopup teamId={teamId} />}
      <header className="flex flex-col gap-1">
        <p className="font-heading text-[10px] tracking-[0.2em] text-primary">BASKETBALL STATS</p>
        <h1 className="truncate font-heading text-3xl leading-none tracking-wide" data-testid="shared-team">
          {share.team_name}
        </h1>
        <p className="text-sm font-bold">{heading}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
          <span>
            {dateWithDay(share.start_date)}〜{dateWithDay(share.end_date)}
          </span>
          {share.deadline && (
            <span className={cn('rounded-full px-2 py-0.5 font-bold', pastDeadline ? 'bg-destructive/10 text-destructive' : 'bg-muted text-foreground')} data-testid="shared-deadline">
              {pastDeadline ? `回答期限(${dateWithDay(share.deadline)})を過ぎています` : `回答期限 ${dateWithDay(share.deadline)}`}
            </span>
          )}
        </p>
      </header>

      {writable && <MemberSelectCard member={member} onPick={() => ctl.setPickerOpen(true)} testId="shared-member" />}

      {has('availability') && (
        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg tracking-wide">参加可能時間</h2>
          {firstWeek !== lastWeek && (
            <WeekNav
              label={`${dateWithDay(dates[0])} 〜 ${dateWithDay(dates[6])}`}
              onPrev={() => setWeekStart(addDays(weekStart, -7))}
              onNext={() => setWeekStart(addDays(weekStart, 7))}
              prevDisabled={weekStart <= firstWeek}
              nextDisabled={weekStart >= lastWeek}
            />
          )}
          <PersonalScheduleGrid
            ctl={ctl}
            dates={dates}
            today={today}
            events={has('events') || has('attendance') ? weekEvents : []}
            editableDates={editableDates}
            onEventClick={(id) => document.getElementById(`shared-event-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          />
        </section>
      )}

      {(has('events') || has('attendance')) && (
        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg tracking-wide">{has('attendance') ? '出欠' : '予定'}</h2>
          {events.length === 0 ? (
            <p className="rounded-xl bg-muted px-3 py-4 text-center text-xs text-muted-foreground">この期間の予定はありません</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {events.map((e) => {
                const mine = ctl.myResponse(e)
                return (
                  <ScheduleEventCard key={e.id} event={e} id={`shared-event-${e.id}`} testId="shared-event" dateInTime>
                    {has('attendance') && member && (
                      <AttendanceButtons member={member} response={mine.response} stale={mine.stale} size="sm" onRespond={(response) => ctl.respond(e, member.id, response)} />
                    )}
                  </ScheduleEventCard>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {writable && member && <SubmitBar dirtyCount={ctl.draft.dirtyCount} submitting={ctl.draft.submitting} error={ctl.submitError} onSubmit={handleSubmit} safeArea />}

      <footer className="mt-4 flex flex-col items-center gap-3 border-t pt-4 text-center">
        {joined && (
          <Button
            variant="outline"
            className="h-11 w-full rounded-xl"
            onClick={async () => {
              // 押した時点で、もう一度サーバーで参加を確かめる。開くのはチーム全体の予定(個人の予定の入力はSCHEDULEボタン・共有リンクから)
              if (await checkJoinedTeam(teamId)) openTeamApp(teamId, `/practice/schedule?mode=team&date=${share.start_date}`)
            }}
          >
            アプリで開く
          </Button>
        )}
        <Link to="/legal/privacy" className="text-xs text-muted-foreground underline">
          プライバシーポリシー
        </Link>
      </footer>

      <PersonalScheduleDialogs ctl={ctl} />
    </Shell>
  )
}

export default SharedSchedule
