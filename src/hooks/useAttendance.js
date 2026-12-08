import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { attendanceNotesAvailable, fetchAttendance, isScheduleReady } from '@/lib/scheduleApi'

// 出欠を保存したときに、同じ端末の他の画面(PRACTICEのカレンダー・試合の詳細など)へ取り直しを知らせるイベント
const ATTENDANCE_SAVED = 'schedule:attendance-saved'
export function notifyAttendanceSaved(teamId) {
  window.dispatchEvent(new CustomEvent(ATTENDANCE_SAVED, { detail: { teamId } }))
}
// 回答の保存時に、予定の日時・場所が変わっていたことが分かった(予定を取り直す)
export const SCHEDULE_EVENTS_STALE = 'schedule:events-stale'

// 予定(練習・公式戦)ごとの保存済みの出欠(読み取りのみ)。SCHEDULE・共有リンク・PRACTICEのカレンダー・試合の詳細で共通に使う。
// 入力中の回答は useScheduleDraft が画面内に持ち、「スケジュールを提出する」で初めて保存する。
// 戻り値の byEvent: Map(eventId -> Map(playerId -> { response, schedule_key }))。loaded: 最初の取得が終わったか。refresh は取り直しが終わるまで待てる
export function useAttendance(backend, teamId, events, roster) {
  const [server, setServer] = useState({ rows: [], seq: 0 })
  const [error, setError] = useState(null)
  const fetchSeq = useRef(0)
  const eventsKey = events.map((e) => `${e.id}:${e.game_date}:${e.start_time}:${e.end_time}`).join(',')
  const rosterKey = roster.map((p) => p.id).join(',')

  const refresh = useCallback(async () => {
    if (!isScheduleReady(backend) || !teamId) return
    const seq = ++fetchSeq.current
    try {
      const rows = await fetchAttendance(backend, teamId, events, rosterKey ? rosterKey.split(',') : [])
      // 後から始めた取得の結果を、先に始めた取得の結果で上書きしない
      setServer((prev) => (prev.seq > seq ? prev : { rows, seq }))
      setError(null)
    } catch (err) {
      console.error('出欠の取得に失敗しました', err)
      setError(err)
      throw err
    }
    // eventsの中身はeventsKeyで比較する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, teamId, eventsKey, rosterKey])

  useEffect(() => {
    refresh().catch(() => {})
  }, [refresh])

  useEffect(() => {
    const onSaved = (e) => e.detail?.teamId === teamId && refresh().catch(() => {})
    const onVisible = () => document.visibilityState === 'visible' && refresh().catch(() => {})
    window.addEventListener(ATTENDANCE_SAVED, onSaved)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener(ATTENDANCE_SAVED, onSaved)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [teamId, refresh])

  const byEvent = useMemo(() => {
    const map = new Map()
    for (const r of server.rows) {
      if (!map.has(r.game_id)) map.set(r.game_id, new Map())
      map.get(r.game_id).set(r.player_id, r)
    }
    return map
  }, [server])

  return { byEvent, error, refresh, loaded: server.seq > 0 }
}

// 出欠のメモ(migration 043)を使えるか。本番DB(supabase)は列があるかを確かめ、デモでは使える。それ以外(未判定・共有リンク)は false。
// 043 の適用前のDBでは false(メモの欄を出さず、メモの列も読まない)
export function useNotesAvailable(backend) {
  const [state, setState] = useState({ backend: null, value: false })
  useEffect(() => {
    let cancelled = false
    attendanceNotesAvailable(backend).then((value) => !cancelled && setState({ backend, value }))
    return () => {
      cancelled = true
    }
  }, [backend])
  return state.backend === backend && state.value
}
