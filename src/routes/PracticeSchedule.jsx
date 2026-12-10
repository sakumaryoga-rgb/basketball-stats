import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ChevronLeft, CloudOff, Loader2, Plus, Share2, Users, UserRound } from 'lucide-react'
import { usePlayers } from '@/hooks/usePlayers'
import { teamRoster } from '@/lib/roster'
import { useScheduleBackend } from '@/hooks/useScheduleBackend'
import { useEntitlements, writeDemoPlan } from '@/hooks/useEntitlements'
import { isPreviewReadOnly } from '@/lib/deployEnv'
import { PaidFeatureIntro, EntitlementNote } from '@/components/billing/PaidFeatureIntro'
import { useAvailability } from '@/hooks/useAvailability'
import { usePracticeEvents } from '@/hooks/usePracticeEvents'
import { useAttendance, useNotesAvailable } from '@/hooks/useAttendance'
import { scheduleBackendReason, subscribeSchedule } from '@/lib/scheduleApi'
import {
  FULL_MASK,
  addDays,
  attendanceSummary,
  availableForEvent,
  hourCounts,
  playersOnDay,
  todayStr,
  weekDates,
  weekStartOf,
} from '@/lib/schedule'
import { parseLocalDate } from '@/lib/dates'
import { PageHeader } from '@/components/fun/PageHeader'
import { LoadingState } from '@/components/fun/LoadingState'
import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { WeekGrid } from '@/components/schedule/WeekGrid'
import { EventSheet } from '@/components/schedule/EventSheet'
import { RESPONSES } from '@/components/schedule/responses'
import { ScheduleDataNotice } from '@/components/schedule/ScheduleDataNotice'
import { SubmitBar } from '@/components/schedule/SubmitBar'
import { SubmitCompletePopup } from '@/components/schedule/ScheduleDialogs'
import { MemberSelectCard, PersonalScheduleDialogs, PersonalScheduleGrid, ScheduleEventCard, WeekNav } from '@/components/schedule/PersonalSchedule'
import { usePersonalSchedule } from '@/hooks/usePersonalSchedule'
import { ScheduleShareSheet } from '@/components/schedule/ScheduleShareSheet'
import { SHARE_SELECTABLE_DAYS, jstToday } from '@/lib/scheduleShare'
import { ShareEventCreateSheet } from '@/components/schedule/ShareEventCreateSheet'
import { useShareAvailable } from '@/hooks/useShareAvailable'
import { savedLinks } from '@/lib/scheduleShare'
import { PracticeSessionSheet } from '@/components/practice/PracticeSessionSheet'
import { createPracticeSession } from '@/lib/practiceSessions'
import { Button } from '@/components/ui/button'
import { positionColor } from '@/lib/positionStyle'
import { cn } from '@/lib/utils'

