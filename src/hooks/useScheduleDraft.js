import { useCallback, useRef, useState } from 'react'
import { saveAttendance, saveAvailability } from '@/lib/scheduleApi'
import { notifyAvailabilitySaved } from '@/hooks/useAvailability'
import { notifyAttendanceSaved, SCHEDULE_EVENTS_STALE } from '@/hooks/useAttendance'

const AVAILABILITY_CHUNK = 62 // 1回の保存で送る日数(共有リンクの save_shared_availability の上限と同じ)

// スケジュールの入力内容(参加可能時間・出欠)を、提出するまで画面の中だけに持つ。通常のSCHEDULEと共有リンクの画面で共通に使う。
//   ・保存済みの値は useAvailability / useAttendance で読み、入力中の変更はここに持つ(セルを押すたびにDBへ通信しない)
//   ・変更は「最初に変更したときの保存済みの値(base)」と「今の値(value)」で持ち、value が base に戻ったら変更なしとして消す
//   ・更新はすべて関数形式で行い、続けて押しても直前の操作の結果から計算する(古い値での上書きをしない)
//   ・submit で、変更した日・予定だけを保存する(未回答への変更も含む)。日数が多い場合は複数回に分け、成功した分・失敗した分を区別する。
//     すべて成功したときだけ ok。失敗した分は入力のまま残し、もう一度提出できる。予定が変わっていた出欠(stale)は破棄して知らせる
// 保存済みの値は呼び出し側から渡す(saved)。キー: 参加可能時間 `${playerId}|${date}`、出欠 `${eventId}|${playerId}`
export function useScheduleDraft({ backend, teamId }) {
  const [avail, setAvail] = useState(() => new Map()) // key -> { base, value }
  const [att, setAtt] = useState(() => new Map()) // key -> { event, playerId, base, value }
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)

  const maskOf = (playerId, date, saved) => {
    const e = avail.get(`${playerId}|${date}`)
    return e ? e.value : saved
  }
  const responseOf = (eventId, playerId, saved) => {
    const e = att.get(`${eventId}|${playerId}`)
    return e ? e.value : saved
  }
  const hasResponseDraft = (eventId, playerId) => att.has(`${eventId}|${playerId}`)

  // fn(現在の表示の値) → 新しい値。提出中は変更を受け付けない
  const editMask = useCallback((playerId, date, saved, fn) => {
    if (submittingRef.current) return
    const key = `${playerId}|${date}`
    setAvail((prev) => {
      const cur = prev.get(key)
      const now = cur ? cur.value : saved
      const next = fn(now)
      if (next === now) return prev
      const base = cur ? cur.base : saved
      const map = new Map(prev)
      if (next === base) map.delete(key)
      else map.set(key, { base, value: next })
      return map
    })
  }, [])

  const setResponse = useCallback((event, playerId, saved, response) => {
    if (submittingRef.current) return
    const key = `${event.id}|${playerId}`
    setAtt((prev) => {
      const cur = prev.get(key)
      const base = cur ? cur.base : saved
      const map = new Map(prev)
      if ((response ?? null) === (base ?? null)) map.delete(key)
      else map.set(key, { event, playerId, base: base ?? null, value: response ?? null })
      return map
    })
  }, [])

  const discard = useCallback(() => {
    setAvail(new Map())
    setAtt(new Map())
  }, [])

  // refreshAll: 保存後に保存済みの値を取り直す関数(Promise)。取り直しが終わってから入力中の値を消し、表示が一瞬古い値に戻らないようにする
  async function submit(refreshAll) {
    if (submittingRef.current) return null
    const availItems = [...avail].map(([key, e]) => {
      const [player_id, date] = key.split('|')
      return { key, player_id, date, hour_mask: e.value }
    })
    const attItems = [...att].map(([key, e]) => ({ key, ...e }))
    submittingRef.current = true
    setSubmitting(true)
    const savedAvail = new Set()
    const savedAtt = new Set()
    const staleAtt = new Set()
    let failed = 0
    let lastError = null
    try {
      for (let i = 0; i < availItems.length; i += AVAILABILITY_CHUNK) {
        const chunk = availItems.slice(i, i + AVAILABILITY_CHUNK)
        try {
          await saveAvailability(backend, teamId, chunk.map(({ player_id, date, hour_mask }) => ({ player_id, date, hour_mask })))
          for (const c of chunk) savedAvail.add(c.key)
        } catch (err) {
          console.error('参加可能日時の保存に失敗しました', err)
          failed += chunk.length
          lastError = err
        }
      }
      for (const item of attItems) {
        try {
          await saveAttendance(backend, teamId, item.event, item.playerId, item.value)
          savedAtt.add(item.key)
        } catch (err) {
          console.error('出欠の保存に失敗しました', err)
          if (err?.shareStatus === 'stale') staleAtt.add(item.key)
          else failed += 1
          lastError = err
        }
      }
      if (savedAvail.size) notifyAvailabilitySaved(teamId)
      if (savedAtt.size) notifyAttendanceSaved(teamId)
      if (staleAtt.size) window.dispatchEvent(new CustomEvent(SCHEDULE_EVENTS_STALE, { detail: { teamId } }))
      // 保存できた分は、取り直した保存済みの値で表示する(取り直しに失敗しても、保存済みとして入力中の値は消す)
      if (savedAvail.size || savedAtt.size) await Promise.resolve(refreshAll?.()).catch(() => {})
      setAvail((prev) => new Map([...prev].filter(([key]) => !savedAvail.has(key))))
      setAtt((prev) => new Map([...prev].filter(([key]) => !savedAtt.has(key) && !staleAtt.has(key))))
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
    return {
      ok: failed === 0 && staleAtt.size === 0,
      saved: savedAvail.size + savedAtt.size,
      failed,
      stale: staleAtt.size,
      total: availItems.length + attItems.length,
      error: lastError,
    }
  }

  return {
    maskOf,
    responseOf,
    hasResponseDraft,
    editMask,
    setResponse,
    discard,
    submit,
    submitting,
    dirtyCount: avail.size + att.size,
    dirty: avail.size + att.size > 0,
  }
}
