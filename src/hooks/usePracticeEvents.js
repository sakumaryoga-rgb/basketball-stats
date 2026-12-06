import { useCallback, useEffect, useState } from 'react'
import { fetchPracticeEvents, isScheduleReady, updatePracticeEvent } from '@/lib/scheduleApi'

// [from, to]の期間の練習予定(スクリメージ・シューティング)。日付→開始時刻の順
export function usePracticeEvents(backend, teamId, from, to) {
  const [events, setEvents] = useState([])
  const [error, setError] = useState(null)

  const refresh = useCallback(async () => {
    if (!isScheduleReady(backend) || !teamId) return
    try {
      const list = await fetchPracticeEvents(backend, teamId, from, to)
      list.sort((a, b) => a.game_date.localeCompare(b.game_date) || (a.start_time ?? '99').localeCompare(b.start_time ?? '99'))
      setEvents(list)
      setError(null)
    } catch (err) {
      console.error('練習予定の取得に失敗しました', err)
      setError(err)
    }
  }, [backend, teamId, from, to])

  useEffect(() => {
    refresh()
  }, [refresh])

  // event: 予定({ id, kind })。練習は練習(親)、公式戦は games を変更する
  async function updateEvent(event, patch) {
    await updatePracticeEvent(backend, teamId, event, patch)
    await refresh()
  }

  return { events, error, refresh, updateEvent }
}
