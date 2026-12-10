import { useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays } from '@/lib/schedule'
import { parseLocalDate } from '@/lib/dates'
import { monthCells, shiftMonth } from '@/lib/shareCalendar'
import { cn } from '@/lib/utils'

const DAY_HEADS = ['日', '月', '火', '水', '木', '金', '土']
const MOVE_TOLERANCE = 10 // これ以上指が動いたら「タップ」ではない(px)
const HOLD_MS = 160 // 指を置いたまま止めると、縦方向にもなぞって範囲を選べる(止めずに縦に動かすとページのスクロール)
const GHOST_CLICK_MS = 800 // タッチで処理した直後に届く click を無視する時間

function rangeDates(a, b) {
  const [from, to] = a <= b ? [a, b] : [b, a]
  const out = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

function dateLabel(date) {
  const d = parseLocalDate(date)
  return `${d.getMonth() + 1}月${d.getDate()}日(${DAY_HEADS[d.getDay()]})`
}

// 共有する日付の選択(月のカレンダー)。
// ・タップで1日ずつ選択・解除(選択済みの日をもう一度タップすると解除)。月を切り替えても選択は残る(月をまたいで選べる)
// ・なぞって連続した範囲を選ぶ(始めた日が未選択なら「選択」、選択済みなら「解除」を、始めた日から指の位置の日まで適用する)
//     - 横方向に動かし始めたら、すぐになぞる操作にする
//     - 指を置いたまま少し止めたら(HOLD_MS)、縦方向にもなぞれる。止めずに縦に動かしたら通常のスクロール(ページのスクロールを妨げない)
//     - なぞっている間だけ touchmove を preventDefault してスクロールを止める(ページ全体は横に動かない。カレンダーの中だけ touch-action: pan-y)
// ・マウスは押したまま別の日へ動かすとなぞる操作。キーボードは各日のボタン(Enter・Space)
// ・予定のある日は点で示す(eventDates)。選べない日(isSelectable = false)は薄く表示する
export function ShareCalendar({ month, onMonthChange, minMonth, maxMonth, selected, onChange, eventDates, isSelectable, testId = 'share-calendar' }) {
  const gridRef = useRef(null)
  const latest = useRef(null)
  const lastTouchAt = useRef(-Infinity)
  const suppressClick = useRef(false)
  useEffect(() => {
    latest.current = { selected, onChange, isSelectable }
  })

  useEffect(() => {
    const root = gridRef.current
    if (!root) return
    let press = null

    const dateAt = (x, y) => {
      const el = document.elementFromPoint(x, y)?.closest?.('[data-date]')
      return el && root.contains(el) ? el.dataset.date : null
    }
    const apply = (to) => {
      if (!press || !to || to === press.last) return
      press.last = to
      const next = new Set(press.base)
      for (const d of rangeDates(press.date, to)) {
        if (!latest.current.isSelectable(d)) continue
        if (press.mode === 'add') next.add(d)
        else next.delete(d)
      }
      latest.current.onChange(next)
    }
    const startDrag = () => {
      if (!press || press.dragging) return
      press.dragging = true
      clearTimeout(press.timer)
      apply(press.date)
    }

    const onTouchStart = (e) => {
      if (e.touches.length !== 1) {
        press = null
        return
      }
      const t = e.touches[0]
      const date = dateAt(t.clientX, t.clientY)
      if (!date || !latest.current.isSelectable(date)) {
        press = null
        return
      }
      const base = new Set(latest.current.selected)
      press = { date, x: t.clientX, y: t.clientY, base, mode: base.has(date) ? 'remove' : 'add', dragging: false, cancelled: false, last: null }
      press.timer = setTimeout(startDrag, HOLD_MS)
    }
    const onTouchMove = (e) => {
      if (!press || press.cancelled) return
      const t = e.touches[0]
      const dx = t.clientX - press.x
      const dy = t.clientY - press.y
      if (!press.dragging) {
        if (Math.abs(dx) > MOVE_TOLERANCE && Math.abs(dx) >= Math.abs(dy)) startDrag()
        else if (Math.abs(dy) > MOVE_TOLERANCE) {
          // 止めずに縦に動かした = ページのスクロール
          press.cancelled = true
          clearTimeout(press.timer)
          return
        } else return
      }
      if (e.cancelable) e.preventDefault()
      apply(dateAt(t.clientX, t.clientY))
    }
    const onTouchEnd = (e) => {
      if (!press) return
      clearTimeout(press.timer)
      const p = press
      press = null
      lastTouchAt.current = e.timeStamp
      if (p.cancelled) return
      if (e.cancelable) e.preventDefault() // 互換のマウスイベント(click)を出さない
      if (p.dragging) return
      // タップ: 1日だけ切り替える
      const next = new Set(latest.current.selected)
      if (next.has(p.date)) next.delete(p.date)
      else next.add(p.date)
      latest.current.onChange(next)
    }
    const onTouchCancel = () => {
      if (press) clearTimeout(press.timer)
      press = null
    }

    // マウス(押したまま別の日へ動かすと、なぞる操作)
    const onPointerDown = (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return
      const date = dateAt(e.clientX, e.clientY)
      if (!date || !latest.current.isSelectable(date)) return
      const base = new Set(latest.current.selected)
      press = { date, base, mode: base.has(date) ? 'remove' : 'add', dragging: false, mouse: true, last: null }
    }
    const onPointerMove = (e) => {
      if (!press?.mouse) return
      const date = dateAt(e.clientX, e.clientY)
      if (!press.dragging && date && date !== press.date) {
        press.dragging = true
        apply(press.date)
      }
      if (press.dragging) apply(date)
    }
    const onPointerUp = () => {
      if (!press?.mouse) return
      if (press.dragging) suppressClick.current = true
      press = null
    }

    root.addEventListener('touchstart', onTouchStart, { passive: true })
    root.addEventListener('touchmove', onTouchMove, { passive: false })
    root.addEventListener('touchend', onTouchEnd, { passive: false })
    root.addEventListener('touchcancel', onTouchCancel)
    root.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      if (press?.timer) clearTimeout(press.timer)
      root.removeEventListener('touchstart', onTouchStart)
      root.removeEventListener('touchmove', onTouchMove)
      root.removeEventListener('touchend', onTouchEnd)
      root.removeEventListener('touchcancel', onTouchCancel)
      root.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  // キーボード・マウスのクリック(タッチの直後の互換の click は無視する)
  function handleClick(e, date) {
    if (e.detail !== 0 && e.timeStamp - lastTouchAt.current < GHOST_CLICK_MS) return
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if (!isSelectable(date)) return
    const next = new Set(selected)
    if (next.has(date)) next.delete(date)
    else next.add(date)
    onChange(next)
  }

  const d = parseLocalDate(month)
  const cells = monthCells(month)

  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label="前の月"
          onClick={() => onMonthChange(shiftMonth(month, -1))}
          disabled={month <= minMonth}
          className="press flex size-10 items-center justify-center rounded-full border disabled:opacity-30"
          data-testid={`${testId}-prev`}
        >
          <ChevronLeft className="size-4" />
        </button>
        <p className="font-heading text-lg tracking-wide tabular-nums" data-testid={`${testId}-month`}>
          {d.getFullYear()}年{d.getMonth() + 1}月
        </p>
        <button
          type="button"
          aria-label="次の月"
          onClick={() => onMonthChange(shiftMonth(month, 1))}
          disabled={month >= maxMonth}
          className="press flex size-10 items-center justify-center rounded-full border disabled:opacity-30"
          data-testid={`${testId}-next`}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[10px] font-bold text-muted-foreground">
        {DAY_HEADS.map((h, i) => (
          <span key={h} className={cn(i === 0 && 'text-destructive', i === 6 && 'text-sky-600 dark:text-sky-400')}>
            {h}
          </span>
        ))}
      </div>
      {/* カレンダーの中だけ縦のスクロール以外のタッチ操作を止める(なぞる操作のため。ピンチ・ページ全体には影響しない) */}
      <div ref={gridRef} className="grid touch-pan-y select-none grid-cols-7 gap-1" role="group" aria-label="共有する日付">
        {cells.map((date, i) =>
          date ? (
            <button
              key={date}
              type="button"
              data-date={date}
              aria-pressed={selected.has(date)}
              aria-label={`${dateLabel(date)}${eventDates.has(date) ? ' 予定あり' : ''}`}
              disabled={!isSelectable(date)}
              onClick={(e) => handleClick(e, date)}
              className={cn(
                'relative flex h-11 flex-col items-center justify-center rounded-xl text-sm font-bold tabular-nums transition-colors',
                selected.has(date) ? 'bg-secondary text-secondary-foreground shadow-sm' : 'bg-muted/40 hover:bg-muted',
                !isSelectable(date) && 'opacity-30'
              )}
            >
              {parseLocalDate(date).getDate()}
              <span
                aria-hidden
                className={cn(
                  'absolute bottom-1 size-1.5 rounded-full',
                  eventDates.has(date) ? (selected.has(date) ? 'bg-primary-foreground ring-1 ring-primary' : 'bg-primary') : 'bg-transparent'
                )}
                data-event-dot={eventDates.has(date) ? '' : undefined}
              />
            </button>
          ) : (
            <span key={`blank-${i}`} aria-hidden />
          )
        )}
      </div>
      <p className="flex items-center gap-3 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-primary" aria-hidden />
          予定あり(出欠を確認)
        </span>
        <span>予定なし(参加可能時間を確認)</span>
      </p>
    </div>
  )
}
