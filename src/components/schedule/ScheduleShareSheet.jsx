import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarPlus, CalendarRange, Check, ChevronDown, ChevronUp, Copy, LayoutGrid, Link2, ListChecks, Loader2, Send, Share2, Timer } from 'lucide-react'
import { GameSetupSheet, SetupSection } from '@/components/fun/GameSetupSheet'
import { ShareCalendar } from '@/components/schedule/ShareCalendar'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { usePracticeEvents } from '@/hooks/usePracticeEvents'
import { supabase } from '@/supabaseClient'
import { undecidedAvailable } from '@/lib/scheduleApi'
import { addDays, formatEventTime } from '@/lib/schedule'
import { monthStartOf } from '@/lib/shareCalendar'
import {
  DEFAULT_DISPLAY_TYPE,
  DISPLAY_TYPES,
  KIND_LABELS,
  SHARE_PRESETS,
  SHARE_SELECTABLE_DAYS,
  buildDatesShareMessage,
  dateWithDay,
  datesShareRequest,
  expiryDate,
  forgetLink,
  formatIssuedDates,
  jstToday,
  presetDates,
  maxDeadline,
  planShareDays,
  rememberLink,
  savedLinks,
  shareUrl,
  validateDatesShare,
} from '@/lib/scheduleShare'
import { cn } from '@/lib/utils'

const COLLAPSED_DAYS = 2 // CONTENT の日程を折りたたんだときに表示する日数(3日以上で折りたたむ)

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // クリップボードAPIが使えない環境: 選択してコピーする
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    el.remove()
    return ok
  }
}

function Chip({ active, onClick, children, className, ...rest }) {
  return (
    <button
      {...rest}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'press flex h-10 items-center justify-center gap-1 rounded-xl border px-2 text-sm font-bold',
        active ? 'border-secondary bg-secondary text-secondary-foreground shadow-sm' : 'bg-background',
        className
      )}
    >
      {active && <Check className="size-3.5 shrink-0" strokeWidth={3} />}
      {children}
    </button>
  )
}

// TYPE の簡易プレビュー(共有リンクの回答画面の見た目の縮小版。表示だけで、押しても回答・保存はしない)
function BlockPreview() {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-1.5" aria-hidden>
      <div className="flex items-center gap-1">
        <span className="flex h-4 w-5 items-center justify-center rounded bg-emerald-600 text-[7px] font-bold text-white">12</span>
        <span className="h-1.5 w-10 rounded-full bg-muted-foreground/30" />
      </div>
      <div className="grid grid-cols-3 gap-0.5">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={cn('h-2.5 rounded-[3px] border', i === 4 ? 'border-emerald-700 bg-emerald-600' : 'bg-background')} />
        ))}
      </div>
    </div>
  )
}
function CalendarPreview() {
  const on = new Set(['1-1', '1-2', '2-1', '4-0', '4-1', '4-2'])
  return (
    <div className="grid grid-cols-7 gap-0.5 rounded-lg border bg-card p-1.5" aria-hidden>
      {[0, 1, 2, 3, 4, 5, 6].map((c) => (
        <div key={c} className={cn('flex flex-col gap-0.5 rounded-[3px] p-px', (c === 0 || c === 3 || c === 6) && 'bg-muted')}>
          {[0, 1, 2].map((r) => (
            <span key={r} className={cn('h-2 rounded-[2px]', on.has(`${c}-${r}`) ? 'bg-emerald-500' : c === 0 || c === 3 || c === 6 ? 'bg-muted-foreground/10' : 'bg-muted-foreground/20')} />
          ))}
        </div>
      ))}
    </div>
  )
}

