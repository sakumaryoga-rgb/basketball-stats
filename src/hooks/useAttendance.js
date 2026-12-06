import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchAttendance, isScheduleReady, saveAttendance } from '@/lib/scheduleApi'
import { scheduleKey } from '@/lib/schedule'

// 出欠を保存したときに、同じ端末の他の画面(PRACTICEのカレンダーなど)へ取り直しを知らせるイベント
const ATTENDANCE_SAVED = 'schedule:attendance-saved'
// 回答の保存時に、予定の日時・場所が変わっていたことが分かった(予定を取り直す)
export const SCHEDULE_EVENTS_STALE = 'schedule:events-stale'

const keyOf = (gameId, playerId) => `${gameId}|${playerId}`

// 練習予定ごとの出欠(practice_attendance が唯一のデータ元)。SCHEDULEの予定一覧・出欠入力画面とPRACTICEのカレンダーで共通に使う。
// 戻り値の byEvent: Map(gameId -> Map(playerId -> { response, schedule_key }))
// 他の画面で保存されたとき・アプリに戻ったとき(他の端末の変更)に取り直す。
//
// 回答の保存:
//   ・押した回答はすぐに表示する(未保存の回答 pending)。保存の完了を待たずに続けて押せる
//   ・同じ予定×メンバーの保存は1件ずつ順番に送り、送信中に押し直された場合は、終わってから最後の回答を送る
//     (保存の応答の順番が入れ替わって、前の回答がDBに残ることがない)
//   ・保存が完了した回答(confirmed)は、その後に始めた取り直しの結果が届くまで表示に重ねる
//     (保存直後や保存中の定期的な取り直しが古い値を返しても、一瞬元に戻るちらつきが起きない)
//   ・保存に失敗したときだけ、その回答を取り消してDBの値に戻し、エラーを表示する
export function useAttendance(backend, teamId, events, roster) {
  const [server, setServer] = useState({ rows: [], version: 0, seq: 0 })
  const [error, setError] = useState(null)
  const [saveError, setSaveError] = useState('')
  // pending: key -> { response, event }(まだ保存していない回答)/ confirmed: key -> { row, version }(保存済み)
  const [overlay, setOverlay] = useState({ pending: new Map(), confirmed: new Map() })
  const pendingRef = useRef(new Map()) // 送信の順番待ちを同期的に読むための pending の写し
  const sending = useRef(new Set()) // 送信中の key
  const active = useRef(new Set()) // 実行中の保存(drain)。提出のときに完了を待つ
  const failed = useRef(new Set()) // 最後の保存に失敗した key
  const saveVersion = useRef(0) // 完了した保存の回数
  const fetchSeq = useRef(0)
  const eventsKey = events.map((e) => `${e.id}:${e.game_date}:${e.start_time}:${e.end_time}`).join(',')
  const rosterKey = roster.map((p) => p.id).join(',')

  const refresh = useCallback(async () => {
    if (!isScheduleReady(backend) || !teamId) return
    const version = saveVersion.current
    const seq = ++fetchSeq.current
    try {
      const rows = await fetchAttendance(backend, teamId, events, rosterKey ? rosterKey.split(',') : [])
      // 後から始めた取得の結果を、先に始めた取得の結果で上書きしない
      setServer((prev) => (prev.seq > seq ? prev : { rows, version, seq }))
      // この取得に反映済みの保存は、重ねる必要がなくなる
      setOverlay((prev) => {
        if (![...prev.confirmed.values()].some((c) => c.version <= version)) return prev
        return { ...prev, confirmed: new Map([...prev.confirmed].filter(([, c]) => c.version > version)) }
      })
      setError(null)
    } catch (err) {
      console.error('出欠の取得に失敗しました', err)
      setError(err)
    }
    // eventsの中身はeventsKeyで比較する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, teamId, eventsKey, rosterKey])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    const onSaved = (e) => e.detail?.teamId === teamId && refresh()
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    window.addEventListener(ATTENDANCE_SAVED, onSaved)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener(ATTENDANCE_SAVED, onSaved)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [teamId, refresh])

  // 表示 = 取得結果 + その取得より後に保存が完了した回答 + まだ保存していない回答
  const byEvent = useMemo(() => {
    const all = new Map(server.rows.map((r) => [keyOf(r.game_id, r.player_id), r]))
    for (const [key, c] of overlay.confirmed) {
      if (c.version <= server.version) continue
      if (c.row) all.set(key, c.row)
      else all.delete(key)
    }
    for (const [key, p] of overlay.pending) {
      const [gameId, playerId] = key.split('|')
      if (p.response) all.set(key, { game_id: gameId, player_id: playerId, response: p.response, schedule_key: scheduleKey(p.event) })
      else all.delete(key)
    }
    const map = new Map()
    for (const r of all.values()) {
      if (!map.has(r.game_id)) map.set(r.game_id, new Map())
      map.get(r.game_id).set(r.player_id, r)
    }
    return map
  }, [server, overlay])

  function setPending(key, value) {
    const next = new Map(pendingRef.current)
    if (value) next.set(key, value)
    else next.delete(key)
    pendingRef.current = next
    setOverlay((prev) => ({ ...prev, pending: next }))
  }

  // 同じ予定×メンバーの保存を1件ずつ送る。送信中に押し直された場合は、終わってから最後の回答を送る
  async function drain(key) {
    if (sending.current.has(key)) return
    sending.current.add(key)
    let anySaved = false
    try {
      for (;;) {
        const p = pendingRef.current.get(key)
        if (!p) break
        const [gameId, playerId] = key.split('|')
        try {
          await saveAttendance(backend, teamId, p.event, playerId, p.response)
          saveVersion.current += 1
          anySaved = true
          const row = p.response ? { game_id: gameId, player_id: playerId, response: p.response, schedule_key: scheduleKey(p.event) } : null
          const version = saveVersion.current
          setOverlay((prev) => ({ ...prev, confirmed: new Map(prev.confirmed).set(key, { row, version }) }))
          if (pendingRef.current.get(key) === p) setPending(key, null)
          failed.current.delete(key)
        } catch (err) {
          failed.current.add(key)
          console.error('出欠の保存に失敗しました', err)
          setPending(key, null) // 保存できなかった回答は取り消し、DBの値に戻す
          // 予定が変わっていた場合は、予定も取り直す(最新の日時・場所で回答し直せるように)
          if (err?.shareStatus === 'stale') window.dispatchEvent(new CustomEvent(SCHEDULE_EVENTS_STALE, { detail: { teamId } }))
          setSaveError(
            err?.shareStatus === 'stale'
              ? '予定の日時・場所が変更されていました。最新の予定を確認して、もう一度回答してください'
              : err?.shareStatus === 'out_of_scope'
              ? 'この予定には回答できません(保存期間を過ぎたか、共有の対象外です)'
              : navigator.onLine === false
                ? 'オフラインのため回答を保存できませんでした。通信が戻ってからもう一度押してください'
                : '回答を保存できませんでした。もう一度押してください'
          )
          break
        }
      }
    } finally {
      sending.current.delete(key)
    }
    if (anySaved) window.dispatchEvent(new CustomEvent(ATTENDANCE_SAVED, { detail: { teamId } }))
    await refresh()
  }

  // 押した回答はすぐ画面に反映し、保存は裏で順番に行う
  function respond(event, playerId, response) {
    const key = keyOf(event.id, playerId)
    setSaveError('')
    setPending(key, { response, event })
    const run = drain(key)
    active.current.add(run)
    run.finally(() => active.current.delete(run))
    return run
  }

  // 実行中・順番待ちの保存がすべて終わるまで待つ(スケジュール共有の「提出」で使う)。
  // すべて保存できたら true、最後の保存に失敗した回答がある場合は false
  async function flush() {
    while (active.current.size > 0) await Promise.allSettled([...active.current])
    return pendingRef.current.size === 0 && failed.current.size === 0
  }

  return { byEvent, error, saveError, respond, refresh, flush }
}
