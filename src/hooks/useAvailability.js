import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { fetchAvailability, isScheduleReady } from '@/lib/scheduleApi'
import { flushOutbox, outboxSnapshot, pendingForTeam, queueAvailability, setOutboxBackend, subscribeOutbox } from '@/lib/availabilityOutbox'

let snapshotCache = outboxSnapshot()
function getSnapshot() {
  const next = outboxSnapshot()
  if (
    next.state !== snapshotCache.state ||
    next.size !== snapshotCache.size ||
    next.saveVersion !== snapshotCache.saveVersion ||
    next.revision !== snapshotCache.revision ||
    next.errorMessage !== snapshotCache.errorMessage
  ) {
    snapshotCache = next
  }
  return snapshotCache
}

// [from, to]の期間の、チーム全員(rosterの選手)の参加可能日時。
// 表示 = DBから取得した値 + まだ保存できていない自分の変更(availabilityOutbox)。
// 取得中に自分の保存が終わった場合は取り直し、Realtimeの通知と保存が重なっても古い値に戻らないようにする。
// 戻り値の byDate: Map(date -> Map(playerId -> mask))
// saveState: 'saved' | 'saving' | 'error'(保存できていない変更がある間は「保存済み」にしない)
export function useAvailability(backend, teamId, from, to, roster) {
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster])
  const rosterKey = rosterIds.join(',')
  const queryKey = `${teamId}|${from}|${to}|${rosterKey}`
  const [server, setServer] = useState({ key: null, map: new Map() })
  const [loadError, setLoadError] = useState(null)
  const outbox = useSyncExternalStore(subscribeOutbox, getSnapshot)
  const ready = isScheduleReady(backend)

  useEffect(() => {
    if (ready) setOutboxBackend(backend)
  }, [ready, backend])

  const refresh = useCallback(async () => {
    if (!ready || !teamId) return
    try {
      let rows
      // 取得中に保存が完了した場合は、保存後の値で取り直す(最大2回)
      for (let i = 0; i < 2; i++) {
        const version = outboxSnapshot().saveVersion
        rows = await fetchAvailability(backend, teamId, from, to, rosterKey ? rosterKey.split(',') : [])
        if (outboxSnapshot().saveVersion === version) break
      }
      const map = new Map()
      for (const r of rows) map.set(`${r.player_id}|${r.date}`, r.hour_mask)
      setServer({ key: queryKey, map })
      setLoadError(null)
    } catch (err) {
      console.error('参加可能日時の取得に失敗しました', err)
      setLoadError(err)
    }
  }, [ready, backend, teamId, from, to, rosterKey, queryKey])

  useEffect(() => {
    refresh()
  }, [refresh])

  // 保存が終わったら、他の画面(カレンダー等)も最新の値で取り直す
  useEffect(() => {
    if (outbox.saveVersion > 0) refresh()
  }, [outbox.saveVersion, refresh])

  // アプリに戻ってきたときに取り直す(他の端末での変更を反映する)
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const setDays = useCallback(
    (playerId, changes) => {
      if (!ready || !teamId || !playerId) return false
      return queueAvailability(teamId, playerId, changes)
    },
    [ready, teamId]
  )

  // 別のチーム・期間の取得結果は使わない(チーム切り替え直後に前のチームの人数が残らないように)
  const loaded = server.key === queryKey
  const byDate = useMemo(() => {
    const map = new Map()
    const put = (key, mask) => {
      const [playerId, date] = key.split('|')
      if (date < from || date > to) return
      if (!map.has(date)) map.set(date, new Map())
      if (mask == null) map.get(date).delete(playerId)
      else map.get(date).set(playerId, mask)
    }
    if (loaded) for (const [key, mask] of server.map) put(key, mask)
    for (const [key, mask] of pendingForTeam(teamId)) put(key, mask)
    return map
    // outboxの中身が変わったら作り直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, loaded, teamId, from, to, outbox])

  const saveState = outbox.state === 'error' ? 'error' : outbox.size > 0 ? 'saving' : 'saved'
  return {
    byDate,
    loaded,
    loadError,
    saveState,
    saveError: outbox.errorMessage,
    setDays,
    retry: flushOutbox,
    refresh,
  }
}
