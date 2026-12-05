import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchAttendance, saveAttendance } from '@/lib/scheduleApi'

// 練習予定ごとの出欠。戻り値の byEvent: Map(gameId -> Map(playerId -> { response, schedule_key }))
export function useAttendance(backend, teamId, events, roster) {
  const [rows, setRows] = useState([])
  const eventsKey = events.map((e) => `${e.id}:${e.game_date}:${e.start_time}:${e.end_time}`).join(',')
  const rosterKey = roster.map((p) => p.id).join(',')

  const refresh = useCallback(async () => {
    if (!backend || !teamId) return
    try {
      setRows(await fetchAttendance(backend, teamId, events, rosterKey ? rosterKey.split(',') : []))
    } catch (err) {
      console.error('出欠の取得に失敗しました', err)
    }
    // eventsの中身はeventsKeyで比較する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, teamId, eventsKey, rosterKey])

  useEffect(() => {
    refresh()
  }, [refresh])

  const byEvent = useMemo(() => {
    const map = new Map()
    for (const r of rows) {
      if (!map.has(r.game_id)) map.set(r.game_id, new Map())
      map.get(r.game_id).set(r.player_id, r)
    }
    return map
  }, [rows])

  // 押した回答はすぐ画面に反映し、失敗したら取り直して元に戻す
  async function respond(event, playerId, response) {
    setRows((prev) => [
      ...prev.filter((r) => !(r.game_id === event.id && r.player_id === playerId)),
      ...(response ? [{ game_id: event.id, player_id: playerId, response, schedule_key: null }] : []),
    ])
    try {
      await saveAttendance(backend, teamId, event, playerId, response)
      await refresh()
      return true
    } catch (err) {
      console.error('出欠の保存に失敗しました', err)
      await refresh()
      return false
    }
  }

  return { byEvent, respond, refresh }
}
