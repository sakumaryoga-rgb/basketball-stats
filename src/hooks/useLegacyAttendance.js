import { useEffect, useState } from 'react'
import { fetchLegacyAttendance } from '@/lib/scheduleApi'

// 練習単位にまとめる前に、スクリメージ・シューティングごとに分かれていた出欠(migration 040 で練習単位にしなかった回答)。
// 練習単位の回答がまだない選手の分だけを表示に使う(再回答は任意)。byEvent: useAttendance の結果(回答済みの選手を除くため)
// 戻り値: Map(練習ID -> Map(選手ID -> [{ game_id, game_type, opponent_name, response }]))
export function useLegacyAttendance(backend, teamId, events, byEvent) {
  const [legacy, setLegacy] = useState(() => new Map())
  const ids = events.map((e) => e.id).join(',')
  const answeredKey = [...byEvent].map(([id, m]) => `${id}:${[...m.keys()].sort().join('.')}`).join(',')

  useEffect(() => {
    if (backend !== 'supabase' || !teamId || !ids) return
    let cancelled = false
    fetchLegacyAttendance(backend, teamId, ids.split(','), byEvent).then(
      (map) => !cancelled && setLegacy(map),
      (err) => console.error('以前の出欠の取得に失敗しました', err)
    )
    return () => {
      cancelled = true
    }
    // byEventの中身はansweredKeyで比較する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, teamId, ids, answeredKey])

  return backend === 'supabase' ? legacy : new Map()
}
