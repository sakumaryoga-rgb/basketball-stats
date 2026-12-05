import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchAvailability, saveAvailability } from '@/lib/scheduleApi'

const SAVE_DELAY_MS = 700
const keyOf = (playerId, date) => `${playerId}|${date}`

// [from, to]の期間の、チーム全員(rosterの選手)の参加可能日時。
// 編集はまず画面に反映し(pending)、少し待ってから変更のあった日の分だけを1回のupsertでまとめて保存する。
// 保存前にRealtime等で取り直しても、まだ保存していない自分の変更は上書きしない。
// 戻り値の byDate: Map(date -> Map(playerId -> mask))
export function useAvailability(backend, teamId, from, to, roster) {
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster])
  const rosterKey = rosterIds.join(',')
  const [server, setServer] = useState(() => new Map())
  const [pending, setPending] = useState(() => new Map())
  const [loading, setLoading] = useState(true)
  const [saveState, setSaveState] = useState('saved') // 'saved' | 'dirty' | 'saving' | 'error'
  const pendingRef = useRef(pending)
  const timerRef = useRef(null)
  const savingRef = useRef(false)
  useEffect(() => {
    pendingRef.current = pending
  })

  const refresh = useCallback(async () => {
    if (!backend || !teamId) return
    try {
      const rows = await fetchAvailability(backend, teamId, from, to, rosterKey ? rosterKey.split(',') : [])
      const next = new Map()
      for (const r of rows) next.set(keyOf(r.player_id, r.date), r.hour_mask)
      setServer(next)
    } catch (err) {
      console.error('参加可能日時の取得に失敗しました', err)
    } finally {
      setLoading(false)
    }
  }, [backend, teamId, from, to, rosterKey])

  useEffect(() => {
    refresh()
  }, [refresh])

  const flush = useCallback(async () => {
    clearTimeout(timerRef.current)
    if (savingRef.current || pendingRef.current.size === 0) return
    savingRef.current = true
    setSaveState('saving')
    const batch = new Map(pendingRef.current)
    const changes = [...batch].map(([key, mask]) => {
      const [player_id, date] = key.split('|')
      return { player_id, date, hour_mask: mask }
    })
    try {
      await saveAvailability(backend, teamId, changes)
      setServer((prev) => {
        const next = new Map(prev)
        for (const [key, mask] of batch) next.set(key, mask)
        return next
      })
      // 保存中にさらに変更された日はpendingに残して次の保存へ回す
      setPending((prev) => {
        const next = new Map(prev)
        for (const [key, mask] of batch) if (next.get(key) === mask) next.delete(key)
        return next
      })
      savingRef.current = false
      setSaveState('saved')
    } catch (err) {
      console.error('参加可能日時の保存に失敗しました', err)
      savingRef.current = false
      setSaveState('error')
    }
  }, [backend, teamId])

  // 保存が終わった時点で未保存の変更が残っていれば続けて保存する
  useEffect(() => {
    if (saveState === 'saved' && pending.size > 0) {
      setSaveState('dirty')
      timerRef.current = setTimeout(flush, SAVE_DELAY_MS)
    }
  }, [saveState, pending, flush])

  // 画面を離れる・アプリを閉じる直前に未保存の変更を保存する
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [flush])

  // changes: { [date]: mask|null } をplayerIdの分として反映し、保存を予約する
  const setDays = useCallback(
    (playerId, changes) => {
      setPending((prev) => {
        const next = new Map(prev)
        for (const [date, mask] of Object.entries(changes)) next.set(keyOf(playerId, date), mask)
        return next
      })
      setSaveState((s) => (s === 'saving' ? s : 'dirty'))
      clearTimeout(timerRef.current)
      timerRef.current = setTimeout(flush, SAVE_DELAY_MS)
    },
    [flush]
  )

  const byDate = useMemo(() => {
    const map = new Map()
    const put = (key, mask) => {
      const [playerId, date] = key.split('|')
      if (!map.has(date)) map.set(date, new Map())
      if (mask == null) map.get(date).delete(playerId)
      else map.get(date).set(playerId, mask)
    }
    for (const [key, mask] of server) put(key, mask)
    for (const [key, mask] of pending) put(key, mask)
    return map
  }, [server, pending])

  return { byDate, loading, saveState, setDays, retry: flush, refresh }
}
