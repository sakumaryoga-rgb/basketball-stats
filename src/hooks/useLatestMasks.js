import { useRef } from 'react'

// 1日分の参加可能時間(hour_mask)を、直前の操作の結果から計算するための最新値。
// タップのたびに「その日の全時間帯」を書き込むため、描画に反映される前に同じ日の次のタップを処理すると、
// 古い値(描画時点の値)から計算して直前の選択を消してしまう。書き込んだ値をここに控え、次の計算に使う。
// 描画の元の値(memberMasks)が新しくなったら、控えはそれに置き換わる
export function useLatestMasks(memberMasks) {
  const ref = useRef({ source: memberMasks, overrides: new Map() })
  if (ref.current.source !== memberMasks) ref.current = { source: memberMasks, overrides: new Map() }
  return {
    get(date) {
      const cur = ref.current
      return cur.overrides.has(date) ? cur.overrides.get(date) : (cur.source.get(date) ?? null)
    },
    set(date, mask) {
      ref.current.overrides.set(date, mask)
    },
  }
}
