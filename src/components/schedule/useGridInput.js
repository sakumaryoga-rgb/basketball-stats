import { useEffect, useRef, useState } from 'react'
import { BLOCKS, BLOCK_HOURS } from '@/lib/schedule'

const MOVE_TOLERANCE = 10 // これ以上指が動いたら「タップ」ではない(px)
const HOLD_MS = 160 // 指を置いたまま止めると、縦方向にもなぞって選択できる(ms)。止めずに縦に動かすとスクロール
const GHOST_CLICK_MS = 800 // タッチ・マウスで処理した直後に届く click を無視する時間

// 週間グリッドの入力(自分の予定): タップでブロックを切り替え、なぞって連続で選択・解除する。
// ・押したブロックは、ブラウザの click の対象(iOSの位置の補正・短い間隔のタップの誤配送がある)ではなく、
//   指の座標と、その時点の列の位置・大きさ(getBoundingClientRect)から計算する
// ・なぞる操作(タッチ):
//     - 横方向に動かし始めたら、すぐになぞる操作にする(ページ全体は横にスクロールしない。グリッドの枠が横にスクロールする狭い画面では、
//       ブロック以外(時刻の列・日付の見出し)を横にスワイプしてスクロールする)
//     - 指を置いたまま少し止めたら(HOLD_MS)、縦方向にもなぞれる。止めずに縦に動かしたら通常のスクロール(ページのスクロールを妨げない)
//     - 始めたブロックが選択済みなら「解除」、未選択なら「選択」をその操作の間ずっと使う(同じブロックを通り直しても反転しない)
//     - 速く動かしても途中のブロックを取りこぼさないよう、前回の位置から今の位置までを細かく区切って判定する
//     - なぞっている間だけ touchmove を preventDefault してスクロールを止める
// ・touchend を preventDefault し、その後の click(互換のマウスイベント)は無視する(二重の反転を防ぐ)
// ・マウスは Pointer Events で同じ判定(押して動かすとなぞる操作)。キーボードの操作は各ボタンの onClick(detail = 0)
// ・終日ボタンはタップだけ(なぞる操作には含めない)。練習予定・日付の見出しは通常のボタン
// 入力のたびに通信やローディングはしない(呼び出し側は画面内の状態だけを更新する)
export function useGridInput({ enabled, rowHeight, canEdit, isFull, onToggleBlock, onPaintBlock, onAllDay }) {
  const rootRef = useRef(null)
  const latest = useRef(null)
  const lastHandledAt = useRef(0)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    latest.current = { canEdit, isFull, onToggleBlock, onPaintBlock, onAllDay }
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
    const keyOf = (c) => `${c.date}|${c.block}`

    // 前回の位置から今の位置までを細かく区切って、通ったブロックを塗る(同じ操作で一度塗ったブロックは塗り直さない)
    const paintTo = (x, y) => {
      const p = press
      const steps = Math.max(1, Math.ceil(Math.hypot(x - p.lastX, y - p.lastY) / (rowHeight / 2)))
      for (let i = 1; i <= steps; i++) {
        const c = cellAt(p.lastX + ((x - p.lastX) * i) / steps, p.lastY + ((y - p.lastY) * i) / steps)
        if (!c || p.visited.has(keyOf(c)) || !latest.current.canEdit(c.date)) continue
        p.visited.add(keyOf(c))
        latest.current.onPaintBlock(c.date, c.block, p.mode === 'paint')
      }
      p.lastX = x
      p.lastY = y
    }
    const arm = () => {
      const p = press
      if (!p || p.armed || p.kind !== 'cell') return
      clearTimeout(p.timer)
      p.armed = true
      p.mode = latest.current.isFull(p.date, p.block) ? 'erase' : 'paint'
      p.visited.add(keyOf(p))
      latest.current.onPaintBlock(p.date, p.block, p.mode === 'paint')
      setDragging(true)
      navigator.vibrate?.(6)
    }
    const finish = () => {
      if (press) clearTimeout(press.timer)
      press = null
      setDragging(false)
    }
    const begin = (target, x, y, id, pointerType) => {
      if (!target || target.closest('[data-event-block], [data-day-header]')) return null
      const allDay = target.closest('[data-allday]')
      if (allDay) return allDay.disabled ? null : { kind: 'allday', date: allDay.dataset.allday, x, y, id, pointerType }
      const cell = cellAt(x, y)
      if (!cell || !latest.current.canEdit(cell.date)) return null
      return { kind: 'cell', ...cell, x, y, lastX: x, lastY: y, id, pointerType, armed: false, mode: null, visited: new Set(), timer: null }
    }
    const tapEnd = (p, x, y) => {
      lastHandledAt.current = Date.now()
      if (p.kind === 'allday') {
        // 指を離した位置が同じ終日ボタンの上のときだけ切り替える
        const el = document.elementFromPoint(x, y)?.closest('[data-allday]')
        if (el?.dataset.allday === p.date) latest.current.onAllDay(p.date)
      } else {
        latest.current.onToggleBlock(p.date, p.block)
      }
    }

    // --- タッチ ---
    const onTouchStart = (e) => {
      if (e.touches.length > 1) return finish()
      const t = e.changedTouches[0]
      finish()
      press = begin(e.target instanceof Element ? e.target : null, t.clientX, t.clientY, t.identifier, 'touch')
      if (press?.kind === 'cell') press.timer = setTimeout(arm, HOLD_MS)
    }
    const onTouchMove = (e) => {
      if (!press) return
      const t = [...e.changedTouches].find((c) => c.identifier === press.id)
      if (!t) return
      if (!press.armed) {
        const dx = t.clientX - press.x
        const dy = t.clientY - press.y
        if (Math.hypot(dx, dy) <= MOVE_TOLERANCE) return
        // 横に動かし始めた → なぞる操作 / 縦に動かし始めた(止めずに) → スクロール
        if (press.kind === 'cell' && Math.abs(dx) > Math.abs(dy)) arm()
        else return finish()
      }
      if (e.cancelable) e.preventDefault()
      paintTo(t.clientX, t.clientY)
    }
    const onTouchEnd = (e) => {
      const p = press
      if (!p) return
      const t = [...e.changedTouches].find((c) => c.identifier === p.id)
      if (!t) return
      if (e.cancelable) e.preventDefault()
      if (p.armed) {
        lastHandledAt.current = Date.now()
        finish()
        return
      }
      finish()
      if (Math.hypot(t.clientX - p.x, t.clientY - p.y) <= MOVE_TOLERANCE) tapEnd(p, t.clientX, t.clientY)
    }

    // --- マウス(Pointer Events)。タッチは上の Touch Events で扱う ---
    const onPointerDown = (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return
      finish()
      press = begin(e.target instanceof Element ? e.target : null, e.clientX, e.clientY, e.pointerId, 'mouse')
      if (press) e.preventDefault() // 文字の選択を始めない
    }
    const onPointerMove = (e) => {
      if (!press || press.pointerType !== 'mouse' || e.pointerId !== press.id) return
      if (!press.armed) {
        if (press.kind !== 'cell' || Math.hypot(e.clientX - press.x, e.clientY - press.y) <= 4) return
        arm()
      }
      paintTo(e.clientX, e.clientY)
    }
    const onPointerUp = (e) => {
      const p = press
      if (!p || p.pointerType !== 'mouse' || e.pointerId !== p.id) return
      finish()
      lastHandledAt.current = Date.now()
      if (!p.armed) tapEnd(p, e.clientX, e.clientY)
    }

    root.addEventListener('touchstart', onTouchStart, { passive: true })
    root.addEventListener('touchmove', onTouchMove, { passive: false })
    root.addEventListener('touchend', onTouchEnd, { passive: false })
    root.addEventListener('touchcancel', finish, { passive: true })
    root.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', finish)
    return () => {
      finish()
      root.removeEventListener('touchstart', onTouchStart)
      root.removeEventListener('touchmove', onTouchMove)
      root.removeEventListener('touchend', onTouchEnd)
      root.removeEventListener('touchcancel', finish)
      root.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', finish)
    }
  }, [enabled, rowHeight])

  // キーボードの操作(Enter・Space)による click だけを使う(タッチ・マウスは上で処理済み)
  const isKeyboardClick = (e) => e.detail === 0 && Date.now() - lastHandledAt.current > GHOST_CLICK_MS
  return { rootRef, isKeyboardClick, dragging }
}
