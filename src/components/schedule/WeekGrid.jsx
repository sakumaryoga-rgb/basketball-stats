import { useEffect, useMemo, useRef } from 'react'
import { useLongPressDrag } from '@/hooks/useLongPressDrag'
import { HOURS, dayStatus, DAY_STATUS, eventHourSpan, hasHour } from '@/lib/schedule'
import { parseLocalDate } from '@/lib/dates'
import { cn } from '@/lib/utils'

const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']
const ROW_H = 28 // 1時間枠の高さ(px)
const INITIAL_HOUR = 8 // 開いたときに一番上に見せる時刻

// チーム表示のヒートマップの濃さ(参加可能人数 / チームの人数)
function heatClass(count, total) {
  if (!count) return ''
  const r = total ? count / total : 0
  if (r >= 0.75) return 'bg-emerald-600 text-white'
  if (r >= 0.5) return 'bg-emerald-500 text-white'
  if (r >= 0.25) return 'bg-emerald-400/70 text-emerald-950'
  return 'bg-emerald-300/50 text-emerald-950'
}

function cellKey(date, hour) {
  return `${date}|${hour}`
}

function parseKey(key) {
  const [date, hour] = key.split('|')
  return { date, hour: Number(hour) }
}

// ドラッグの始点・現在地から、選択中の長方形(日付×時間)を求める
function rangeOf(dates, fromKey, toKey) {
  const a = parseKey(fromKey)
  const b = parseKey(toKey ?? fromKey)
  const d1 = dates.indexOf(a.date)
  const d2 = dates.indexOf(b.date)
  if (d1 < 0 || d2 < 0) return null
  return {
    days: dates.slice(Math.min(d1, d2), Math.max(d1, d2) + 1),
    from: Math.min(a.hour, b.hour),
    to: Math.max(a.hour, b.hour),
  }
}

