import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchAvailability, isScheduleReady } from '@/lib/scheduleApi'

// 参加可能日時を保存したときに、同じ端末の他の画面(PRACTICEのカレンダーなど)へ取り直しを知らせるイベント
export const AVAILABILITY_SAVED = 'schedule:availability-saved'
export function notifyAvailabilitySaved(teamId) {
  window.dispatchEvent(new CustomEvent(AVAILABILITY_SAVED, { detail: { teamId } }))
}

// [from, to]の期間の、チーム全員(rosterの選手)の保存済みの参加可能日時(読み取りのみ)。
// 入力中の変更は useScheduleDraft が画面内に持ち、「スケジュールを提出する」で初めて保存する(入力のたびには通信しない)。
// 戻り値の byDate: Map(date -> Map(playerId -> mask))。refresh は取り直しが終わるまで待てる
export function useAvailability(backend, teamId, from, to, roster) {
  const rosterKey = roster.map((p) => p.id).join(',')
  const queryKey = `${teamId}|${from}|${to}|${rosterKey}`
  const [server, setServer] = useState({ key: null, map: new Map(), seq: 0 })
  const fetchSeq = useRef(0)
  const [loadError, setLoadError] = useState(null)
  const ready = isScheduleReady(backend)

  const refresh = useCallback(async () => {
    if (!ready || !teamId) return
    const seq = ++fetchSeq.current
    try {
      const rows = await fetchAvailability(backend, teamId, from, to, rosterKey ? rosterKey.split(',') : [])
      const map = new Map()
      for (const r of rows) map.set(`${r.player_id}|${r.date}`, r.hour_mask)
      // 後から始めた取得の結果を、先に始めた取得の結果で上書きしない
      setServer((prev) => (prev.key === queryKey && prev.seq > seq ? prev : { key: queryKey, map, seq }))
      setLoadError(null)
    } catch (err) {
      console.error('参加可能日時の取得に失敗しました', err)
      setLoadError(err)
      throw err
    }
  }, [ready, backend, teamId, from, to, rosterKey, queryKey])

  useEffect(() => {
    refresh().catch(() => {})
  }, [refresh])

  // 他の画面での保存・アプリに戻ってきたとき(他の端末での変更)に取り直す
  useEffect(() => {
    const onSaved = (e) => e.detail?.teamId === teamId && refresh().catch(() => {})
    const onVisible = () => document.visibilityState === 'visible' && refresh().catch(() => {})
    window.addEventListener(AVAILABILITY_SAVED, onSaved)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener(AVAILABILITY_SAVED, onSaved)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [teamId, refresh])

  // 別のチーム・期間の取得結果は使わない(チーム切り替え直後に前のチームの人数が残らないように)
  const loaded = server.key === queryKey
  const byDate = useMemo(() => {
    const map = new Map()
    if (!loaded) return map
    for (const [key, mask] of server.map) {
      const [playerId, date] = key.split('|')
      if (date < from || date > to) continue
      if (!map.has(date)) map.set(date, new Map())
      map.get(date).set(playerId, mask)
    }
    return map
  }, [server, loaded, from, to])

  return { byDate, loaded, loadError, refresh }
}
