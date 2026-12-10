import { useEffect, useMemo, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { BLOCKS, BLOCK_HOURS, HOURS, blockState, dayStatus, DAY_STATUS, eventDisplaySpan, eventLanes, formatBlock, formatEventTime, isAllDayEvent } from '@/lib/schedule'
import { useGridInput } from '@/components/schedule/useGridInput'
import { parseLocalDate } from '@/lib/dates'
import { cn } from '@/lib/utils'

const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']
const ROW_H = 24 // 1時間の高さ(px)。入力ブロック(2時間)はこの2倍
// グリッドの最小の幅(px)。時刻の列(32px) + 7日 × 40px(「終日OK」が読める幅)。これより狭い画面では、グリッドの中だけを横にスクロールする
const MIN_GRID_WIDTH = 312
// 予定の見た目(練習(親)と公式戦)
const EVENT_STYLE = {
  practice: { block: 'bg-primary text-primary-foreground', pill: 'bg-primary text-primary-foreground', label: '練習' },
  official: { block: 'bg-secondary text-secondary-foreground', pill: 'bg-secondary text-secondary-foreground', label: '公式戦' },
  tournament: { block: 'bg-secondary text-chart-3', pill: 'bg-secondary text-chart-3', label: '大会' },
}
const eventStyle = (e) => EVENT_STYLE[e.kind === 'official' || e.kind === 'tournament' ? e.kind : 'practice']

// 練習予定ブロックの位置と大きさ(自分の予定・チーム全体で共通)。縦は開始〜終了の時刻、横は列の全幅を
// 重なる予定の数で等分する。終日の予定(開始・終了とも未設定)は 0:00〜24:00 の縦列全体(表示上だけ。DBの時刻は null のまま)。
// 開始が未設定で終了だけある予定はnull(従来どおり日付の下に表示する)
function eventBox(event, lanes) {
  const span = eventDisplaySpan(event)
  if (!span) return null
  const { lane, lanes: n } = lanes.get(event.id) ?? { lane: 0, lanes: 1 }
  const width = 100 / n
  return {
    top: (span[0] / 60) * ROW_H + 1,
    height: Math.max(((span[1] - span[0]) / 60) * ROW_H - 2, 18),
    left: `calc(${lane * width}% + 1px)`,
    width: `calc(${width}% - 2px)`,
  }
}

// チーム表示のヒートマップの濃さ(参加可能人数 / チームの人数)。色の段階には上限があるが、人数はそのまま表示する
function heatClass(count, total) {
  if (!count) return ''
  const r = total ? count / total : 0
  if (r >= 0.75) return 'bg-emerald-600 text-white'
  if (r >= 0.5) return 'bg-emerald-500 text-white'
  if (r >= 0.25) return 'bg-emerald-400/70 text-emerald-950'
  return 'bg-emerald-300/50 text-emerald-950'
}

// 週間スケジュールのグリッド(横=7日、縦=0〜24時)。ページ全体と一緒に縦スクロールする(グリッドだけの縦スクロールは持たない)。
// 横方向は画面の幅に合わせる。画面がグリッドの最小の幅より狭いときだけ、グリッドの枠の中を横にスクロールする
// (ページ全体は横にスクロールしない。横にスクロールできる間は、日付の見出しはページの縦スクロールに追従しない)。
// mode='me': 選択中のメンバーの参加可能時間帯を、2時間ごとのブロックをタップ・なぞって選択・解除する。
//   入力の判定は useGridInput(指の座標から押したブロックを計算し、ブラウザの click の補正・二重発火を使わない)。
//   終日ボタンは 未回答 → 終日OK → 終日NG → 未回答 の順に切り替える。
// mode='team': 1時間ごとの参加可能人数をヒートマップで表示する。選択は日付単位(日付の見出し・その日の時間帯のどこをタップしてもその日を選ぶ)。
//   選んだ日(selectedDate)は、見出しと時間帯の列全体を薄い赤(focusDate と同じ bg-primary/10)で示す。ヒートマップの色はそのまま。
// 練習予定は開始〜終了の時間帯を塗りつぶしたブロックで重ね(自分の予定・チーム全体で同じ表示)、タップすると出欠を入力する画面を開く。
// 予定と重なる時間帯の参加可能時間は、日付をタップして開く1日分の入力画面で入力する。
// 時刻が未設定(開始・終了とも空)の練習・大会は終日の予定として、0:00〜24:00 の縦列全体を予定のブロックで覆う(日付の見出しには重ねて出さない。時刻のない公式戦は従来どおり見出しの下)。
// 終日の予定がある日は、その日の時間帯のセル(参加可能時間の入力・ヒートマップ)を表示せず、なぞる操作・タップの入力の対象からも外す
// (登録済みの参加可能時間は変更しない。日付の見出し・終日ボタン・1日分の入力画面はそのまま使える)
export function WeekGrid({
  dates,
  mode,
  today,
  focusDate,
  memberMasks, // Map(date -> mask) 選択中のメンバーの分
  countsByDate, // Map(date -> number[24]) チーム全体
  allDayCountByDate, // Map(date -> number) 終日参加可能の人数(チーム全体)
  rosterSize,
  events,
  selectedDate, // チーム表示で選んでいる日(1日だけ)
  onToggleBlock, // (date, block) 自分の入力: 2時間ブロックの切り替え(タップ)
  onPaintBlock, // (date, block, on) 自分の入力: なぞる操作で選択(on)・解除(off)
  onSelectCell, // (date) チーム表示: 日付の選択(時間帯のセルをタップしたとき)
  onDayAllDay, // (date) 終日ボタン(未回答 → 終日OK → 終日NG → 未回答。allDayChoice のときは回答を選ぶ画面を開く)
  allDayChoice = false, // 終日ボタンで回答を選ぶ画面を開く(共有リンクのカレンダー形式)。ボタンには現在の回答を表示する
  onDayHeader, // (date) 日付見出しのタップ
  onEventClick, // (eventId) 練習予定のタップ
  editableDates, // Set(date) 入力できる日(スケジュール共有リンクの期間)。省略時はすべての日
}) {
  const isMe = mode === 'me'
  const canEdit = (date) => !editableDates || editableDates.has(date)
  // 終日の予定がある日(時間帯のセルを予定のブロックで覆う日)
  const coveredDates = useMemo(() => new Set(events.filter(isAllDayEvent).map((e) => e.game_date)), [events])
  const { rootRef, isKeyboardClick } = useGridInput({
    enabled: isMe,
    rowHeight: ROW_H,
    // 覆われた日の時間帯は、タップ・なぞる操作で入力しない(ほかの日からなぞってきた場合も塗らない)
    canEdit: (date) => canEdit(date) && !coveredDates.has(date),
    isFull: (date, block) => blockState(memberMasks.get(date), block) === 'full',
    onToggleBlock,
    onPaintBlock,
    onAllDay: onDayAllDay,
  })

  const eventsByDate = useMemo(() => {
    const map = new Map()
    for (const e of events) {
      if (!map.has(e.game_date)) map.set(e.game_date, [])
      map.get(e.game_date).push(e)
    }
    return map
  }, [events])

  // 枠の幅がグリッドの最小の幅より狭いか(狭いときだけ横スクロールの領域にする。通常の幅では日付の見出しをページの縦スクロールに追従させるため)
  const frameRef = useRef(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const frame = frameRef.current
    if (!frame || typeof ResizeObserver === 'undefined') return
    const update = () => setNarrow(frame.clientWidth < MIN_GRID_WIDTH)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={frameRef}
      className={cn('w-full min-w-0 rounded-2xl border bg-card', narrow ? 'overflow-x-auto overscroll-x-contain' : 'overflow-clip')}
      data-testid="week-grid-frame"
    >
    <div ref={rootRef} data-no-pull-refresh className="relative touch-manipulation select-none [-webkit-tap-highlight-color:transparent] [-webkit-touch-callout:none]" style={{ minWidth: MIN_GRID_WIDTH }} data-testid="week-grid">
      {/* 日付の見出し(ページを縦スクロールしても上に固定) */}
      <div className="sticky top-0 z-30 flex border-b bg-card/95 backdrop-blur">
        <div className="w-8 shrink-0" />
        {dates.map((date) => {
          const d = parseLocalDate(date)
          const wd = d.getDay()
          const status = dayStatus(memberMasks.get(date))
          const counts = countsByDate.get(date)
          const max = counts ? Math.max(...counts) : 0
          const dayEvents = eventsByDate.get(date) ?? []
          const untimed = dayEvents.filter((e) => !eventDisplaySpan(e))
          const allDayCount = allDayCountByDate?.get(date) ?? 0
          return (
            <div
              key={date}
              className={cn('flex min-w-0 flex-1 flex-col items-center gap-0.5 px-0.5 pt-1 pb-1', (date === focusDate || (!isMe && date === selectedDate)) && 'bg-primary/10')}
              data-selected={(!isMe && date === selectedDate) || undefined}
            >
              <button
                type="button"
                data-day-header
                onClick={() => onDayHeader(date)}
                aria-label={`${d.getMonth() + 1}月${d.getDate()}日(${DAY_LABELS[wd]})`}
                aria-pressed={!isMe ? date === selectedDate : undefined}
                className="press flex w-full flex-col items-center rounded-lg py-0.5 leading-none"
              >
                <span className={cn('text-[10px] font-bold', wd === 0 ? 'text-red-600' : wd === 6 ? 'text-blue-600' : 'text-muted-foreground')}>{DAY_LABELS[wd]}</span>
                <span
                  className={cn(
                    'mt-0.5 flex h-6 min-w-6 items-center justify-center rounded-full px-1 font-heading text-sm tabular-nums',
                    date === today && 'bg-secondary text-secondary-foreground'
                  )}
                >
                  {d.getDate() === 1 ? `${d.getMonth() + 1}/1` : d.getDate()}
                </span>
              </button>
              {isMe ? (
                <button
                  type="button"
                  data-allday={date}
                  disabled={!canEdit(date)}
                  onClick={(e) => isKeyboardClick(e) && onDayAllDay(date)}
                  data-state={status}
                  aria-label={`${d.getMonth() + 1}月${d.getDate()}日: ${
                    allDayChoice
                      ? `${status === DAY_STATUS.allDay ? '全日OK' : status === DAY_STATUS.unavailable ? '終日NG' : status === DAY_STATUS.partial ? '一部の時間帯を入力済み' : status === DAY_STATUS.undecided ? '未定' : '未回答'}(タップで回答を選ぶ)`
                      : status === DAY_STATUS.allDay ? '終日OK(タップで終日NG)' : status === DAY_STATUS.unavailable ? '終日NG(タップで未回答)' : status === DAY_STATUS.partial ? '一部の時間帯を入力済み(タップで終日OK)' : status === DAY_STATUS.undecided ? '未定(タップで終日OK)' : '未回答(タップで終日OK)'
                  }`}
                  className={cn(
                    'flex h-7 w-full items-center justify-center gap-0.5 rounded-md text-[10px] font-bold leading-none whitespace-nowrap disabled:invisible',
                    status === DAY_STATUS.allDay
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : status === DAY_STATUS.unavailable
                        ? 'bg-destructive text-white shadow-sm'
                        : status === DAY_STATUS.undecided
                          ? 'bg-amber-400 text-amber-950 shadow-sm'
                          : 'border border-dashed border-muted-foreground/40 bg-background text-muted-foreground'
                  )}
                >
                  <span className="pointer-events-none">
                    {status === DAY_STATUS.unavailable
                      ? '終日NG'
                      : status === DAY_STATUS.undecided
                        ? '未定'
                        : !allDayChoice || status === DAY_STATUS.allDay
                          ? '終日OK'
                          : status === DAY_STATUS.partial
                            ? '時間指定'
                            : '回答'}
                  </span>
                </button>
              ) : (
                <span className="flex h-7 w-full flex-col items-center justify-center rounded-md bg-muted text-[9px] leading-none text-muted-foreground">
                  最大
                  <span className={cn('font-heading text-sm leading-none tabular-nums', max > 0 ? 'text-emerald-700 dark:text-emerald-400' : '')}>{max}</span>
                </span>
              )}
              {!isMe && allDayCount > 0 && (
                <span className="w-full truncate rounded bg-emerald-600 px-0.5 text-center text-[9px] font-bold leading-4 text-white" aria-label={`終日参加可能 ${allDayCount}人`}>
                  終日{allDayCount}
                </span>
              )}
              {untimed.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  data-event-block
                  onClick={() => onEventClick(e.id)}
                  aria-label={`${eventStyle(e).label} ${formatEventTime(e)}の予定。タップで出欠を入力`}
                  className={cn('press w-full truncate rounded px-0.5 text-[9px] font-bold leading-4', eventStyle(e).pill)}
                >
                  {eventStyle(e).label}
                </button>
              ))}
            </div>
          )
        })}
      </div>

      <div className="flex">
        {/* 時刻 */}
        <div className="w-8 shrink-0 border-r bg-card">
          {HOURS.map((h) => (
            <div key={h} style={{ height: ROW_H }} className="relative">
              {h % BLOCK_HOURS === 0 && h > 0 && (
                <span className="absolute -top-1.5 right-1 text-[9px] font-medium tabular-nums text-muted-foreground">{h}:00</span>
              )}
            </div>
          ))}
        </div>

        {dates.map((date) => {
          const mask = memberMasks.get(date)
          const status = dayStatus(mask)
          const counts = countsByDate.get(date) ?? []
          const dayEvents = eventsByDate.get(date) ?? []
          const lanes = eventLanes(dayEvents)
          const covered = coveredDates.has(date)
          return (
            <div
              key={date}
              data-cells={isMe ? date : undefined}
              className={cn(
                'relative min-w-0 flex-1 border-r last:border-r-0',
                date === focusDate && 'bg-primary/5',
                !isMe && date === selectedDate && 'bg-primary/10',
                isMe && !covered && status === DAY_STATUS.unavailable && 'bg-destructive/10',
                isMe && !canEdit(date) && 'bg-muted/60'
              )}
            >
              {covered ? (
                // 終日の予定で覆う日: 時間帯のセルは出さない(高さだけ確保する)。チーム全体では、空いている所をタップしてもその日を選ぶ
                <div aria-hidden style={{ height: ROW_H * 24 }} onClick={isMe ? undefined : () => onSelectCell(date)} data-covered={date} />
              ) : isMe
                ? BLOCKS.map((b) => {
                    const state = blockState(mask, b)
                    return (
                      <button
                        key={b}
                        type="button"
                        data-block={`${date}|${b}`}
                        aria-label={`${date} ${formatBlock(b)} ${state === 'full' ? '参加可能' : state === 'partial' ? '一部参加可能' : '未選択'}`}
                        aria-pressed={state === 'full'}
                        style={{ height: ROW_H * BLOCK_HOURS }}
                        disabled={!canEdit(date)}
                        onClick={(e) => isKeyboardClick(e) && onToggleBlock(date, b)}
                        className={cn(
                          'relative flex w-full items-center justify-center border-b border-border/60',
                          b % 3 === 2 && 'border-border',
                          state === 'full' && 'bg-emerald-500 text-white',
                          state === 'partial' && 'bg-emerald-500/35 text-emerald-900 dark:text-emerald-100',
                          state === 'none' && 'active:bg-muted'
                        )}
                      >
                        {state === 'full' && <Check className="pointer-events-none size-3.5" strokeWidth={3} />}
                        {state === 'partial' && <span className="pointer-events-none text-[9px] font-bold">一部</span>}
                      </button>
                    )
                  })
                : HOURS.map((h) => {
                    const count = counts[h] ?? 0
                    return (
                      <button
                        key={h}
                        type="button"
                        aria-label={`${date} ${h}:00〜${h + 1}:00 参加可能${count}人(タップでこの日を選択)`}
                        style={{ height: ROW_H }}
                        onClick={() => onSelectCell(date)}
                        className={cn(
                          'relative flex w-full items-center justify-center border-b border-border/50 font-bold tabular-nums leading-none',
                          h % BLOCK_HOURS === 1 && 'border-border',
                          count >= 100 ? 'text-[8px]' : 'text-[10px]',
                          heatClass(count, rosterSize)
                        )}
                      >
                        {count > 0 ? count : null}
                      </button>
                    )
                  })}

              {/* 練習予定(開始〜終了を塗りつぶし)。自分の予定・チーム全体で同じ位置・大きさで表示する(eventBoxで計算) */}
              {dayEvents.map((e) => {
                const box = eventBox(e, lanes)
                if (!box) return null
                const allDay = isAllDayEvent(e)
                return (
                  <button
                    key={e.id}
                    type="button"
                    data-event-block
                    onClick={() => onEventClick(e.id)}
                    aria-label={`${eventStyle(e).label} ${formatEventTime(e)}。タップで出欠を入力`}
                    className={cn(
                      'press absolute z-10 flex flex-col items-center overflow-hidden rounded-md px-px pt-0.5 text-center shadow-md ring-1 ring-white/70',
                      eventStyle(e).block
                    )}
                    style={box}
                  >
                    <span className="max-w-full truncate font-heading text-[8px] leading-tight tracking-wider">{eventStyle(e).label}</span>
                    <span className="max-w-full truncate text-[8px] font-bold leading-tight tabular-nums">{formatEventTime(e).replace('〜', '-')}</span>
                    {/* 終日の予定は縦に長いため、予定の名前(大会名・対戦相手)も表示する */}
                    {allDay && (e.name || e.opponent_name) && (
                      <span className="mt-1 max-w-full text-[8px] font-bold leading-tight [overflow-wrap:anywhere] opacity-90">{e.name || e.opponent_name}</span>
                    )}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
    </div>
  )
}
