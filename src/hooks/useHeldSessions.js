import { useEffect, useState } from 'react'
import { supabase } from '@/supabaseClient'

// 練習(スクリメージ・シューティング)のうち「実施済み」のもののID。
// 実施済み = 状態が「未開始/下書き」(status='scheduled')以外、または記録が1件でもあるもの。
// スケジュール画面から予定として作っただけの練習(未開始・記録なし)は、練習回数やWEEK STREAKに数えない。
// シューティングは下書き(status='scheduled')のまま記録していることがあるため、記録の有無も見る。
// 記録の有無を調べるのは status='scheduled' のものだけ(件数が少なく、1〜2回の取得で済む)
export function useHeldSessions(sessions) {
  const [heldIds, setHeldIds] = useState(() => new Set())
  const draftKey = sessions
    .filter((s) => s.status === 'scheduled')
    .map((s) => `${s.id}:${s.game_type}`)
    .sort()
    .join(',')
  const doneKey = sessions
    .filter((s) => s.status !== 'scheduled')
    .map((s) => s.id)
    .join(',')

  useEffect(() => {
    let cancelled = false
    const done = new Set(doneKey ? doneKey.split(',') : [])
    const drafts = draftKey ? draftKey.split(',').map((x) => x.split(':')) : []
    const shootingIds = drafts.filter(([, t]) => t === 'shooting').map(([id]) => id)
    const scrimmageIds = drafts.filter(([, t]) => t !== 'shooting').map(([id]) => id)
    Promise.all([
      shootingIds.length ? supabase.from('shooting_entries').select('game_id').in('game_id', shootingIds) : { data: [] },
      scrimmageIds.length ? supabase.from('stat_events').select('game_id').in('game_id', scrimmageIds) : { data: [] },
    ]).then(([a, b]) => {
      if (cancelled) return
      const held = new Set(done)
      // 取得に失敗した場合は、従来どおり実施済みとして数える(記録のある練習を数え漏らさないため)
      if (a.error) shootingIds.forEach((id) => held.add(id))
      else for (const r of a.data ?? []) held.add(r.game_id)
      if (b.error) scrimmageIds.forEach((id) => held.add(id))
      else for (const r of b.data ?? []) held.add(r.game_id)
      setHeldIds(held)
    })
    return () => {
      cancelled = true
    }
  }, [draftKey, doneKey])

  return heldIds
}