function shareStatus(s, now) {
  if (s.revoked_at) return { label: '無効', cls: 'bg-muted text-muted-foreground' }
  if (Date.parse(s.expires_at) <= now) return { label: '期限切れ', cls: 'bg-muted text-muted-foreground' }
  return { label: '有効', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' }
}

// 発行済みのリンク(折りたたみ)。同じ端末で発行したURLは再コピーでき、無効化・削除ができる
function IssuedLinks({ teamId, refreshKey, onNotice }) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState(null)
  const [confirm, setConfirm] = useState(null) // { id, action }
  const [now] = useState(() => Date.now())

  useEffect(() => {
    if (!open) return
    let cancelled = false
    // 047 で発行したリンクの選んだ日付(list_schedule_share_dates。047 の適用前のDBでは関数がないため、従来どおり開始日〜終了日を表示する)
    Promise.all([
      supabase.rpc('list_schedule_shares', { p_team_id: teamId }),
      supabase.rpc('list_schedule_share_dates', { p_team_id: teamId }).then((r) => r, () => ({ data: null })),
    ]).then(([{ data, error }, dates]) => {
      if (cancelled) return
      const byId = new Map((dates?.error ? [] : (dates?.data ?? [])).map((d) => [d.id, d.selected_dates]))
      setList(error ? [] : (data ?? []).map((s) => ({ ...s, selected_dates: byId.get(s.id) ?? null })))
    })
    return () => {
      cancelled = true
    }
  }, [open, teamId, refreshKey])

  const links = savedLinks()

  async function act(id, action) {
    const { error } = await supabase.rpc('manage_schedule_share', { p_share_id: id, p_action: action })
    setConfirm(null)
    if (error) {
      onNotice('操作できませんでした。通信状況を確認してください')
      return
    }
    // 無効化・削除したリンクのURLは、この端末からも消す
    forgetLink(id)
    if (action === 'delete') {
      setList((prev) => prev.filter((s) => s.id !== id))
    } else {
      setList((prev) => prev.map((s) => (s.id === id ? { ...s, revoked_at: new Date().toISOString() } : s)))
    }
    onNotice(action === 'delete' ? 'リンクを削除しました' : 'リンクを無効にしました')
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex items-center gap-1 text-sm font-bold text-muted-foreground">
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
        発行済みのリンク{list ? `(${list.length})` : ''}
      </button>
      {open && (
        <ul className="flex flex-col gap-1.5" data-testid="issued-links">
          {list === null && <li className="text-xs text-muted-foreground">読み込み中...</li>}
          {list?.length === 0 && <li className="text-xs text-muted-foreground">ありません</li>}
          {list?.map((s) => {
            const st = shareStatus(s, now)
            const usable = st.label === '有効'
            const saved = links[s.id]
            return (
              <li key={s.id} className="flex flex-col gap-1.5 rounded-xl border p-2">
                <div className="flex items-center gap-2">
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold', st.cls)}>{st.label}</span>
                  <span className="min-w-0 flex-1 truncate text-xs font-bold">
                    {s.title ? `${s.title} ` : ''}
                    <span data-testid="issued-link-dates">{formatIssuedDates({ selectedDates: s.selected_dates, startDate: s.start_date, endDate: s.end_date })}</span>
                  </span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{s.kinds.map((k) => KIND_LABELS[k] ?? k).join('・')}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {usable && saved && (
                    <Button type="button" size="sm" variant="outline" onClick={async () => onNotice((await copyText(saved.url)) ? 'URLをコピーしました' : 'コピーできませんでした')}>
                      <Copy className="size-3.5" />
                      URLをコピー
                    </Button>
                  )}
                  {usable && (
                    <Button type="button" size="sm" variant={confirm?.id === s.id ? 'destructive' : 'outline'} onClick={() => (confirm?.id === s.id && confirm.action === 'revoke' ? act(s.id, 'revoke') : setConfirm({ id: s.id, action: 'revoke' }))}>
                      {confirm?.id === s.id && confirm.action === 'revoke' ? '無効にする' : '無効化'}
                    </Button>
                  )}
                  {!usable && (
                    <Button type="button" size="sm" variant={confirm?.id === s.id ? 'destructive' : 'outline'} onClick={() => (confirm?.id === s.id && confirm.action === 'delete' ? act(s.id, 'delete') : setConfirm({ id: s.id, action: 'delete' }))}>
                      {confirm?.id === s.id && confirm.action === 'delete' ? '削除する' : '削除'}
                    </Button>
                  )}
                  <span className="ml-auto text-[10px] text-muted-foreground">期限 {dateWithDay(s.expires_at.slice(0, 10))}</span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// スケジュールの共有(LINE等で送るリンクとメッセージ)。SCHEDULE画面の右上・チーム全体の日付の詳細・練習予定の詳細(EventSheet)から開く。
// 共有する日付をカレンダーで選ぶ(1日・連続しない複数の日・なぞって範囲・月をまたいで選べる)。回答の種類は日ごとに自動で決める:
//   予定のない日 = 参加可能時間、予定のある日 = 出欠(1日に複数の予定がある場合は予定ごとに含める/含めないを選べる)
// メッセージは自動で作る(編集しない)。「リンクを作成し共有する」で、確認 → 発行 → 発行したURLをメッセージに入れる → OSの共有メニューの順に進む。
//   ・発行中は重ねて発行しない(押せない・ローディング表示)。発行に失敗したときは共有メニューを開かない
//   ・共有メニューを開けなかった(iOS で発行の通信の後にユーザー操作の扱いが切れた等)・キャンセルした場合は、発行済みのリンクを
//     そのまま使う「共有する」「コピー」を表示する(もう一度発行しない)
//   ・選んだ日付・予定・回答期限を変えると、発行済みのリンクは使わない(古いリンクをメッセージに入れない)
// initial: { dates: ['YYYY-MM-DD', ...], eventIds?: [予定ID](その日の予定のうち、含める予定を限定する) }。
//   SCHEDULE の共有ボタンからは日付を選ばずに開く(dates: [])。日付の詳細(この日のスケジュール確認を共有する)・予定の詳細からはその日を選んだ状態で開く。
// 日付の基準は日本時間(JST)の今日。今日より前の日は選べない(カレンダーで薄く表示し、タップ・なぞる操作・期間ボタンでも選ばない)。
// カレンダーの下の「今週」「来週」「来月」は、選択中の日付を置き換える(その後も1日ずつの追加・解除・なぞる操作ができる)
// TYPE(回答画面の表示形式): ブロック形式(既定)/ カレンダー形式。発行したリンクに保存する(Migration 048 の create_schedule_share_typed)。
//   日付を変えても選択は変えない(日数による自動の切り替えはしない)。048 の適用前のDBでは選べない(リンクは従来どおりカレンダー形式で表示される)
// CONTENT: 3日以上は最初の2日だけを表示し、残りは「残り○日間を表示」で開く(表示だけ。折りたたんだ日・予定も共有の対象のまま)
// onCreateEvent(date): CONTENT の「予定を作成」(呼び出し側が練習・大会の作成の画面を開く。選択はこのシートの状態として残る)
// createdEvent: { id, date, kind, seq } 作成した予定(seq が変わるたびに1回だけ、その予定を共有の対象に加える。ほかの予定の選択は変えない)
// eventsVersion: 予定を作成したときに呼び出し側が増やす(予定を取り直し、その日を出欠の確認に切り替える)
export function ScheduleShareSheet({ open, onOpenChange, teamId, teamName, backend, initial, readOnly, onCreateEvent, createdEvent = null, eventsVersion = 0 }) {
  const today = jstToday()
  const lastSelectable = addDays(today, SHARE_SELECTABLE_DAYS)
  const [selected, setSelected] = useState(() => new Set((initial?.dates ?? []).filter((d) => d >= today)))
  // 予定を限定した日: 日付 → 含める予定の ID の Set(ない日は、その日のすべての予定を含める)
  const [picks, setPicks] = useState(() => {
    const m = new Map()
    if (initial?.eventIds?.length && initial?.dates?.length === 1) m.set(initial.dates[0], new Set(initial.eventIds))
    return m
  })
  const [month, setMonth] = useState(() => monthStartOf([...(initial?.dates ?? [])].sort()[0] ?? today))
  const [displayType, setDisplayType] = useState(DEFAULT_DISPLAY_TYPE)
  // 表示形式を保存できるサーバーか(Migration 048。未定の列の有無で判定する。048 は1つのトランザクションで適用する)。
  //   null = 確認中 / true = 048 の適用後 / false = 048 の適用前と確認できた / 'error' = 通信の障害などで確認できない
  //   確認できないときは、カレンダー形式に切り替えて発行しない(発行のときに確かめ直し、それでも確認できなければエラーを表示する)
  const [typedSupported, setTypedSupported] = useState(null)
  useEffect(() => {
    let cancelled = false
    undecidedAvailable(backend).then(
      (ok) => !cancelled && setTypedSupported(ok === true),
      () => !cancelled && setTypedSupported('error')
    )
    return () => {
      cancelled = true
    }
  }, [backend])
  const [expanded, setExpanded] = useState(false) // CONTENT の折りたたみ(表示だけ)
  const [deadline, setDeadline] = useState('')
  const [link, setLink] = useState(null) // { key, id, url, expiresAt, message }
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [issuedVersion, setIssuedVersion] = useState(0)

  // 予定の取得範囲: 表示中の月と、選んだ日付を含む範囲
  const sortedDates = useMemo(() => [...selected].sort(), [selected])
  const monthEnd = addDays(monthStartOf(addDays(month, 31)), -1)
  const from = sortedDates[0] && sortedDates[0] < month ? sortedDates[0] : month
  const to = sortedDates.at(-1) && sortedDates.at(-1) > monthEnd ? sortedDates.at(-1) : monthEnd
  const { events: rangeEvents, refresh: refreshEvents } = usePracticeEvents(backend, teamId, from, to)
  // 練習・公式戦・大会(デモの予定は共有しない)
  const events = useMemo(() => rangeEvents.filter((e) => !e.demo), [rangeEvents])
  const eventDates = useMemo(() => new Set(events.map((e) => e.game_date)), [events])
  // 予定を作成して戻ったとき・シートを開き直したときは、予定を取り直す(その日が出欠の確認に切り替わる)
  useEffect(() => {
    if (open) refreshEvents()
  }, [open, eventsVersion, refreshEvents])

  const excluded = useMemo(() => {
    const ex = new Set()
    for (const e of events) {
      const p = picks.get(e.game_date)
      if (p && !p.has(e.id)) ex.add(e.id)
    }
    return ex
  }, [events, picks])
  // 作成した予定(createdEvent)を共有の対象に加える(1回だけ)。その日を選び、その日の予定のうち、作成前に含めていた予定はそのまま、
  // 作成した予定を加える(その日を選んでいなかった場合は、作成した予定だけ)。ほかの日・予定の選択は変えない。折りたたんだ日なら開く
  const [appliedCreated, setAppliedCreated] = useState(null)
  if (createdEvent && createdEvent.seq !== appliedCreated) {
    setAppliedCreated(createdEvent.seq)
    const { id, date } = createdEvent
    const wasSelected = selected.has(date)
    const before = wasSelected ? (picks.get(date) ?? new Set(events.filter((e) => e.game_date === date).map((e) => e.id))) : new Set()
    setSelected(new Set([...selected, date]))
    setPicks(new Map(picks).set(date, new Set([...before, id])))
    const index = [...new Set([...selected, date])].sort().indexOf(date)
    if (index >= COLLAPSED_DAYS) setExpanded(true)
  }
  const days = useMemo(() => planShareDays(sortedDates, events, excluded), [sortedDates, events, excluded])
  const request = datesShareRequest(days)
  const effectiveType = typedSupported === true ? displayType : null
  const settingsKey = JSON.stringify({ ...request, eventIds: [...request.eventIds].sort(), deadline: deadline || null, displayType: effectiveType })
  const current = link?.key === settingsKey ? link : null
  const invalid = validateDatesShare({ days, deadline: deadline || null }, today)
  const end = sortedDates.at(-1)

  function flash(text) {
    setNotice(text)
    setTimeout(() => setNotice((n) => (n === text ? '' : n)), 3000)
  }

  // 期間ボタン: 選択を置き換える(予定の限定も解除する)。来月はそのカレンダーへ移る。今週・来週は、表示中の月に選んだ日がなければその月へ移る
  function applyPreset(key) {
    const dates = presetDates(key, today, lastSelectable)
    setSelected(new Set(dates))
    setPicks(new Map())
    if (!dates.length) return
    const first = monthStartOf(dates[0])
    if (key === 'nextMonth' || !dates.some((d) => monthStartOf(d) === month)) setMonth(first)
  }

  function toggleEvent(date, id) {
    setPicks((prev) => {
      const next = new Map(prev)
      const dayEvents = events.filter((e) => e.game_date === date)
      const base = prev.get(date) ?? new Set(dayEvents.map((e) => e.id))
      const set = new Set(base)
      if (set.has(id)) set.delete(id)
      else set.add(id)
      if (dayEvents.every((e) => set.has(e.id))) next.delete(date)
      else next.set(date, set)
      return next
    })
  }

  // 発行済みのリンクで共有する(発行はしない)。OSの共有メニュー → 使えなければメッセージをコピー
  async function shareIssued(l) {
    if (navigator.share) {
      try {
        await navigator.share({ text: l.message })
        flash('共有しました')
        return
      } catch (err) {
        if (err?.name === 'AbortError') {
          flash('共有をキャンセルしました。下のボタンから同じリンクをもう一度共有できます')
          return
        }
        // NotAllowedError(発行の通信の後にユーザー操作の扱いが切れた等)・非対応: 下の「共有する」「コピー」を使う
        if (err?.name === 'NotAllowedError') {
          flash('リンクを作成しました。「共有する」を押して送ってください')
          return
        }
      }
    }
    flash((await copyText(l.message)) ? 'リンクを作成し、メッセージをコピーしました' : 'リンクを作成しました。下のボタンからコピーしてください')
  }

  async function createAndShare() {
    if (busyRef.current || typedSupported === null) return
    if (current) {
      await shareIssued(current)
      return
    }
    if (invalid) return
    if (readOnly) {
      setError('Preview版では、開発・テスト専用チーム以外のリンクは作成できません')
      return
    }
    busyRef.current = true
    setBusy(true)
    setError('')
    // 表示形式に対応しているか確認できていない(通信の障害など)ときは、ここで確かめ直す。
    // 確認できなければ発行しない(選んだ表示形式と違うカレンダー形式のリンクを作らない)。選択はそのまま残す
    let supported = typedSupported
    if (supported === 'error') {
      try {
        supported = (await undecidedAvailable(backend)) === true
        setTypedSupported(supported)
      } catch {
        setError('サーバーの対応状況を確認できませんでした。通信状況を確認して、もう一度お試しください')
        busyRef.current = false
        setBusy(false)
        return
      }
    }
    const sendType = supported === true ? displayType : null
    // 送る内容は、押した時点の選択で固定する(発行中に選択を変えても、発行したリンクとメッセージは一致する)
    const key = supported === typedSupported ? settingsKey : JSON.stringify({ ...JSON.parse(settingsKey), displayType: sendType })
    const snapshot = days
    const snapDeadline = deadline || null
    const args = {
      p_team_id: teamId,
      p_dates: request.dates,
      p_availability_dates: request.availabilityDates,
      p_event_ids: request.eventIds,
      p_title: '',
      p_deadline: snapDeadline,
    }
    try {
      // 表示形式を保存できるサーバー(048)では、表示形式を指定して発行する。それ以外は 047 の発行の関数(表示形式なし = カレンダー形式)
      const { data, error: err } = sendType
        ? await supabase.rpc('create_schedule_share_typed', { ...args, p_display_type: sendType })
        : await supabase.rpc('create_schedule_share_dates', args)
      const row = Array.isArray(data) ? data[0] : data
      if (err || !row?.token) {
        // 発行の関数がない(Migration 047 の適用前のDB)ときは、通信の問題と区別して案内する
        const missing = err?.code === 'PGRST202' || /Could not find the function/i.test(err?.message ?? '')
        setError(
          missing
            ? 'サーバーの更新の前のため、この方法ではリンクを作成できません(運営者による更新をお待ちください)'
            : err?.message && /[ぁ-んァ-ン一-龥]/.test(err.message)
              ? err.message
              : 'リンクを作成できませんでした。通信状況を確認してください'
        )
        return
      }
      const url = shareUrl(row.token)
      const message = buildDatesShareMessage({ teamName, days: snapshot, deadline: snapDeadline, url })
      rememberLink(row.id, url, row.expires_at, teamId)
      const issued = { key, id: row.id, url, expiresAt: row.expires_at, message }
      setLink(issued)
      setIssuedVersion((v) => v + 1)
      await shareIssued(issued)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const preview = buildDatesShareMessage({ teamName, days, deadline: deadline || null, url: current?.url ?? '(リンクを作成すると、ここにURLが入ります)' })

  return (
    <GameSetupSheet open={open} onOpenChange={onOpenChange} eyebrow="SHARE" title="スケジュールを共有" onSubmit={(e) => e.preventDefault()}>
      <SetupSection icon={CalendarRange} title="PERIOD" sub={selected.size ? `${selected.size}日を選択中` : '日付をタップ・なぞって選択'}>
        <ShareCalendar
          month={month}
          onMonthChange={setMonth}
          minMonth={monthStartOf(today)}
          maxMonth={monthStartOf(lastSelectable)}
          selected={selected}
          onChange={setSelected}
          eventDates={eventDates}
          isSelectable={(d) => d >= today && d <= lastSelectable}
        />
        <div className="grid grid-cols-3 gap-1.5" data-testid="share-presets">
          {SHARE_PRESETS.map((p) => (
            <Chip key={p.key} active={false} onClick={() => applyPreset(p.key)} className="press" data-testid={`share-preset-${p.key}`}>
              {p.label}
            </Chip>
          ))}
        </div>
        {selected.size > 0 && (
          <button type="button" onClick={() => setSelected(new Set())} className="self-end text-xs font-bold text-primary" data-testid="share-clear-dates">
            一括解除
          </button>
        )}
      </SetupSection>

      <SetupSection
        icon={LayoutGrid}
        title="TYPE"
        sub={
          typedSupported === false
            ? 'サーバーの更新後に選べます(現在はカレンダー形式で表示されます)'
            : typedSupported === 'error'
              ? 'サーバーの対応状況を確認できませんでした。リンクの作成時にもう一度確認します'
              : '共有リンクの回答画面の表示形式'
        }
      >
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="回答画面の表示形式" data-testid="share-types">
          {DISPLAY_TYPES.map((t) => {
            const on = typedSupported !== false && displayType === t.key
            return (
              <button
                key={t.key}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={typedSupported === false}
                onClick={() => setDisplayType(t.key)}
                className={cn(
                  'press relative flex flex-col gap-1.5 rounded-xl border-2 p-2 text-left disabled:opacity-60',
                  on ? 'border-secondary bg-secondary/5 shadow-sm' : 'bg-background'
                )}
                data-testid={`share-type-${t.key}`}
              >
                {on && (
                  <span className="absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                )}
                {t.key === 'block' ? <BlockPreview /> : <CalendarPreview />}
                <span className="text-xs font-bold leading-tight">{t.label}</span>
                <span className="text-[10px] leading-tight text-muted-foreground">{t.hint}</span>
              </button>
            )
          })}
        </div>
      </SetupSection>

      <SetupSection icon={ListChecks} title="CONTENT" sub="回答の種類は自動で決まります">
        {days.length === 0 ? (
          <p className="rounded-xl bg-muted px-3 py-3 text-center text-xs text-muted-foreground">カレンダーで共有する日付を選んでください</p>
        ) : (
          <>
          <p className="text-xs font-bold text-muted-foreground tabular-nums" data-testid="share-days-summary">
            {(() => {
              const availability = days.filter((d) => d.type === 'availability').length
              const attendance = days.filter((d) => d.type === 'attendance')
              const eventCount = attendance.reduce((n, d) => n + d.chosen.length, 0)
              return [`${days.length}日間`, availability ? `参加可能時間 ${availability}日` : null, attendance.length ? `出欠 ${attendance.length}日(予定${eventCount}件)` : null].filter(Boolean).join('・')
            })()}
          </p>
          <ul className="flex flex-col gap-1.5" aria-label="共有する日付と内容" data-testid="share-days">
            {(expanded || days.length <= COLLAPSED_DAYS ? days : days.slice(0, COLLAPSED_DAYS)).map((d) => (
              <li key={d.date} className="flex flex-col gap-1 rounded-xl border p-2" data-testid="share-day" data-date={d.date} data-type={d.type}>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold tabular-nums">{dateWithDay(d.date)}</span>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10px] font-bold',
                      d.type === 'attendance' ? 'bg-secondary text-secondary-foreground' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    )}
                  >
                    {d.type === 'attendance' ? '出欠' : '参加可能時間'}
                  </span>
                  {d.type === 'availability' && onCreateEvent && !readOnly && (
                    <Button type="button" size="sm" variant="outline" className="ml-auto h-8 rounded-lg text-xs" onClick={() => onCreateEvent(d.date)} data-testid="share-create-event">
                      <CalendarPlus className="size-3.5" />
                      予定を作成
                    </Button>
                  )}
                </div>
                {d.type === 'attendance' && (
                  <ul className="flex flex-col gap-0.5">
                    {d.events.map((e) => {
                      const checked = d.chosen.includes(e)
                      return (
                        <li key={e.id}>
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() => toggleEvent(d.date, e.id)}
                            className="press flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-muted"
                            data-testid="share-event"
                          >
                            <span className={cn('flex size-5 shrink-0 items-center justify-center rounded border', checked ? 'border-secondary bg-secondary text-secondary-foreground' : 'bg-background')}>
                              {checked && <Check className="size-3.5" strokeWidth={3} />}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-xs font-bold tabular-nums">
                              {formatEventTime(e)}
                              {e.location ? ` ${e.location}` : ''}
                            </span>
                            <span className={cn('shrink-0 rounded px-1 text-[10px] font-bold', e.kind === 'official' || e.kind === 'tournament' ? 'bg-secondary text-secondary-foreground' : 'bg-primary/10 text-primary')}>
                              {e.kind === 'tournament' ? '大会' : e.kind === 'official' ? '公式戦' : '練習'}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {days.length > COLLAPSED_DAYS && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="press flex h-10 items-center justify-center gap-1 rounded-xl border border-dashed text-xs font-bold text-muted-foreground"
              data-testid="share-days-toggle"
            >
              {expanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
              {expanded ? '折りたたむ' : `残り${days.length - COLLAPSED_DAYS}日間を表示`}
            </button>
          )}
          </>
        )}
      </SetupSection>

      <SetupSection icon={Timer} title="DEADLINE">
        <div className="grid grid-cols-2 gap-1.5">
          <Chip active={!deadline} onClick={() => setDeadline('')}>
            なし
          </Chip>
          <Input aria-label="回答期限" type="date" value={deadline} min={today} max={maxDeadline(today)} onChange={(e) => setDeadline(e.target.value)} className={cn('h-10 rounded-xl text-sm', deadline && 'border-secondary')} />
        </div>
      </SetupSection>

      <SetupSection icon={Share2} title="SHARE" sub={end ? `リンクの有効期限 ${dateWithDay(current ? current.expiresAt.slice(0, 10) : expiryDate(end, deadline || null))}まで` : undefined}>
        {days.length > 0 && (
          <pre className="max-h-48 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-xl border bg-muted/30 px-3 py-2 font-sans text-xs leading-relaxed" aria-label="共有メッセージ" data-testid="share-message">
            {preview}
          </pre>
        )}
        {(invalid || error) && days.length > 0 && <p className="rounded-lg bg-destructive/10 px-2 py-1.5 text-xs font-bold text-destructive" data-testid="share-error">{error || invalid}</p>}
        {current ? (
          <div className="flex flex-col gap-2" data-testid="share-issued">
            <Button type="button" className="h-12 rounded-xl font-bold" onClick={() => shareIssued(current)} data-testid="share-again">
              <Send className="size-4" />
              共有する
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={async () => flash((await copyText(current.message)) ? 'メッセージをコピーしました' : 'コピーできませんでした')}>
                <Copy className="size-4" />
                全文をコピー
              </Button>
              <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={async () => flash((await copyText(current.url)) ? 'URLをコピーしました' : 'コピーできませんでした')}>
                <Link2 className="size-4" />
                URLだけコピー
              </Button>
            </div>
          </div>
        ) : (
          <Button type="button" className="h-12 rounded-xl font-bold" disabled={!!invalid || busy || typedSupported === null} aria-busy={busy} onClick={createAndShare} data-testid="share-create">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Share2 className="size-4" />}
            {busy ? '作成中...' : 'リンクを作成し共有する'}
          </Button>
        )}
        {notice && (
          <p role="status" className="rounded-lg bg-emerald-500/10 px-2 py-1.5 text-center text-xs font-bold text-emerald-700 dark:text-emerald-400" data-testid="share-notice">
            {notice}
          </p>
        )}
      </SetupSection>

      <IssuedLinks teamId={teamId} refreshKey={issuedVersion} onNotice={flash} />
    </GameSetupSheet>
  )
}
