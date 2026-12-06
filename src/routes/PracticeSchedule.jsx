import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ChevronLeft, Share2, ChevronRight, CloudOff, Loader2, MapPin, Plus, Users, UserRound } from 'lucide-react'
import { usePlayers } from '@/hooks/usePlayers'
import { teamRoster } from '@/lib/roster'
import { useScheduleBackend } from '@/hooks/useScheduleBackend'
import { useEntitlements, writeDemoPlan } from '@/hooks/useEntitlements'
import { isPreviewDeployment } from '@/lib/deployEnv'
import { PaidFeatureIntro, EntitlementNote } from '@/components/billing/PaidFeatureIntro'
import { useAvailability } from '@/hooks/useAvailability'
import { usePracticeEvents } from '@/hooks/usePracticeEvents'
import { useAttendance } from '@/hooks/useAttendance'
import { useScheduleMember } from '@/hooks/useScheduleMember'
import { useScheduleDraft } from '@/hooks/useScheduleDraft'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { scheduleBackendReason, subscribeSchedule } from '@/lib/scheduleApi'
import {
  FULL_MASK,
  addDays,
  attendanceSummary,
  availableForEvent,
  cycleAllDay,
  formatEventTime,
  scheduleKey,
  setBlock,
  hourCounts,
  maxConcurrent,
  playersAtHour,
  toggleBlock,
  todayStr,
  weekDates,
  weekStartOf,
} from '@/lib/schedule'
import { parseLocalDate } from '@/lib/dates'
import { PageHeader } from '@/components/fun/PageHeader'
import { LoadingState } from '@/components/fun/LoadingState'
import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { WeekGrid } from '@/components/schedule/WeekGrid'
import { MemberPickerSheet } from '@/components/schedule/MemberPickerSheet'
import { DayAvailabilitySheet } from '@/components/schedule/DayAvailabilitySheet'
import { EventSheet } from '@/components/schedule/EventSheet'
import { RESPONSES } from '@/components/schedule/responses'
import { ScheduleDataNotice } from '@/components/schedule/ScheduleDataNotice'
import { SubmitBar } from '@/components/schedule/SubmitBar'
import { DiscardDialog, SubmittedDialog } from '@/components/schedule/ScheduleDialogs'
import { ScheduleShareSheet } from '@/components/schedule/ScheduleShareSheet'
import { useShareAvailable } from '@/hooks/useShareAvailable'
import { savedLinks } from '@/lib/scheduleShare'
import { PracticeSessionSheet } from '@/components/practice/PracticeSessionSheet'
import { createPracticeSession } from '@/lib/practiceSessions'
import { Button } from '@/components/ui/button'
import { positionColor } from '@/lib/positionStyle'
import { cn } from '@/lib/utils'

const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']

function dayLabel(date) {
  const d = parseLocalDate(date)
  return `${d.getMonth() + 1}/${d.getDate()}(${DAY_LABELS[d.getDay()]})`
}

function PlayerChips({ players, empty = 'なし' }) {
  if (players.length === 0) return <p className="text-xs text-muted-foreground">{empty}</p>
  return (
    <ul className="flex flex-wrap gap-1.5">
      {players.map((p) => (
        <li key={p.id} className="flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-2.5 pl-0.5">
          <PlayerIcon player={p} color={positionColor(p.position)} className="size-6" />
          <span className="max-w-[7rem] truncate text-xs font-bold">{p.name}</span>
        </li>
      ))}
    </ul>
  )
}