// 週間スケジュールのグリッド(横=7日、縦=0〜24時の1時間枠)。
// mode='me': 選択中のメンバーの参加可能時間帯を入力する。タップで1枠を切り替え、長押し(マウスはドラッグ)して
//   そのまま指を動かすと長方形の範囲をまとめて選択/解除する(始点の枠が未選択なら選択、選択済みなら解除)。
//   長押しが成立する前に指が動いたら通常のスクロールとして扱う(useLongPressDrag)。
// mode='team': 枠ごとの参加可能人数をヒートマップで表示し、タップした枠の内訳を下に表示する。
// 練習予定は該当する時間帯に枠線で重ねて表示する(タップは下の予定一覧から。グリッドの入力を邪魔しない)
export function WeekGrid({
  dates,
  mode,
  today,
  focusDate,
  memberMasks, // Map(date -> mask) 選択中のメンバーの分
  countsByDate, // Map(date -> number[24]) チーム全体
  rosterSize,
  events,
  selected, // { date, hour } チーム表示で選んだ枠
  onToggleCell, // (date, hour) 自分の入力: 1枠の切り替え
  onPaint, // (days, from, to, on) 自分の入力: 範囲の選択/解除
  onSelectCell, // (date, hour) チーム表示: 枠の選択
  onDayAllDay, // (date) 終日OKの切り替え
  onDayHeader, // (date) 日付見出しのタップ
}) {
  const scrollRef = useRef(null)
  const isMe = mode === 'me'

  const { drag, bind, rootRef } = useLongPressDrag({
    onDrop: (fromKey, toKey) => {
      const range = rangeOf(dates, fromKey, toKey)
      if (!range) return
      const start = parseKey(fromKey)
      onPaint(range.days, range.from, range.to, !hasHour(memberMasks.get(start.date), start.hour))
    },
  })

  // ドラッグ中の範囲と、その範囲を塗る値(始点が未選択なら選択)
  const preview = useMemo(() => {
    if (!drag || !isMe) return null
    const range = rangeOf(dates, drag.id, drag.over)
    if (!range) return null
    const start = parseKey(drag.id)
    return { ...range, on: !hasHour(memberMasks.get(start.date), start.hour) }
  }, [drag, dates, memberMasks, isMe])

  // 最初は朝8時あたりから見せる(0時から始まると夜の枠までのスクロールが長い)
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = INITIAL_HOUR * ROW_H
  }, [])

  const setScrollEl = (el) => {
    scrollRef.current = el
    rootRef.current = el
  }

  const eventsByDate = useMemo(() => {
    const map = new Map()
    for (const e of events) {
      if (!map.has(e.game_date)) map.set(e.game_date, [])
      map.get(e.game_date).push(e)
    }
    return map
  }, [events])

  return (
    <div
      ref={setScrollEl}
      data-no-pull-refresh
      className="relative max-h-[min(60svh,34rem)] overflow-auto overscroll-contain rounded-2xl border bg-card select-none [-webkit-touch-callout:none]"
    >
      <div className="min-w-[20rem]">
        {/* 日付の見出し(縦スクロールしても上に固定) */}
        <div className="sticky top-0 z-20 flex border-b bg-card/95 backdrop-blur">
          <div className="sticky left-0 z-10 w-9 shrink-0 bg-card/95" />
          {dates.map((date) => {
            const d = parseLocalDate(date)
            const wd = d.getDay()
            const status = dayStatus(memberMasks.get(date))
            const counts = countsByDate.get(date)
            const max = counts ? Math.max(...counts) : 0
            const hasEvent = eventsByDate.has(date)
            return (
              <div
                key={date}
                className={cn('flex min-w-0 flex-1 flex-col items-center gap-0.5 px-0.5 pt-1 pb-1', date === focusDate && 'bg-primary/10')}
              >
                <button
                  type="button"
                  onClick={() => onDayHeader(date)}
                  aria-label={`${d.getMonth() + 1}月${d.getDate()}日(${DAY_LABELS[wd]})`}
                  className="press flex w-full flex-col items-center rounded-lg py-0.5 leading-none"
                >
                  <span className={cn('text-[10px] font-bold', wd === 0 ? 'text-red-600' : wd === 6 ? 'text-blue-600' : 'text-muted-foreground')}>
                    {DAY_LABELS[wd]}
                  </span>
                  <span
                    className={cn(
                      'mt-0.5 flex h-6 min-w-6 items-center justify-center rounded-full px-1 font-heading text-sm tabular-nums',
                      date === today && 'bg-secondary text-secondary-foreground'
                    )}
                  >
                    {d.getDate() === 1 ? `${d.getMonth() + 1}/1` : d.getDate()}
                  </span>
                  <span className={cn('mt-0.5 size-1 rounded-full', hasEvent ? 'bg-primary' : 'bg-transparent')} />
                </button>
                {isMe ? (
                  <button
                    type="button"
                    onClick={() => onDayAllDay(date)}
                    aria-pressed={status === DAY_STATUS.allDay}
                    aria-label={`${d.getMonth() + 1}月${d.getDate()}日を終日参加可能にする`}
                    className={cn(
                      'press flex h-7 w-full items-center justify-center rounded-md text-[10px] font-bold leading-none',
                      status === DAY_STATUS.allDay
                        ? 'bg-emerald-500 text-white shadow-sm'
                        : status === DAY_STATUS.unavailable
                          ? 'bg-destructive/15 text-destructive'
                          : 'border border-dashed text-muted-foreground'
                    )}
                  >
                    {status === DAY_STATUS.unavailable ? '× NG' : '終日'}
                  </button>
                ) : (
                  <span className="flex h-7 w-full flex-col items-center justify-center rounded-md bg-muted text-[9px] leading-none text-muted-foreground">
                    最大
                    <span className={cn('font-heading text-sm leading-none tabular-nums', max > 0 ? 'text-emerald-700 dark:text-emerald-400' : '')}>
                      {max}
                    </span>
                  </span>
                )}
              </div>
            )
          })}
        </div>

        <div className="flex">
          {/* 時刻(横スクロールしても左に固定) */}
          <div className="sticky left-0 z-10 w-9 shrink-0 border-r bg-card">
            {HOURS.map((h) => (
              <div key={h} style={{ height: ROW_H }} className="relative">
                <span className="absolute -top-1.5 right-1 text-[9px] font-medium tabular-nums text-muted-foreground">{h === 0 ? '' : `${h}:00`}</span>
              </div>
            ))}
          </div>

          {dates.map((date) => {
            const mask = memberMasks.get(date)
            const status = dayStatus(mask)
            const counts = countsByDate.get(date) ?? []
            return (
              <div
                key={date}
                className={cn('relative min-w-0 flex-1 border-r last:border-r-0', date === focusDate && 'bg-primary/5', isMe && status === DAY_STATUS.unavailable && 'bg-destructive/5')}
              >
                {HOURS.map((h) => {
                  const key = cellKey(date, h)
                  const on = hasHour(mask, h)
                  const inPreview = preview && preview.days.includes(date) && h >= preview.from && h <= preview.to
                  const shown = inPreview ? preview.on : on
                  const count = counts[h] ?? 0
                  const isSelected = !isMe && selected?.date === date && selected?.hour === h
                  return (
                    <div
                      key={h}
                      data-drop={isMe ? key : undefined}
                      role="button"
                      tabIndex={-1}
                      aria-label={`${date} ${h}:00〜${h + 1}:00 ${isMe ? (on ? '参加可能' : '未選択') : `参加可能${count}人`}`}
                      aria-pressed={isMe ? on : isSelected}
                      style={{ height: ROW_H }}
                      onClick={() => (isMe ? onToggleCell(date, h) : onSelectCell(date, h))}
                      {...(isMe ? bind(key) : {})}
                      className={cn(
                        'relative flex items-center justify-center border-b border-dashed border-border/70 text-[10px] font-bold tabular-nums',
                        h % 6 === 5 && 'border-solid',
                        isMe && shown && 'bg-emerald-500/85',
                        isMe && inPreview && 'ring-2 ring-inset ring-emerald-700/60',
                        isMe && inPreview && !preview.on && 'bg-muted',
                        !isMe && heatClass(count, rosterSize),
                        isSelected && 'ring-2 ring-inset ring-secondary'
                      )}
                    >
                      {!isMe && count > 0 ? count : null}
                    </div>
                  )
                })}
                {(eventsByDate.get(date) ?? []).map((e) => {
                  const span = eventHourSpan(e)
                  if (!span) return null
                  return (
                    <div
                      key={e.id}
                      aria-hidden
                      className={cn(
                        'pointer-events-none absolute inset-x-0.5 overflow-hidden rounded-md border-2 px-0.5',
                        e.game_type === 'shooting' ? 'border-chart-3 bg-chart-3/15' : 'border-primary bg-primary/10'
                      )}
                      style={{ top: span[0] * ROW_H + 1, height: (span[1] - span[0]) * ROW_H - 2 }}
                    >
                      <span
                        className={cn(
                          'inline-block max-w-full truncate rounded-sm px-0.5 align-top font-heading text-[8px] leading-tight tracking-wider text-white',
                          e.game_type === 'shooting' ? 'bg-[oklch(0.5_0.11_75)]' : 'bg-primary'
                        )}
                      >
                        {e.game_type === 'shooting' ? 'SHOOT' : 'SCRIM'}
                      </span>
                    </div>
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
