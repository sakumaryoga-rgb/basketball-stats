import { useEffect, useState } from 'react'
import { supabase } from '@/supabaseClient'

// スケジュール共有リンクの機能(migration 039)が使えるか。本番DBに039を適用する前は共有アイコンを出さない。
// チームごとに1回だけ確かめる(アプリを開いている間は結果を使い回す)
const cache = new Map()

export function useShareAvailable(backend, teamId, enabled) {
  const key = enabled && backend === 'supabase' && teamId ? teamId : null
  const [result, setResult] = useState({ key: null, ok: false })
  useEffect(() => {
    if (!key) return
    let cancelled = false
    if (!cache.has(key)) {
      cache.set(
        key,
        supabase.rpc('list_schedule_shares', { p_team_id: key }).then(
          ({ error }) => {
            // 関数が無い(039未適用)・通信エラーのときは使えないものとして扱う(通信エラーは次の表示で確かめ直す)
            if (error && error.code !== 'PGRST202') cache.delete(key)
            return !error
          },
          () => {
            cache.delete(key)
            return false
          }
        )
      )
    }
    cache.get(key).then((ok) => !cancelled && setResult({ key, ok }))
    return () => {
      cancelled = true
    }
  }, [key])
  return !!key && result.key === key && result.ok
}