const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']
const NO_MASKS = new Map()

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
// 自分の予定: 「WHO ARE YOU?」で選んだ選手の参加可能時間・出欠を入力し、「スケジュールを提出する」で保存する
//   (個人のスケジュール調整の画面。共有リンクの画面と共通の部品(components/schedule/PersonalSchedule)を使う)。
// チーム全体(?mode=team): 時間帯ごとの参加可能人数のヒートマップと、選んだ枠の参加可能/参加不可/未入力の内訳。選手の選択は不要。
//   PRACTICEのカレンダーで予定のない日をタップしたときは、その日(?date=)を選んだ状態で開く。
// どちらのモードでも、その週の練習予定を重ねて表示する
export function PracticeSchedule({ teamId, teamName }) {
  const [params, setParams] = useSearchParams()
  const today = todayStr()
  const focusDate = params.get('date') || today
  const weekStart = params.get('week') || weekStartOf(focusDate)
  // チーム全体の閲覧は、個人の選手選択(member)とは独立している(選手が未選択でも切り替えられる)
  const mode = params.get('mode') === 'team' ? 'team' : 'me'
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
  const previewReadOnly = isPreviewReadOnly(detected, scheduleFeature)
  const [readOnlyNotice, setReadOnlyNotice] = useState('')
  function blockedInPreview() {
    if (!previewReadOnly) return false
    setReadOnlyNotice('Preview版では、開発・テスト専用チーム以外のスケジュールは変更できません(閲覧のみ)')
    return true
  }
  const { players } = usePlayers(teamId)
  const roster = useMemo(() => teamRoster(players), [players])
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster])
  const location = useLocation()
  const navigate = useNavigate()
  const availability = useAvailability(backend, teamId, weekStart, weekEnd, roster)
  const { events, error: eventsError, refresh: refreshEvents } = usePracticeEvents(backend, teamId, weekStart, weekEnd)
  const attendance = useAttendance(backend, teamId, events, roster)
  const notesEnabled = useNotesAvailable(backend)
  // 個人の予定の入力(選手の選択・入力中の変更・提出)。PRACTICEの「SCHEDULE」から来たときは、直前の「WHO ARE YOU?」で選んだ選手。
  // 選手が未選択のまま「自分の予定」を表示したときは、最初に「WHO ARE YOU?」を開く(個人の予定の入力・提出は選手を選んでから)
  const ctl = usePersonalSchedule({
    backend,
    teamId,
    roster,
    initialMemberId: location.state?.scheduleMemberId ?? null,
    availability,
    attendance,
    blocked: blockedInPreview,
    autoAsk: ready && mode === 'me',
    notesEnabled,
    // メモの保存の停止中は新しいメモの入力欄を出さない(既存の機能利用権限の取得と一緒に取得する状態)
    notesWritable: entitlements.notesSaving,
    onNotesStopped: entitlements.refresh,
  })
  const { member } = ctl
  const [submitted, setSubmitted] = useState(false)
  const loadFailed = !!(availability.loadError || eventsError || attendance.error)
  // 最初の取得が終わるまでは、空のグリッドではなくローディングを表示する(週の切り替えなどの後の取得では表示しない)
  const [firstLoaded, setFirstLoaded] = useState(false)
  if (!firstLoaded && (availability.loaded || loadFailed)) setFirstLoaded(true)
  function reloadAll() {
    availability.refresh().catch(() => {})
    refreshEvents()
    attendance.refresh()
  }

  const [openEventId, setOpenEventId] = useState(null)
  const [create, setCreate] = useState(null) // 練習の作成({ defaults: 日付・時刻 })。チーム全体の「この日に練習を作成」から
  // 共有シート: { key, initial }(共有の操作の間だけ)。予定の作成の間は閉じる(shareOpen = false)が、
  // シートの状態(選んだ日付・予定・表示形式・回答期限・発行済みのリンク)は残し、戻ったときに続きから操作できる
  const [share, setShare] = useState(null)
  const [shareOpen, setShareOpen] = useState(false)
  const shareSeq = useRef(0)
  const [shareEventsVersion, setShareEventsVersion] = useState(0)
  // 共有シートの「予定を作成」({ key, date })と、作成した予定({ id, date, kind, seq }。共有シートが共有の対象に加える)
  const [shareCreate, setShareCreate] = useState(null)
  const [shareCreated, setShareCreated] = useState(null)
  function openShare(initial) {
    shareSeq.current += 1
    setShare({ key: shareSeq.current, initial })
    setShareOpen(true)
    setShareCreated(null)
  }
  function closeShare() {
    setShareOpen(false)
    setShare(null)
    setShareCreated(null)
  }
  function resumeShare() {
    setShareEventsVersion((v) => v + 1)
    setShareOpen(true)
  }
  const shareAvailable = useShareAvailable(detected, teamId, entitled)
  // PRACTICE のカレンダーの共有ボタンから来たとき(?share=1): 日付を選ばずに共有シートを開く(一度だけ。URLからは消す)。
  // 利用権限・共有リンクが使えない場合は開かない(SCHEDULE の共有ボタンと同じ条件)
  const shareRequested = params.get('share') === '1'
  if (shareRequested && ready && shareAvailable && !share) {
    setShare({ key: 'from-practice', initial: { dates: [] } })
    setShareOpen(true)
  }
  useEffect(() => {
    if (!shareRequested || !share) return
    const next = new URLSearchParams(params)
    next.delete('share')
    setParams(next, { replace: true })
  }, [shareRequested, share, params, setParams])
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

  function updateParams(patch) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v == null) next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }
  // 日付の選択(日付の見出し・その日の時間帯のどこをタップしても、その日全体を選ぶ)
  function selectDate(date) {
    updateParams({ date, week: weekStart })
  }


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

  // チーム全体で選んでいる日(1日だけ)。URLの date(PRACTICEのカレンダーでタップした日・この画面で選んだ日)が表示中の週にあればその日、
  // なければ今日(今週のとき)、それ以外は週の最初の日。グリッドの選択表示と下の参加可能状況は常にこの日を使う(週を切り替えても矛盾しない)
  const activeDate = useMemo(() => (dates.includes(focusDate) ? focusDate : dates.includes(today) ? today : dates[0]), [dates, focusDate, today])

  async function handleSubmit() {
    const result = await ctl.submit(() => Promise.all([availability.refresh(), attendance.refresh()]))
    // メモの保存の停止中に残している未保存のメモがあるときは、完了の画面(自動で移動する)を出さない(入力を失わせない)
    if (result?.ok && !result.heldNotes) setSubmitted(true)
  }

  const openEvent = events.find((e) => e.id === openEventId) ?? null
  const weekLabel = `${dayLabel(dates[0])} 〜 ${dayLabel(dates[6])}`
  const isThisWeek = weekStart === weekStartOf(today)
  const onDay = playersOnDay(roster, availability.byDate.get(activeDate) ?? new Map())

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
            onClick={() => openShare({ dates: [] })}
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

      {mode === 'me' && <MemberSelectCard member={member} onPick={() => ctl.setPickerOpen(true)} />}

      <WeekNav
        label={weekLabel}
        onPrev={() => updateParams({ week: addDays(weekStart, -7), date: null })}
        onNext={() => updateParams({ week: addDays(weekStart, 7), date: null })}
        onToday={() => updateParams({ week: null, date: null })}
        todayDisabled={isThisWeek}
      />

      {mode === 'me' ? (
        <PersonalScheduleGrid ctl={ctl} dates={dates} today={today} focusDate={params.get('date')} events={events} onEventClick={(id) => setOpenEventId(id)} />
      ) : (
        <WeekGrid
          dates={dates}
          mode="team"
          today={today}
          focusDate={null}
          selectedDate={activeDate}
          memberMasks={NO_MASKS}
          countsByDate={countsByDate}
          allDayCountByDate={allDayCountByDate}
          rosterSize={roster.length}
          events={events}
          onToggleBlock={() => {}}
          onPaintBlock={() => {}}
          onSelectCell={(date) => selectDate(date)}
          onDayAllDay={() => {}}
          onEventClick={(id) => setOpenEventId(id)}
          onDayHeader={(date) => selectDate(date)}
        />
      )}

      {mode === 'team' && (
        <section className="flex flex-col gap-3 rounded-2xl border bg-card p-3 shadow-xs">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-bold tabular-nums" data-testid="team-selected-date">{dayLabel(activeDate)}</p>
            {availability.usable && (
              <p className="text-xs text-muted-foreground">
                参加可能 <span className="font-heading text-lg text-emerald-700 dark:text-emerald-400">{onDay.available.length}</span> / {roster.length}人
              </p>
            )}
          </div>
          {/* 参加可能時間を一度も取得できていない(通信の障害など)ときは、全員を「未回答」として表示しない */}
          {!availability.usable && availability.loadError && (
            <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="team-availability-unknown">
              回答を読み込めませんでした。上の「再試行」を押してください
            </p>
          )}
          {availability.usable && (
          <>
          {/* その日に一部でも参加可能な時間帯を登録している選手が「参加可能」。「未定」と回答した選手は「未定」(回答済み。参加可能の人数・
              時間帯の集計には含めない)、終日NGは「参加不可」、回答がない選手は「未回答」 */}
          <div className="flex flex-col gap-1" data-testid="team-available">
            <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">参加可能 {onDay.available.length}人</p>
            <PlayerChips players={onDay.available} />
          </div>
          <div className="flex flex-col gap-1" data-testid="team-undecided">
            <p className="text-xs font-bold text-amber-700 dark:text-amber-400">未定 {onDay.undecided.length}人</p>
            <PlayerChips players={onDay.undecided} />
          </div>
          <div className="flex flex-col gap-1" data-testid="team-unavailable">
            <p className="text-xs font-bold text-destructive">参加不可 {onDay.unavailable.length}人</p>
            <PlayerChips players={onDay.unavailable} />
          </div>
          <div className="flex flex-col gap-1" data-testid="team-unset">
            <p className="text-xs font-bold text-muted-foreground">未回答 {onDay.unset.length}人</p>
            <PlayerChips players={onDay.unset} />
          </div>
          </>
          )}
          {(backend === 'supabase' || shareAvailable) && (
            <div className="flex flex-col gap-2 border-t pt-3">
              {backend === 'supabase' && (
                <Button
                  variant="outline"
                  className="h-11 w-full rounded-xl text-xs"
                  onClick={() =>
                    !blockedInPreview() &&
                    setCreate({ defaults: { date: activeDate, start: '', end: '' } })
                  }
                >
                  <Plus className="size-4" />
                  この日に練習を作成
                </Button>
              )}
              {/* その日を選んだ状態で共有シートを開く(予定の有無で、参加可能時間/出欠の確認を自動で決める)。権限は SCHEDULE の共有と同じ */}
              {shareAvailable && (
                <Button
                  variant="outline"
                  className="h-11 w-full rounded-xl text-xs"
                  disabled={activeDate < today}
                  onClick={() => openShare({ dates: [activeDate] })}
                  data-testid="share-this-day"
                >
                  <Share2 className="size-4" />
                  この日のスケジュール確認を共有する
                </Button>
              )}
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
              const { groups } = attendanceSummary(roster, ctl.responsesFor(e), e)
              const available = availableForEvent(roster, availability.byDate.get(e.game_date) ?? new Map(), e)
              // 日時・場所が変わる前の回答は「?」(未回答)として表示する
              const mine = ctl.myResponse(e)
              const mineDef = mine.stale ? null : RESPONSES.find((r) => r.key === mine.response)
              return (
                <ScheduleEventCard
                  key={e.id}
                  event={e}
                  onClick={() => setOpenEventId(e.id)}
                  meta={
                    <span className="mt-1 flex flex-wrap gap-x-2 text-[11px] font-bold tabular-nums">
                      <span className="text-emerald-700 dark:text-emerald-400">○{groups.yes.length}</span>
                      <span className="text-amber-700 dark:text-amber-400">△{groups.maybe.length}</span>
                      <span className="text-destructive">×{groups.no.length}</span>
                      <span className="text-muted-foreground">未{groups.none.length}</span>
                      {groups.stale.length > 0 && <span className="text-amber-700 dark:text-amber-400">再確認{groups.stale.length}</span>}
                      <span className="text-muted-foreground">・参加可能 {available.length}人</span>
                    </span>
                  }
                  trailing={
                    member && (
                      <span
                        className={cn(
                          'flex size-11 shrink-0 flex-col items-center justify-center rounded-full border-2 text-lg font-bold leading-none',
                          mineDef ? mineDef.on : 'border-dashed text-muted-foreground'
                        )}
                        aria-label={mineDef ? `自分の回答: ${mineDef.label}` : '未回答'}
                      >
                        {mineDef ? mineDef.mark : '?'}
                      </span>
                    )
                  }
                />
              )
            })}
          </ul>
        )}
      </section>

      {mode === 'me' && member && (
        <SubmitBar dirtyCount={ctl.draft.dirtyCount} submitting={ctl.draft.submitting} error={ctl.submitError} onSubmit={handleSubmit} />
      )}
      </>
      )}

      {/* 提出の完了(共有リンクと同じ画面)。3秒後または「こちら」で、所属しているチームのPRACTICEタブへ戻る */}
      {submitted && <SubmitCompletePopup onLeave={() => navigate('/practice', { replace: true })} />}
      <PersonalScheduleDialogs ctl={ctl} />

      <EventSheet
        key={openEventId ?? 'none'}
        event={openEvent}
        onOpenChange={(next) => {
          if (next) return
          setOpenEventId(null)
        }}
        roster={roster}
        masksByPlayer={availability.byDate.get(openEvent?.game_date) ?? new Map()}
        responses={openEvent ? ctl.responsesFor(openEvent) : new Map()}
        member={member}
        onSwitchMember={(id) => ctl.requestMember(id)}
        unsubmitted={!!(openEvent && (ctl.myResponse(openEvent).unsubmitted || ctl.myNote(openEvent)?.unsubmitted))}
        onRespond={ctl.respond}
        note={ctl.noteField(openEvent)}
        onShare={
          shareAvailable
            ? (event) => {
                setOpenEventId(null)
                openShare({ dates: [event.game_date], eventIds: [event.id] })
              }
            : null
        }
      />

      {share && (
        <ScheduleShareSheet
          key={share.key}
          open={shareOpen}
          onOpenChange={(next) => !next && closeShare()}
          teamId={teamId}
          teamName={teamName}
          backend={backend}
          initial={share.initial}
          readOnly={previewReadOnly}
          eventsVersion={shareEventsVersion}
          createdEvent={shareCreated}
          onCreateEvent={
            backend === 'supabase'
              ? (date) => {
                  if (blockedInPreview()) return
                  setShareOpen(false)
                  setShareCreate({ key: Date.now(), date })
                }
              : null
          }
        />
      )}

      {/* 共有シートの「予定を作成」(練習・大会)。作成後は共有シートへ戻り、作成した予定を共有の対象に加える。キャンセルでも選択を残して戻る */}
      {shareCreate && (
        <ShareEventCreateSheet
          key={shareCreate.key}
          open
          teamId={teamId}
          date={shareCreate.date}
          lastSelectable={addDays(jstToday(), SHARE_SELECTABLE_DAYS)}
          onCancel={() => {
            setShareCreate(null)
            resumeShare()
          }}
          onCreated={async (created) => {
            setShareCreated({ ...created, seq: Date.now() })
            setShareCreate(null)
            resumeShare()
            await refreshEvents()
          }}
        />
      )}

      {create && (
        <PracticeSessionSheet
          open
          onOpenChange={(next) => {
            if (next) return
            setCreate(null)
          }}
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
