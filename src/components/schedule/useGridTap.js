import { useEffect, useRef } from 'react'
import { BLOCKS, BLOCK_HOURS } from '@/lib/schedule'

const MOVE_TOLERANCE = 10 // これ以上指が動いたらスクロールとして扱い、タップにしない(px)
const GHOST_CLICK_MS = 800 // タッチで処理した直後に届く click(互換のマウスイベント)を無視する時間

// 週間グリッドの入力ブロック・終日ボタンのタップ判定(自分の予定の入力)。
// ブラウザが決める click の対象(iOS は指の位置から近いボタンへ補正し、短い間隔の近いタップを1回目の要素へ送ることがある)を使わず、
// 指を置いた座標と、その時点の列の位置・大きさから、押したブロックを計算する。
//   ・touchstart の座標で対象を決め、touchend で確定する(途中で指が動いたらスクロールとして扱い、何もしない)
//   ・touchend を preventDefault し、その後に届く click は無視する(同じ操作の二重処理・別のボタンへの誤配送を防ぐ)
//   ・ブロックの位置は毎回 getBoundingClientRect で求める(再描画・スクロール・固定見出しで位置が変わっても誤認識しない)
// マウス・キーボードでは、各ボタンの onClick(shouldIgnoreClick で、タッチの直後の click を除く)を使う
export function useGridTap({ enabled, rowHeight, canEdit, onToggleBlock, onAllDay }) {
  const rootRef = useRef(null)
  const latest = useRef(null)
  const lastTouchAt = useRef(0)
  useEffect(() => {
    latest.current = { canEdit, onToggleBlock, onAllDay }
  })

  useEffect(() => {
    const root = rootRef.current
    if (!root || !enabled) return
    let press = null

    const cellAt = (x, y) => {
      for (const col of root.querySelectorAll('[data-cells]')) {
        const r = col.getBoundingClientRect()
        if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) {
          const block = Math.min(BLOCKS.length - 1, Math.max(0, Math.floor((y - r.top) / (rowHeight * BLOCK_HOURS))))
          return { date: col.dataset.cells, block }
        }
      }
      return null
    }

    const onStart = (e) => {
      if (e.touches.length > 1) {
        press = null
        return
      }
      const t = e.changedTouches[0]
      const target = e.target instanceof Element ? e.target : null
      // 練習予定・日付の見出しは通常のボタンとして扱う
      if (!target || target.closest('[data-event-block], [data-day-header]')) {
        press = null
        return
      }
      const allDay = target.closest('[data-allday]')
      if (allDay) {
        press = allDay.disabled ? null : { kind: 'allday', date: allDay.dataset.allday, x: t.clientX, y: t.clientY, id: t.identifier }
        return
      }
      const cell = cellAt(t.clientX, t.clientY)
      press = cell && latest.current.canEdit(cell.date) ? { kind: 'cell', ...cell, x: t.clientX, y: t.clientY, id: t.identifier } : null
    }
    const onMove = (e) => {
      if (!press) return
      const t = [...e.changedTouches].find((c) => c.identifier === press.id)
      if (t && Math.hypot(t.clientX - press.x, t.clientY - press.y) > MOVE_TOLERANCE) press = null
    }
    const onEnd = (e) => {
      const p = press
      press = null
      if (!p) return
      const t = [...e.changedTouches].find((c) => c.identifier === p.id)
      if (!t || Math.hypot(t.clientX - p.x, t.clientY - p.y) > MOVE_TOLERANCE) return
      if (e.cancelable) e.preventDefault()
      lastTouchAt.current = Date.now()
      if (p.kind === 'allday') {
        // 指を離した位置が同じ終日ボタンの上のときだけ切り替える
        const el = document.elementFromPoint(t.clientX, t.clientY)?.closest('[data-allday]')
        if (el?.dataset.allday === p.date) latest.current.onAllDay(p.date)
      } else {
        latest.current.onToggleBlock(p.date, p.block)
      }
    }
    const onCancel = () => {
      press = null
    }
    root.addEventListener('touchstart', onStart, { passive: true })
    root.addEventListener('touchmove', onMove, { passive: true })
    root.addEventListener('touchend', onEnd, { passive: false })
    root.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      root.removeEventListener('touchstart', onStart)
      root.removeEventListener('touchmove', onMove)
      root.removeEventListener('touchend', onEnd)
      root.removeEventListener('touchcancel', onCancel)
    }
  }, [enabled, rowHeight])

  const shouldIgnoreClick = () => Date.now() - lastTouchAt.current < GHOST_CLICK_MS
  return { rootRef, shouldIgnoreClick }
}