// 練習のスケジュール調整(PRACTICE → SCHEDULE)。
// 自分の予定: 選んだメンバーとして参加できる時間帯を週間グリッドに入力する(2時間ごとのブロックをタップで選択・解除)。
// チーム全体: 時間帯ごとの参加可能人数のヒートマップと、選んだ枠の参加可能/参加不可/未入力の内訳。
// どちらのモードでも、その週の練習予定(スクリメージ・シューティング)を重ねて表示し、予定ごとに出欠を回答できる
export function PracticeSchedule({ teamId, teamName }) {
  const [params, setParams] = useSearchParams()
  const today = todayStr()
  const focusDate = params.get('date') || today
  const weekStart = params.get('week') || weekStartOf(focusDate)
  // input=day: PRACTICEカレンダーで練習予定のない日をタップしたとき。メンバーを選んでから、その日の参加可能時間を入力する
  const dayInputRequested = params.get('input') === 'day'
  const mode = params.get('mode') === 'team' && !dayInputRequested ? 'team' : 'me'
  // event: PRACTICEカレンダーで練習予定のある日をタップしたとき。その予定の出欠入力画面を開く
  const requestedEventId = params.get('event')
  const dates = useMemo(() => weekDates(weekStart), [weekStart])
  const weekEnd = dates[6]

  const { backend: detected, retry: retryBackend } = useScheduleBackend()
  // 有料機能の利用権限(DBで判定)。利用できないチームではデータを読み書きしない(RLSでも拒否される)
  const entitlements = useEntitlements(teamId, detected)
  const scheduleFeature = entitlements.feature('schedule')
  const entitled = !!scheduleFeature?.active
  const backend = entitled ? detected : null
  const ready = entitled && (detected === 'supabase' || detected === 'demo')
  const billingResult = params.get('billing')
  // Previewは本番DBにつながっているため、開発・テスト専用チーム以外ではスケジュール・出欠・練習予定を変更しない(閲覧のみ)
  const previewReadOnly = detected === 'supabase' && isPreviewDeployment() && !scheduleFeature?.is_test_team
  const [readOnlyNotice, setReadOnlyNotice] = useState('')
  function blockedInPreview() {
    if (!previewReadOnly) return false
    setReadOnlyNotice('Preview版では、開発・テスト専用チーム以外のスケジュールは変更できません(閲覧のみ)')
    return true
  }
  const { players } = usePlayers(teamId)
  const roster = useMemo(() => teamRoster(players), [players])
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster])
  // PRACTICEの「SCHEDULE」から来たときは、直前の「WHO ARE YOU?」で選んだ選手。それ以外(カレンダーの日付・直接開いた)は未選択から選ぶ
  const location = useLocation()
  const { member, select: selectMember } = useScheduleMember(teamId, roster, location.state?.scheduleMemberId ?? null)
  const navigate = useNavigate()
  const availability = useAvailability(backend, teamId, weekStart, weekEnd, roster)
  const { events, error: eventsError, refresh: refreshEvents, updateEvent } = usePracticeEvents(backend, teamId, weekStart, weekEnd)
  const attendance = useAttendance(backend, teamId, events, roster)
  // 入力中の変更(提出するまで画面の中だけに持つ。セルを押すたびには保存しない)
  const draft = useScheduleDraft({ backend, teamId })
  const leave = useLeaveGuard(draft.dirty)
  const [pendingMemberId, setPendingMemberId] = useState(null) // 未提出の変更があるときに切り替えようとした選手
  const [submitError, setSubmitError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const loadFailed = !!(availability.loadError || eventsError || attendance.error)
  // 最初の取得が終わるまでは、空のグリッドではなくローディングを表示する(週の切り替えなどの後の取得では表示しない)
  const [firstLoaded, setFirstLoaded] = useState(false)
  if (!firstLoaded && (availability.loaded || loadFailed)) setFirstLoaded(true)
  function reloadAll() {
    availability.refresh()
    refreshEvents()
    attendance.refresh()
  }

  const [pickerOpen, setPickerOpen] = useState(false)
  const [openEventId, setOpenEventId] = useState(null)
  const [dayMenu, setDayMenu] = useState(null) // 1日分の入力画面を開いている日付
  const [pendingDayInput, setPendingDayInput] = useState(null) // メンバーを選んだ後に入力画面を開く日付
  const [selectedCell, setSelectedCell] = useState(null)
  const [create, setCreate] = useState(null) // 練習の作成({ defaults: 日付・時刻 })
  const [shareInitial, setShareInitial] = useState(null) // 共有シートの初期値(開いている間だけ)
  const shareAvailable = useShareAvailable(detected, teamId, entitled)
  // この端末に保存した共有リンクのURLのうち、有効期限を過ぎたものを消す
  useEffect(() => {
    savedLinks()
  }, [])

  // 決済から戻った直後は、Webhookの反映まで利用状況を取り直す(最大約1分)
  const { refresh: refreshEntitlements } = entitlements
  useEffect(() => {
    if (billingResult !== 'success' || entitled) return
    let n = 0
    const timer = setInterval(() => {
      n += 1
      refreshEntitlements()
      if (n >= 24) clearInterval(timer)
    }, 2500)
    return () => clearInterval(timer)
  }, [billingResult, entitled, refreshEntitlements])

  const { refresh: refreshAvailability } = availability
  const { refresh: refreshAttendance } = attendance
  // 他端末の入力を反映する: 練習予定はRealtime、参加可能日時・出欠はアプリに戻ったときと、
  // 画面を表示している間30秒ごとに取り直す(Realtimeで他チームの情報が配信されないようにするため)
  useEffect(() => {
    if (!ready) return
    const reload = () => {
      if (document.visibilityState !== 'visible') return
      refreshAvailability()
      refreshAttendance()
      refreshEvents()
    }
    const timer = setInterval(reload, 30000)
    document.addEventListener('visibilitychange', reload)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', reload)
    }
  }, [ready, refreshAvailability, refreshAttendance, refreshEvents])

  // 練習予定の変更(本番DBのときだけ。画面を開いている間だけ購読)
  useEffect(
    () =>
      subscribeSchedule(backend, teamId, () => {
        refreshEvents()
        refreshAttendance()
      }),
    [backend, teamId, refreshAttendance, refreshEvents]
  )

  // 初回: メンバー未選択なら選択シートを開く。カレンダーの日付から来た(input=day)ときは、
  // 選択済みでも必ず最初に入力するメンバーを確かめてから、その日の入力画面を開く
  const [askedMember, setAskedMember] = useState(false)
  if (!askedMember && ready && mode === 'me' && roster.length > 0 && (!member || dayInputRequested)) {
    setAskedMember(true)
    setPickerOpen(true)
    if (dayInputRequested) setPendingDayInput(focusDate)
  }

  // カレンダーの日付から来たとき: 指定の練習予定の出欠入力画面を、予定を読み込んだら一度だけ開く
  const [openedRequestedEvent, setOpenedRequestedEvent] = useState(false)
  if (!openedRequestedEvent && ready && requestedEventId && events.some((e) => e.id === requestedEventId)) {
    setOpenedRequestedEvent(true)
    setOpenEventId(requestedEventId)
  }

  function updateParams(patch) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v == null) next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }

  const memberMasks = useMemo(() => {
    const map = new Map()
    if (!member) return map
    for (const date of dates) {
      const mask = draft.maskOf(member.id, date, availability.byDate.get(date)?.get(member.id) ?? null)
      if (mask != null) map.set(date, mask)
    }
    return map
    // draft.maskOf は入力中の変更(draft)の中身で変わる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availability.byDate, member, dates, draft.maskOf])

  // 終日参加可能の人数(チーム全体)。各時間帯の人数にも含まれる
  const allDayCountByDate = useMemo(() => {
    const map = new Map()
    for (const date of dates) {
      const masks = availability.byDate.get(date) ?? new Map()
      map.set(date, rosterIds.filter((id) => masks.get(id) === FULL_MASK).length)
    }
    return map
  }, [availability.byDate, dates, rosterIds])

  const countsByDate = useMemo(() => {
    const map = new Map()
    for (const date of dates) map.set(date, hourCounts(availability.byDate.get(date) ?? new Map(), rosterIds))
    return map
  }, [availability.byDate, dates, rosterIds])

  // チーム表示で選んでいる枠。未選択なら、注目している日(なければ週の最初)の一番人数が多い時間帯
  const activeCell = useMemo(() => {
    if (selectedCell && dates.includes(selectedCell.date)) return selectedCell
    const date = dates.includes(focusDate) ? focusDate : dates.includes(today) ? today : dates[0]
    const { hour } = maxConcurrent(countsByDate.get(date))
    return { date, hour: hour ?? 18 }
  }, [selectedCell, dates, focusDate, today, countsByDate])

  // 1日分の参加可能時間を変更する(画面の中だけ。提出で保存する)。fn(今の表示の値) → 新しい値
  function editDay(date, fn) {
    if (blockedInPreview()) return
    if (!member) {
      setPickerOpen(true)
      return
    }
    draft.editMask(member.id, date, availability.byDate.get(date)?.get(member.id) ?? null, fn)
  }

  // 未回答 → 終日OK → 終日NG → 未回答(一部だけ入力済みの日は終日OKから)
  const toggleAllDay = (date) => editDay(date, cycleAllDay)

  // 出欠: 保存済みの回答(日時・場所の変更前の回答は未回答として扱う)と、入力中の回答を重ねた表示
  function savedResponse(event, playerId) {
    const row = attendance.byEvent.get(event.id)?.get(playerId)
    return row && row.schedule_key === scheduleKey(event) ? row.response : null
  }
  function responsesFor(event) {
    const map = new Map(attendance.byEvent.get(event.id) ?? new Map())
    if (member && draft.hasResponseDraft(event.id, member.id)) {
      const value = draft.responseOf(event.id, member.id, null)
      if (value) map.set(member.id, { game_id: event.id, player_id: member.id, response: value, schedule_key: scheduleKey(event) })
      else map.delete(member.id)
    }
    return map
  }
  function respond(event, playerId, response) {
    if (blockedInPreview()) return
    draft.setResponse(event, playerId, savedResponse(event, playerId), response)
  }

  // 入力する選手の切り替え: 未提出の変更があれば確認する
  function requestMember(id) {
    if (draft.dirty && id !== member?.id) {
      setPendingMemberId(id)
      return false
    }
    selectMember(id)
    return true
  }

  async function handleSubmit() {
    if (blockedInPreview()) return
    setSubmitError('')
    const result = await draft.submit(() => Promise.all([availability.refresh(), attendance.refresh()]))
    if (!result) return
    if (result.ok) {
      setSubmitted(true)
      return
    }
    const parts = []
    if (result.saved > 0) parts.push(`${result.total}件中${result.saved}件は保存しました`)
    if (result.stale > 0) parts.push(`${result.stale}件の予定は日時・場所が変更されていたため保存していません(最新の予定で回答し直してください)`)
    if (result.failed > 0) parts.push(`${result.failed}件は保存できませんでした。入力内容は残っています。通信状況を確認して、もう一度「スケジュールを提出する」を押してください`)
    setSubmitError(parts.join('。'))
  }

  const openEvent = events.find((e) => e.id === openEventId) ?? null
  const weekLabel = `${dayLabel(dates[0])} 〜 ${dayLabel(dates[6])}`
  const isThisWeek = weekStart === weekStartOf(today)
  const atHour = playersAtHour(roster, availability.byDate.get(activeCell.date) ?? new Map(), activeCell.hour)
  const activeDayMax = maxConcurrent(countsByDate.get(activeCell.date))

  return (
    <div className="flex flex-col gap-3">
      <Link to="/practice" className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        PRACTICE
      </Link>
      <PageHeader title="SCHEDULE" eyebrow="PLAN THE RUN">
        {ready && shareAvailable && (
          <Button
            variant="outline"
            size="icon"
            aria-label="スケジュールを共有"
            onClick={() => setShareInitial({ periodKey: 'custom', custom: { start: weekStart, end: weekEnd }, kinds: ['availability'] })}
          >
            <Share2 className="size-4" />
          </Button>
        )}
      </PageHeader>

      {detected === 'demo' && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-dashed px-3 py-2 text-xs">
          <span className="font-bold text-muted-foreground">デモで確認する契約状態:</span>
          {[
            { key: 'subscription', label: '契約済み' },
            { key: 'developer', label: '開発者チーム' },
            { key: 'free', label: '無料チーム' },
          ].map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => writeDemoPlan(p.key)}
              className={cn('press rounded-full border px-2.5 py-1 font-bold', entitlements.demoPlan === p.key ? 'border-secondary bg-secondary text-secondary-foreground' : 'bg-background')}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      {detected === 'demo' && (
        <p className="flex items-start gap-2 rounded-xl bg-amber-100 px-3 py-2 text-xs font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          デモ表示中: 参加可能日時・出欠・予定はダミーデータで、入力内容はこの端末にだけ保存されます(他のメンバーとは共有されません)
          {scheduleBackendReason() && `。理由: ${scheduleBackendReason()}`}
        </p>
      )}

      {(detected === 'missing' || detected === 'error') && (
        <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card px-4 py-8 text-center">
          <CloudOff className="size-8 text-muted-foreground" />
          <p className="text-sm font-bold">
            {detected === 'missing' ? 'スケジュール機能は準備中です' : 'スケジュールを読み込めませんでした'}
          </p>
          <p className="text-xs text-muted-foreground">
            {detected === 'missing'
              ? `データベースの更新が完了すると使えるようになります。${scheduleBackendReason() ? `(${scheduleBackendReason()})` : ''}`
              : '通信状況を確認して、もう一度お試しください。'}
          </p>
          <Button variant="outline" onClick={retryBackend}>
            再試行
          </Button>
        </div>
      )}

      {billingResult === 'success' && !entitled && (detected === 'supabase' || detected === 'demo') && (
        <p className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
          <Loader2 className="size-4 shrink-0 animate-spin" />
          お支払いを確認しています。反映まで少しお待ちください(数十秒かかることがあります)
        </p>
      )}
      {billingResult === 'canceled' && !entitled && (
        <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">お申し込みは完了していません。料金は発生していません。</p>
      )}

      {/* 機能の確認・利用状況・最初のスケジュールの取得中は、全ページ共通のローディングを表示する */}
      {(detected == null || ((detected === 'supabase' || detected === 'demo') && !entitlements.loaded) || (ready && !firstLoaded && !loadFailed)) && <LoadingState />}
      {(detected === 'supabase' || detected === 'demo') && entitlements.loaded && !entitled && (
        entitlements.error ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card px-4 py-8 text-center">
            <CloudOff className="size-8 text-muted-foreground" />
            <p className="text-sm font-bold">利用状況を確認できませんでした</p>
            <p className="text-xs text-muted-foreground">通信状況を確認して、もう一度お試しください。</p>
            <Button variant="outline" onClick={entitlements.refresh}>
              再試行
            </Button>
          </div>
        ) : (
          scheduleFeature ? (
            <PaidFeatureIntro teamId={teamId} teamName={teamName} feature={scheduleFeature} demo={detected === 'demo'} />
          ) : (
            <p className="rounded-2xl bg-muted px-4 py-8 text-center text-sm text-muted-foreground">この機能は現在、一部のチームで先行して提供しています。</p>
          )
        )
      )}
      {ready && <EntitlementNote feature={scheduleFeature} />}
      {ready && <ScheduleDataNotice />}
      {ready && previewReadOnly && (
        <p className="rounded-xl border border-dashed border-orange-400 px-3 py-2 text-xs font-bold text-orange-700 dark:text-orange-300">
          {readOnlyNotice || 'Preview版のため、このチームのスケジュールは閲覧のみです(変更は開発・テスト専用チームで確認してください)'}
        </p>
      )}

      {ready && loadFailed && (
        <div className="flex items-center gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-xs font-bold text-destructive">
          <CloudOff className="size-4 shrink-0" />
          <span className="flex-1">最新のスケジュールを読み込めませんでした。表示が古い可能性があります</span>
          <Button size="sm" variant="outline" onClick={reloadAll}>
            再試行
          </Button>
        </div>
      )}

      {ready && firstLoaded && (
      <>
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-muted p-1" role="tablist" aria-label="表示の切り替え">
        {[
          { key: 'me', label: '自分の予定', icon: UserRound },
          { key: 'team', label: 'チーム全体', icon: Users },
        ].map((m) => (
          <button
            key={m.key}
            type="button"
            role="tab"
            aria-selected={mode === m.key}
            onClick={() => updateParams({ mode: m.key === 'team' ? 'team' : null })}
            className={cn(
              'press flex h-10 items-center justify-center gap-1.5 rounded-xl text-sm font-bold transition-colors',
              mode === m.key ? 'bg-secondary text-secondary-foreground shadow-sm' : 'text-muted-foreground'
            )}
          >
            <m.icon className="size-4" />
            {m.label}
          </button>
        ))}
      </div>

      {mode === 'me' && (
        <div className="flex items-center gap-2 rounded-2xl border bg-card px-3 py-2 shadow-xs">
          <button type="button" onClick={() => setPickerOpen(true)} className="press flex min-w-0 flex-1 items-center gap-3 text-left">
            {member ? (
              <PlayerIcon player={member} color={positionColor(member.position)} className="size-9" />
            ) : (
              <span className="flex size-9 items-center justify-center rounded-full bg-muted">
                <UserRound className="size-4 text-muted-foreground" />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-bold text-muted-foreground">
                入力するメンバー <span className="text-primary">変更</span>
              </span>
              <span className="block truncate font-bold">
                {member ? `${member.number != null ? `#${member.number} ` : ''}${member.name}` : 'タップして選択'}
              </span>
            </span>
          </button>
        </div>
      )}

      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-sm" aria-label="前の週" onClick={() => updateParams({ week: addDays(weekStart, -7), date: null })}>
          <ChevronLeft className="size-4" />
        </Button>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-bold tabular-nums">{weekLabel}</p>
        <Button variant="outline" size="icon-sm" aria-label="次の週" onClick={() => updateParams({ week: addDays(weekStart, 7), date: null })}>
          <ChevronRight className="size-4" />
        </Button>
        <Button variant="ghost" size="sm" disabled={isThisWeek} onClick={() => updateParams({ week: null, date: null })} className="px-2 text-xs">
          今週
        </Button>
      </div>

      <WeekGrid
        dates={dates}
        mode={mode}
        today={today}
        focusDate={params.get('date')}
        memberMasks={memberMasks}
        countsByDate={countsByDate}
        allDayCountByDate={allDayCountByDate}
        rosterSize={roster.length}
        events={events}
        selected={activeCell}
        onToggleBlock={(date, block) => editDay(date, (cur) => toggleBlock(cur, block))}
        onPaintBlock={(date, block, on) => editDay(date, (cur) => setBlock(cur, block, on))}
        onSelectCell={(date, hour) => setSelectedCell({ date, hour })}
        onDayAllDay={toggleAllDay}
        onEventClick={(id) => setOpenEventId(id)}
        onDayHeader={(date) => {
          if (mode === 'me') setDayMenu(date)
          else setSelectedCell({ date, hour: maxConcurrent(countsByDate.get(date)).hour ?? 18 })
        }}
      />

      {mode === 'team' && (
        <section className="flex flex-col gap-3 rounded-2xl border bg-card p-3 shadow-xs">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-bold tabular-nums">
              {dayLabel(activeCell.date)} {activeCell.hour}:00〜{activeCell.hour + 1}:00
            </p>
            <p className="text-xs text-muted-foreground">
              参加可能 <span className="font-heading text-lg text-emerald-700 dark:text-emerald-400">{atHour.available.length}</span> / {roster.length}人
            </p>
          </div>
          <p className="-mt-2 text-[11px] text-muted-foreground">
            この日に同じ時間帯で集まれる最大人数: {activeDayMax.max}人
            {activeDayMax.hour != null && `(${activeDayMax.hour}:00〜 が最多)`}
          </p>
          <div className="flex flex-col gap-1">
            <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">参加可能</p>
            <PlayerChips players={atHour.available} />
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-xs font-bold text-destructive">参加不可</p>
            <PlayerChips players={atHour.unavailable} />
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-xs font-bold text-muted-foreground">未入力</p>
            <PlayerChips players={atHour.unset} />
          </div>
          {backend === 'supabase' && (
            <div className="border-t pt-3">
              <Button
                variant="outline"
                className="h-11 w-full rounded-xl text-xs"
                onClick={() =>
                  !blockedInPreview() &&
                  setCreate({
                    defaults: {
                      date: activeCell.date,
                      start: `${String(activeCell.hour).padStart(2, '0')}:00`,
                      end: activeCell.hour < 22 ? `${String(activeCell.hour + 2).padStart(2, '0')}:00` : '23:45',
                    },
                  })
                }
              >
                <Plus className="size-4" />
                この時間に練習を作成
              </Button>
            </div>
          )}
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg tracking-wide">この週の練習予定</h2>
        {events.length === 0 ? (
          <p className="rounded-xl bg-muted px-3 py-4 text-center text-xs text-muted-foreground">
            この週の練習予定はありません
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {events.map((e) => {
              const responses = responsesFor(e)
              const { groups } = attendanceSummary(roster, responses, e)
              const available = availableForEvent(roster, availability.byDate.get(e.game_date) ?? new Map(), e)
              const mineRow = member ? responses.get(member.id) : null
              // 日時・場所が変わる前の回答は「?」(未回答)として表示する
              const mine = mineRow && groups.stale.every((p) => p.id !== member.id) ? mineRow.response : null
              const mineDef = RESPONSES.find((r) => r.key === mine)
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    onClick={() => setOpenEventId(e.id)}
                    className="press flex w-full items-center gap-3 rounded-2xl border bg-card p-3 text-left shadow-xs hover:shadow-md"
                  >
                    <span
                      className={cn(
                        'flex w-12 shrink-0 flex-col items-center rounded-xl py-1.5 text-white',
                        e.kind === 'official' ? 'bg-secondary' : 'bg-primary'
                      )}
                    >
                      <span className="text-[10px] font-bold leading-none">{DAY_LABELS[parseLocalDate(e.game_date).getDay()]}</span>
                      <span className="font-heading text-lg leading-none tabular-nums">{parseLocalDate(e.game_date).getDate()}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-heading text-[10px] tracking-[0.2em] text-muted-foreground">
                        {e.kind === 'official' ? `GAME${e.opponent_name ? ` ・ vs ${e.opponent_name}` : ''}` : 'PRACTICE'}
                      </span>
                      <span className="block truncate font-bold tabular-nums">{formatEventTime(e)}</span>
                      <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                        <MapPin className="size-3 shrink-0" />
                        {e.location || '場所未定'}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-x-2 text-[11px] font-bold tabular-nums">
                        <span className="text-emerald-700 dark:text-emerald-400">○{groups.yes.length}</span>
                        <span className="text-amber-700 dark:text-amber-400">△{groups.maybe.length}</span>
                        <span className="text-destructive">×{groups.no.length}</span>
                        <span className="text-muted-foreground">未{groups.none.length}</span>
                        {groups.stale.length > 0 && <span className="text-amber-700 dark:text-amber-400">再確認{groups.stale.length}</span>}
                        <span className="text-muted-foreground">・参加可能 {available.length}人</span>
                      </span>
                    </span>
                    {member && (
                      <span
                        className={cn(
                          'flex size-11 shrink-0 flex-col items-center justify-center rounded-full border-2 text-lg font-bold leading-none',
                          mineDef ? mineDef.on : 'border-dashed text-muted-foreground'
                        )}
                        aria-label={mineDef ? `自分の回答: ${mineDef.label}` : '未回答'}
                      >
                        {mineDef ? mineDef.mark : '?'}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {mode === 'me' && member && (
        <SubmitBar dirtyCount={draft.dirtyCount} submitting={draft.submitting} error={submitError} onSubmit={handleSubmit} />
      )}
      </>
      )}

      <SubmittedDialog open={submitted} onOpenChange={setSubmitted} />
      <DiscardDialog
        open={!!pendingMemberId}
        what="別の選手に切り替える"
        confirmLabel="破棄して切り替える"
        onCancel={() => setPendingMemberId(null)}
        onDiscard={() => {
          draft.discard()
          selectMember(pendingMemberId)
          setPendingMemberId(null)
          setSubmitError('')
        }}
      />
      <DiscardDialog
        open={!!leave.pendingHref}
        what="このページを離れる"
        confirmLabel="破棄して移動する"
        onCancel={leave.clear}
        onDiscard={() => {
          const href = leave.pendingHref
          draft.discard()
          leave.clear()
          // 変更を破棄してから移動する(確認の対象から外れた後に移動する)
          setTimeout(() => navigate(href), 0)
        }}
      />

      <MemberPickerSheet
        open={pickerOpen}
        onOpenChange={(next) => {
          setPickerOpen(next)
          if (!next) setPendingDayInput(null)
        }}
        roster={roster}
        selectedId={member?.id}
        onSelect={(id) => {
          if (!requestMember(id)) return
          if (pendingDayInput) {
            setDayMenu(pendingDayInput)
            setPendingDayInput(null)
          }
        }}
      />

      <EventSheet
        key={openEventId ?? 'none'}
        event={openEvent}
        onOpenChange={(next) => {
          if (next) return
          setOpenEventId(null)
          if (requestedEventId) updateParams({ event: null })
        }}
        roster={roster}
        masksByPlayer={availability.byDate.get(openEvent?.game_date) ?? new Map()}
        responses={openEvent ? responsesFor(openEvent) : new Map()}
        member={member}
        onSwitchMember={(id) => requestMember(id)}
        unsubmitted={!!(openEvent && member && draft.hasResponseDraft(openEvent.id, member.id))}
        onRespond={respond}
        onUpdate={(event, patch) => (blockedInPreview() ? Promise.reject(new Error('Preview版では変更できません')) : updateEvent(event, patch))}
        onShare={
          shareAvailable
            ? (event) => {
                setOpenEventId(null)
                setShareInitial({ periodKey: 'custom', custom: { start: event.game_date, end: event.game_date }, kinds: ['attendance'], eventIds: [event.id], singleEvent: true })
              }
            : null
        }
      />

      {shareInitial && (
        <ScheduleShareSheet
          open
          onOpenChange={(next) => !next && setShareInitial(null)}
          teamId={teamId}
          teamName={teamName}
          backend={backend}
          initial={shareInitial}
          readOnly={previewReadOnly}
        />
      )}

      <DayAvailabilitySheet
        date={dayMenu}
        member={member}
        mask={dayMenu && member ? draft.maskOf(member.id, dayMenu, availability.byDate.get(dayMenu)?.get(member.id) ?? null) : null}
        onOpenChange={(next) => {
          if (next) return
          setDayMenu(null)
          if (dayInputRequested) updateParams({ input: null })
        }}
        onChange={(mask) => editDay(dayMenu, () => mask)}
        onPickMember={() => {
          setPendingDayInput(dayMenu)
          setDayMenu(null)
          setPickerOpen(true)
        }}
      />

      {create && (
        <PracticeSessionSheet
          open
          onOpenChange={(next) => !next && setCreate(null)}
          defaults={create.defaults}
          onSave={async (form) => {
            await createPracticeSession(teamId, form)
            await refreshEvents()
          }}
        />
      )}
    </div>
  )
}
