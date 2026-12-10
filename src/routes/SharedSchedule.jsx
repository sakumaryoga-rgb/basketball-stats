import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CloudOff, Link2Off } from 'lucide-react'
import { supabase } from '@/supabaseClient'
import { fetchSharedSchedule, setShareToken } from '@/lib/scheduleApi'
import { useAvailability } from '@/hooks/useAvailability'
import { useAttendance } from '@/hooks/useAttendance'
import { usePersonalSchedule } from '@/hooks/usePersonalSchedule'
import { todayStr, weekDates, weekStartOf } from '@/lib/schedule'
import { availabilityLayout, dateWithDay, datesInRange, formatDateList } from '@/lib/scheduleShare'
import { Basketball } from '@/components/fun/Basketball'
import { FullScreenLoading } from '@/components/fun/LoadingState'
import { AttendanceButtons } from '@/components/schedule/AttendanceButtons'
import { AvailabilityDayBlock } from '@/components/schedule/AvailabilityDayBlock'
import { AllDayAnswerSheet } from '@/components/schedule/AllDayAnswerSheet'
import { AttendanceNoteSlot } from '@/components/schedule/AttendanceNote'
import { SubmitBar } from '@/components/schedule/SubmitBar'
import { SubmitCompletePopup } from '@/components/schedule/ScheduleDialogs'
import { MemberSelectCard, PersonalScheduleDialogs, PersonalScheduleGrid, ScheduleEventCard, WeekNav } from '@/components/schedule/PersonalSchedule'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { isPreviewReadOnly } from '@/lib/deployEnv'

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
  // Previewでの書き込み制限(通常画面と同じ isPreviewReadOnly)。Previewも本番DBにつながっているため、開発・テスト専用チーム
  // (share.is_test_team。043 の適用後に届く)以外の共有リンクは閲覧のみ。判定できない(043 の適用前・値がない)ときも書き込まない。
  // 本番のアプリでは常に false(既存の共有リンクの動きは変わらない)。DB側の認可(共有トークン・RLS)とは別の、画面側の制限
  const previewReadOnly = isPreviewReadOnly('supabase', { is_test_team: share.is_test_team === true })
  const [readOnlyNotice, setReadOnlyNotice] = useState('')
  const blockedInPreview = () => {
    if (!previewReadOnly) return false
    setReadOnlyNotice('Preview版では、開発・テスト専用チーム以外の共有リンクからは入力・提出できません(閲覧のみ)')
    return true
  }
  const roster = meta.roster
  const events = meta.events
  const joined = useJoinedTeam(teamId)

  // 参加可能時間を入力できる日: 日付を個別に選んだリンク(migration 047 の後に発行。share.availability_dates)はその日だけ、
  // それ以前のリンクは共有期間のすべての日(従来どおり)。サーバーも同じ範囲だけを保存する
  const availabilityDates = useMemo(() => (Array.isArray(share.availability_dates) ? new Set(share.availability_dates) : null), [share.availability_dates])
  const isEditableDate = useCallback(
    (date) => (availabilityDates ? availabilityDates.has(date) : date >= share.start_date && date <= share.end_date),
    [availabilityDates, share.start_date, share.end_date]
  )
  // 表示の形式: 共有した人が選んだ形式(share.display_type。Migration 048 の後に発行したリンク)。ブロック形式は日付ごとのブロック、
  // カレンダー形式と、048 の前に発行したリンク(null)はカレンダー(週間グリッド)。形式は表示だけで、入力できる日(isEditableDate)は変えない
  const layout = useMemo(
    () => availabilityLayout(availabilityDates ? [...availabilityDates] : datesInRange(share.start_date, share.end_date), share.display_type ?? null),
    [availabilityDates, share.start_date, share.end_date, share.display_type]
  )
  // カレンダーで表示する週(入力できる日がない週は出さない)
  const weeks = layout.calendarWeeks
  const firstWeek = weeks[0] ?? weekStartOf(share.start_date)
  const lastWeek = weeks.at(-1) ?? firstWeek
  const [weekStart, setWeekStart] = useState(() => {
    const w = weekStartOf(today)
    return weeks.includes(w) ? w : (weeks.find((x) => x >= w) ?? firstWeek)
  })
  const weekIndex = weeks.indexOf(weekStart)
  const dates = useMemo(() => weekDates(weekStart), [weekStart])
  const editableDates = useMemo(() => new Set(dates.filter(isEditableDate)), [dates, isEditableDate])

  // 選んだ選手1人分だけを取得する(選手を選ぶまでは取得しない)。他の選手の回答は取得・表示しない
  const [memberForFetch, setMemberForFetch] = useState(null)
  const memberRoster = useMemo(() => (memberForFetch ? [memberForFetch] : []), [memberForFetch])
  // 共有の期間のすべての日の分を1回で取得する(カレンダーの週と日付ごとのブロックで同じ値を使う。共有リンクでは選んだ選手1人分だけ)
  const availability = useAvailability(has('availability') && memberForFetch ? 'share' : null, teamId, share.start_date, share.end_date, memberRoster)
  const attendance = useAttendance(has('attendance') && memberForFetch ? 'share' : null, teamId, events, memberRoster)
  // 個人の予定の入力(通常のSCHEDULEと共通)。選手を選ぶまで回答の入力・提出はできない(最初に「WHO ARE YOU?」を開く)。共有期間外の日は変更しない
  const ctl = usePersonalSchedule({
    backend: 'share',
    teamId,
    roster,
    availability,
    attendance,
    isEditableDate,
    blocked: blockedInPreview,
    autoAsk: writable,
    // 出欠のメモ: 共有リンクの関数が対応している(migration 043 の適用後。share.notes_supported)、出欠回答を含むリンクだけ。
    // メモの保存の停止中(share.notes = false)は新しいメモの入力欄を出さず、選んだ選手の保存済みのメモを読み取り専用で表示する
    notesEnabled: !!share.notes_supported && has('attendance'),
    notesWritable: !!share.notes,
    onNotesStopped: onReload,
  })
  const { member } = ctl
  if (memberForFetch !== member) setMemberForFetch(member)
  // 日付ごとのブロックの回答(未定は UNDECIDED。Migration 048 の適用後は未定として保存する)
  function answerDay(date, mask) {
    // 選手の未選択・Previewの閲覧のみ・入力できない日は、editDay がそれぞれの案内をして変更しない
    if (!member || previewReadOnly || !ctl.isEditableDate(date)) {
      ctl.editDay(date, (cur) => cur)
      return
    }
    ctl.editDay(date, () => mask)
  }
  // カレンダー形式の終日ボタン: 回答(全日OK・未定・終日NG・解除)を選ぶ画面を開く
  const [choiceDate, setChoiceDate] = useState(null)
  function openDayChoice(date) {
    if (!member || previewReadOnly || !ctl.isEditableDate(date)) {
      ctl.editDay(date, (cur) => cur)
      return
    }
    setChoiceDate(date)
  }
  function openDayDetail(date) {
    if (!member || previewReadOnly || !ctl.isEditableDate(date)) {
      ctl.editDay(date, (cur) => cur)
      return
    }
    ctl.setDayMenu(date)
  }

  // 提出: すべて保存できたら完了のポップアップを出し、3秒後にアプリへ戻る(goToApp)。一部でも保存できなかった場合は、完了にせず入力内容を残す
  const [completed, setCompleted] = useState(false)
  async function handleSubmit() {
    const result = await ctl.submit(() => Promise.all([has('availability') ? availability.refresh() : null, has('attendance') ? attendance.refresh() : null]))
    if (!result) return
    // メモの保存の停止中に残している未保存のメモがあるときは、完了の画面(3秒後にアプリへ移動する)を出さない(入力を失わせない)
    if (result.ok && !result.heldNotes) {
      setCompleted(true)
      return
    }
    // リンクの無効化・期限切れなどは、リンクの状態を確かめ直して表示する。予定が変わっていた場合は、予定も取り直す
    if (result.stale > 0 || ['revoked', 'expired', 'invalid', 'unavailable', 'forbidden'].includes(result.error?.shareStatus)) onReload()
  }

  const pastDeadline = share.deadline && today > share.deadline
  const heading = share.title ? `${share.title}の${writable ? 'スケジュール確認' : '練習予定'}` : writable ? 'スケジュール確認' : '練習予定'
  const weekEvents = events.filter((e) => e.game_date >= dates[0] && e.game_date <= dates[6])
  // 041 の適用前に発行したリンク(event_scope 1・2)は、公開範囲を広げないため大会を含まない(043 の適用後に event_scope が届く)
  const legacyScope = share.event_scope != null && share.event_scope < 3 && (has('events') || has('attendance'))

  return (
    <Shell>
      {completed && <SubmitCompletePopup onLeave={() => goToApp(teamId)} />}
      <header className="flex flex-col gap-1">
        <p className="font-heading text-[10px] tracking-[0.2em] text-primary">BASKETBALL STATS</p>
        <h1 className="truncate font-heading text-3xl leading-none tracking-wide" data-testid="shared-team">
          {share.team_name}
        </h1>
        <p className="text-sm font-bold">{heading}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
          <span data-testid="shared-dates">
            {Array.isArray(share.selected_dates) ? formatDateList(share.selected_dates) : `${dateWithDay(share.start_date)}〜${dateWithDay(share.end_date)}`}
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
          {weeks.length > 0 && firstWeek !== lastWeek && (
            <WeekNav
              label={`${dateWithDay(dates[0])} 〜 ${dateWithDay(dates[6])}`}
              onPrev={() => setWeekStart(weeks[weekIndex - 1] ?? weekStart)}
              onNext={() => setWeekStart(weeks[weekIndex + 1] ?? weekStart)}
              prevDisabled={weekIndex <= 0}
              nextDisabled={weekIndex < 0 || weekIndex >= weeks.length - 1}
            />
          )}
          {weeks.length > 0 && (
            <PersonalScheduleGrid
              ctl={ctl}
              dates={dates}
              today={today}
              events={has('events') || has('attendance') ? weekEvents : []}
              editableDates={editableDates}
              onEventClick={(id) => document.getElementById(`shared-event-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
              onDayChoice={openDayChoice}
            />
          )}
          {layout.blockDates.length > 0 && (
            <ul className="flex flex-col gap-2" data-testid="availability-days">
              {layout.blockDates.map((date) => (
                <AvailabilityDayBlock
                  key={date}
                  date={date}
                  mask={ctl.maskOf(date)}
                  onAnswer={(mask) => answerDay(date, mask)}
                  onDetail={() => openDayDetail(date)}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {writable && previewReadOnly && (
        <p className="rounded-xl border border-dashed border-orange-400 px-3 py-2 text-xs font-bold text-orange-700 dark:text-orange-300" data-testid="shared-preview-readonly">
          {readOnlyNotice || 'Preview版のため、この共有リンクは閲覧のみです(入力・提出は開発・テスト専用チームの共有リンクで確認してください)'}
        </p>
      )}

      {(has('events') || has('attendance')) && (
        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg tracking-wide">{has('attendance') ? '出欠' : '予定'}</h2>
          {legacyScope && (
            <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="shared-legacy-scope">
              このリンクは大会の予定に対応する前に発行されたため、大会は表示されません。大会の出欠は、新しく発行されたリンクから回答してください。
            </p>
          )}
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
                    {has('attendance') && member && <AttendanceNoteSlot note={ctl.noteField(e)} stale={mine.stale} />}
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
        <span className="flex gap-3">
          <Link to="/legal/terms" className="text-xs text-muted-foreground underline">
            利用規約
          </Link>
          <Link to="/legal/privacy" className="text-xs text-muted-foreground underline">
            プライバシーポリシー
          </Link>
        </span>
      </footer>

      <PersonalScheduleDialogs ctl={ctl} />
      <AllDayAnswerSheet
        date={choiceDate}
        mask={choiceDate ? ctl.maskOf(choiceDate) : null}
        onOpenChange={(next) => !next && setChoiceDate(null)}
        onChoose={(mask) => {
          answerDay(choiceDate, mask)
          setChoiceDate(null)
        }}
        onDetail={() => {
          const date = choiceDate
          setChoiceDate(null)
          openDayDetail(date)
        }}
      />
    </Shell>
  )
}

export default SharedSchedule
