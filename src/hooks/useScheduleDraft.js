import { useCallback, useRef, useState } from 'react'
import { isNoteSavingStopped, saveAttendance, saveAttendanceNote, saveAvailability } from '@/lib/scheduleApi'
import { normalizeNote } from '@/lib/schedule'
import { notifyAvailabilitySaved } from '@/hooks/useAvailability'
import { notifyAttendanceSaved, SCHEDULE_EVENTS_STALE } from '@/hooks/useAttendance'

const AVAILABILITY_CHUNK = 62 // 1回の保存で送る日数(共有リンクの save_shared_availability の上限と同じ)

// スケジュールの入力内容(参加可能時間・出欠)を、提出するまで画面の中だけに持つ。通常のSCHEDULEと共有リンクの画面で共通に使う。
//   ・保存済みの値は useAvailability / useAttendance で読み、入力中の変更はここに持つ(セルを押すたびにDBへ通信しない)
//   ・変更は「最初に変更したときの保存済みの値(base)」と「今の値(value)」で持ち、value が base に戻ったら変更なしとして消す
//   ・更新はすべて関数形式で行い、続けて押しても直前の操作の結果から計算する(古い値での上書きをしない)
//   ・submit で、変更した日・予定だけを保存する(未回答への変更も含む)。日数が多い場合は複数回に分け、成功した分・失敗した分を区別する。
//     すべて成功したときだけ ok。失敗した分は入力のまま残し、もう一度提出できる。予定が変わっていた出欠(stale)は破棄して知らせる
//   ・出欠のメモ(練習・大会)も同じく画面の中だけに持ち、提出で保存する(メモだけの変更も提出の対象。回答とは別に保存し、回答は変えない)
// 保存済みの値は呼び出し側から渡す(saved)。キー: 参加可能時間 `${playerId}|${date}`、出欠・メモ `${eventId}|${playerId}`
// notesWritable: メモを保存できるか(メモの保存の停止中は false)。false の間は、入力中だったメモを消さずに残したまま(heldNoteCount)、
//   提出の対象・提出できる件数(dirtyCount)には含めない(出欠の回答・参加可能時間だけを提出できる)。
//   ただし未保存の入力として、離脱の確認・選手の切り替えの確認の対象(dirty)には含める。再開すると、残しておいたメモがまた提出の対象になる
export function useScheduleDraft({ backend, teamId, notesWritable = true }) {
  const [avail, setAvail] = useState(() => new Map()) // key -> { base, value }
  const [att, setAtt] = useState(() => new Map()) // key -> { event, playerId, base, value }
  // メモ: key -> { event, playerId, base, value }。value は入力欄の文字そのまま(前後の空白を含む)。
  // 保存済みのメモと(前後の空白を除いて)同じなら未変更として数えない
  const [notes, setNotes] = useState(() => new Map())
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
  const noteOf = (eventId, playerId, saved) => {
    const e = notes.get(`${eventId}|${playerId}`)
    return e ? e.value : (saved ?? '')
  }
  const noteChanged = (e) => normalizeNote(e.value) !== normalizeNote(e.base)
  const hasNoteDraft = (eventId, playerId) => {
    const e = notes.get(`${eventId}|${playerId}`)
    return notesWritable && !!e && noteChanged(e)
  }
  const changedNoteCount = [...notes.values()].filter(noteChanged).length
  const noteDirtyCount = notesWritable ? changedNoteCount : 0
  const heldNoteCount = notesWritable ? 0 : changedNoteCount // メモの保存の停止中に残している未保存のメモ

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

  const setNote = useCallback((event, playerId, saved, text) => {
    if (submittingRef.current) return
    const key = `${event.id}|${playerId}`
    setNotes((prev) => {
      const cur = prev.get(key)
      const map = new Map(prev)
      map.set(key, { event, playerId, base: cur ? cur.base : (saved ?? null), value: text })
      return map
    })
  }, [])

  const discard = useCallback(() => {
    setAvail(new Map())
    setAtt(new Map())
    setNotes(new Map())
  }, [])

  // refreshAll: 保存後に保存済みの値を取り直す関数(Promise)。取り直しが終わってから入力中の値を消し、表示が一瞬古い値に戻らないようにする
  async function submit(refreshAll) {
    if (submittingRef.current) return null
    const availItems = [...avail].map(([key, e]) => {
      const [player_id, date] = key.split('|')
      return { key, player_id, date, hour_mask: e.value, base: e.base }
    })
    const attItems = [...att].map(([key, e]) => ({ key, ...e }))
    const noteItems = notesWritable ? [...notes].filter(([, e]) => noteChanged(e)).map(([key, e]) => ({ key, ...e })) : []
    submittingRef.current = true
    setSubmitting(true)
    const savedAvail = new Set()
    const savedAtt = new Set()
    const staleAtt = new Set()
    const savedNotes = new Set()
    let notesStopped = false
    let failed = 0
    let lastError = null
    try {
      for (let i = 0; i < availItems.length; i += AVAILABILITY_CHUNK) {
        const chunk = availItems.slice(i, i + AVAILABILITY_CHUNK)
        try {
          await saveAvailability(backend, teamId, chunk.map(({ player_id, date, hour_mask, base }) => ({ player_id, date, hour_mask, base })))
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
      // メモ(回答の保存の後。回答とは別に保存し、回答・schedule_key は変えない)
      for (const item of noteItems) {
        try {
          await saveAttendanceNote(backend, teamId, item.event, item.playerId, item.value)
          savedNotes.add(item.key)
        } catch (err) {
          console.error('メモの保存に失敗しました', err)
          if (isNoteSavingStopped(err)) notesStopped = true
          failed += 1
          lastError = err
        }
      }
      if (savedAvail.size) notifyAvailabilitySaved(teamId)
      if (savedAtt.size || savedNotes.size) notifyAttendanceSaved(teamId)
      if (staleAtt.size) window.dispatchEvent(new CustomEvent(SCHEDULE_EVENTS_STALE, { detail: { teamId } }))
      // 保存できた分は、取り直した保存済みの値で表示する(取り直しに失敗しても、保存済みとして入力中の値は消す)
      if (savedAvail.size || savedAtt.size || savedNotes.size) await Promise.resolve(refreshAll?.()).catch(() => {})
      setAvail((prev) => new Map([...prev].filter(([key]) => !savedAvail.has(key))))
      setAtt((prev) => new Map([...prev].filter(([key]) => !savedAtt.has(key) && !staleAtt.has(key))))
      // 保存したメモと、保存済みと同じ内容に戻したメモの入力は消す(失敗したメモは入力のまま残す)
      setNotes((prev) => new Map([...prev].filter(([key, e]) => !savedNotes.has(key) && (!noteItems.some((n) => n.key === key) || noteChanged(e)))))
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
    return {
      ok: failed === 0 && staleAtt.size === 0,
      saved: savedAvail.size + savedAtt.size + savedNotes.size,
      failed,
      stale: staleAtt.size,
      notesStopped,
      // 提出の対象にしなかった未保存のメモ(メモの保存の停止中)。呼び出し側は、これがあれば完了の画面から自動で移動しない
      heldNotes: notesWritable ? 0 : [...notes.values()].filter(noteChanged).length,
      total: availItems.length + attItems.length + noteItems.length,
      error: lastError,
    }
  }

  return {
    maskOf,
    responseOf,
    hasResponseDraft,
    noteOf,
    hasNoteDraft,
    editMask,
    setResponse,
    setNote,
    discard,
    submit,
    submitting,
    // dirtyCount: 提出できる件数(提出ボタン)。dirty: 未保存の入力があるか(離脱・選手の切り替えの確認。停止中に残しているメモを含む)
    dirtyCount: avail.size + att.size + noteDirtyCount,
    heldNoteCount,
    dirty: avail.size + att.size + noteDirtyCount + heldNoteCount > 0,
  }
}
