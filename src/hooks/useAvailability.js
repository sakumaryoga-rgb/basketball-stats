import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { fetchAvailability, isScheduleReady } from '@/lib/scheduleApi'
import { confirmedForTeam, flushOutbox, outboxSnapshot, pendingForTeam, queueAvailability, setOutboxBackend, subscribeOutbox } from '@/lib/availabilityOutbox'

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
// 表示 = DBから取得した値 + 保存済みだがその取得結果にまだ含まれていない自分の変更 + まだ保存していない自分の変更。
// 取得結果には「取得を始めた時点で完了していた保存の回数(saveVersion)」を記録し、それより後に完了した保存は
// 取得結果より優先して表示する。保存中・保存直後に定期的な取り直しや画面復帰の取り直しが古い値を返しても、
// 入力した値が一瞬消えたり、古い値に戻ったりしない。
// 戻り値の byDate: Map(date -> Map(playerId -> mask))
// saveState: 'saved' | 'saving' | 'error'(保存できていない変更がある間は「保存済み」にしない)
export function useAvailability(backend, teamId, from, to, roster) {
  const rosterIds = useMemo(() => roster.map((p) => p.id), [roster])
  const rosterKey = rosterIds.join(',')
  const queryKey = `${teamId}|${from}|${to}|${rosterKey}`
  const [server, setServer] = useState({ key: null, map: new Map(), version: 0, seq: 0 })
  const fetchSeq = useRef(0)
  const [loadError, setLoadError] = useState(null)
  const outbox = useSyncExternalStore(subscribeOutbox, getSnapshot)
  const ready = isScheduleReady(backend)

  useEffect(() => {
    if (ready) setOutboxBackend(backend)
  }, [ready, backend])

  const refresh = useCallback(async () => {
    if (!ready || !teamId) return
    try {
      // 取得を始めた時点で完了していた保存の回数。これより後に完了した保存は、表示でこの取得結果より優先する
      const version = outboxSnapshot().saveVersion
      const seq = ++fetchSeq.current
      const rows = await fetchAvailability(backend, teamId, from, to, rosterKey ? rosterKey.split(',') : [])
      const map = new Map()
      for (const r of rows) map.set(`${r.player_id}|${r.date}`, r.hour_mask)
      // 後から始めた取得の結果を、先に始めた取得の結果で上書きしない
      setServer((prev) => (prev.key === queryKey && prev.seq > seq ? prev : { key: queryKey, map, version, seq }))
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
    for (const [key, mask] of confirmedForTeam(teamId, loaded ? server.version : -1)) put(key, mask)
    for (const [key, mask] of pendingForTeam(teamId)) put(key, mask)
    return map
    // outboxの中身が変わったら作り直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, loaded, teamId, from, to, outbox])

  // 未送信・保存中の変更をすべて送り終えるまで待つ(スケジュール共有の「提出」で使う)。
  // すべて保存できたら true、保存できなかった変更がある(送信待ちに残っている・取り消された)場合は false
  const flush = useCallback(async () => {
    if (!ready || !teamId) return true
    // 送り直しても通らない失敗で変更が取り消された直後(エラー表示中で送信待ちがない)は、提出できたことにしない
    if (outboxSnapshot().state === 'error' && pendingForTeam(teamId).size === 0) return false
    await flushOutbox()
    // 送信中に新しく加わった変更があれば、もう一度送る
    if (pendingForTeam(teamId).size > 0) await flushOutbox()
    return pendingForTeam(teamId).size === 0 && outboxSnapshot().state !== 'error'
  }, [ready, teamId])

  const saveState = outbox.state === 'error' ? 'error' : outbox.size > 0 ? 'saving' : 'saved'
  return {
    byDate,
    loaded,
    loadError,
    saveState,
    saveError: outbox.errorMessage,
    setDays,
    flush,
    retry: flushOutbox,
    refresh,
  }
}
