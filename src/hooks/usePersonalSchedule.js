import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useScheduleMember } from '@/hooks/useScheduleMember'
import { useScheduleDraft } from '@/hooks/useScheduleDraft'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { noteAllowed, scheduleKey } from '@/lib/schedule'

// 個人のスケジュール調整(選んだ1人の参加可能時間・出欠の入力と提出)。通常のSCHEDULE(PRACTICE → SCHEDULE)と
// スケジュール共有リンク(/s)の画面で共通に使う。通常のSCHEDULEの画面をマスターとし、見た目・操作・入力中の状態・提出の処理をここにまとめる。
// 画面ごとに異なるもの(認証・権限・データの取得先・提出後の移動・チーム全体の表示)は、呼び出し側の画面が受け持つ:
//   ・availability / attendance: 保存済みの値(useAvailability / useAttendance)。共有リンクでは選んだ選手1人分だけを取得する
//   ・blocked(): 変更を止める場合に true(Previewでのテストチーム以外の閲覧のみ等)
//   ・isEditableDate(date): 入力できる日(共有リンクの期間)
//   ・autoAsk: 選手が未選択のとき、最初に「WHO ARE YOU?」を開く
//   ・notesEnabled: 出欠のメモ(練習・大会)の機能があるか(migration 043 の適用後・共有リンクが対応しているときだけ true)
//   ・notesWritable: メモを保存できるか(メモの保存の停止中は false)。false のときは新しいメモの入力欄を出さず、
//     保存済みのメモがあれば読み取り専用で表示する(既存の閲覧権限のまま)。入力中だったメモは消さずに残し、提出の対象にしない
//   ・onNotesStopped(): 提出したメモがDBで拒否された(画面を開いた後にメモの保存が停止された)ときに呼ぶ(停止の状態の取り直し)
// 入力中はこの画面の中の状態だけを更新し(セルを押すたびに通信しない)、「スケジュールを提出する」で保存する

const always = () => true
const never = () => false

export function usePersonalSchedule({ backend, teamId, roster, initialMemberId = null, availability, attendance, blocked = never, isEditableDate = always, autoAsk = false, notesEnabled = false, notesWritable = notesEnabled, onNotesStopped }) {
  const { member, select } = useScheduleMember(teamId, roster, initialMemberId)
  const writable = notesEnabled && notesWritable
  const draft = useScheduleDraft({ backend, teamId, notesWritable: writable })
  const leave = useLeaveGuard(draft.dirty)
  const navigate = useNavigate()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pendingMemberId, setPendingMemberId] = useState(null) // 未提出の変更があるときに切り替えようとした選手
  const [dayMenu, setDayMenu] = useState(null) // 1日分の入力画面を開いている日付
  const [submitError, setSubmitError] = useState('')

  // 選手が未選択なら、最初に一度だけ「WHO ARE YOU?」を開く(個人の予定の入力・提出は選手を選んでから)
  const [asked, setAsked] = useState(false)
  if (!asked && autoAsk && roster.length > 0 && !member) {
    setAsked(true)
    setPickerOpen(true)
  }

  const savedMask = (date) => (member ? (availability.byDate.get(date)?.get(member.id) ?? null) : null)
  const maskOf = (date) => (member ? draft.maskOf(member.id, date, savedMask(date)) : null)
  function masksFor(dates) {
    const map = new Map()
    for (const date of dates) {
      const mask = maskOf(date)
      if (mask != null) map.set(date, mask)
    }
    return map
  }

  // 1日分の参加可能時間を変更する(画面の中だけ。提出で保存する)。fn(今の表示の値) → 新しい値
  function editDay(date, fn) {
    if (blocked()) return
    if (!member) {
      setPickerOpen(true)
      return
    }
    if (!isEditableDate(date)) return
    draft.editMask(member.id, date, savedMask(date), fn)
  }

  // 出欠: 保存済みの回答(日時・場所の変更前の回答は未回答として扱う)と、入力中の回答
  function savedResponse(event, playerId) {
    const row = attendance.byEvent.get(event.id)?.get(playerId)
    return row && row.schedule_key === scheduleKey(event) ? row.response : null
  }
  // 選んだ選手の回答の表示: response(入力中があればそれ)、stale(変更前の回答のまま)、unsubmitted(未提出の変更あり)
  function myResponse(event) {
    if (!member) return { response: null, stale: false, unsubmitted: false }
    const row = attendance.byEvent.get(event.id)?.get(member.id)
    if (draft.hasResponseDraft(event.id, member.id)) return { response: draft.responseOf(event.id, member.id, null), stale: false, unsubmitted: true }
    return { response: row?.response ?? null, stale: !!row?.response && row.schedule_key !== scheduleKey(event), unsubmitted: false }
  }
  // 予定ごとの回答(保存済み + 選んだ選手の入力中の回答・メモ)
  function responsesFor(event) {
    const map = new Map(attendance.byEvent.get(event.id) ?? new Map())
    if (member && draft.hasResponseDraft(event.id, member.id)) {
      const value = draft.responseOf(event.id, member.id, null)
      const prev = map.get(member.id)
      if (value) map.set(member.id, { game_id: event.id, player_id: member.id, response: value, schedule_key: scheduleKey(event), note: prev?.note ?? null })
      else if (prev?.note) map.set(member.id, { ...prev, response: null, schedule_key: null })
      else map.delete(member.id)
    }
    return map
  }
  function respond(event, playerId, response) {
    if (blocked()) return
    draft.setResponse(event, playerId, savedResponse(event, playerId), response)
  }

  // メモ(練習・大会。選んだ選手の分だけ)。入力中は画面の中だけに持ち、提出で保存する
  const canNote = (event) => notesEnabled && !!member && noteAllowed(event)
  const savedNote = (event) => attendance.byEvent.get(event.id)?.get(member.id)?.note ?? null
  function myNote(event) {
    if (!canNote(event)) return null
    // メモの保存の停止中: 保存済みのメモ(読み取り専用)。入力中だったメモは表示しないが、消さずに残す
    if (!writable) return { value: savedNote(event) ?? '', unsubmitted: false, readOnly: true }
    return { value: draft.noteOf(event.id, member.id, savedNote(event)), unsubmitted: draft.hasNoteDraft(event.id, member.id), readOnly: false }
  }
  function editNote(event, text) {
    if (!canNote(event) || !writable || blocked()) return
    draft.setNote(event, member.id, savedNote(event), text)
  }
  // EventSheet・カードに渡すメモの欄。メモを使えない予定・環境では null。
  // 保存できるとき: 入力欄 { value, unsubmitted, onChange }。メモの保存の停止中: 保存済みのメモがあれば { value, readOnly: true }、なければ null
  function noteField(event) {
    const n = event ? myNote(event) : null
    if (!n) return null
    if (n.readOnly) return n.value ? { value: n.value, readOnly: true } : null
    // shared: 共有リンクの画面(メモの注意書きで、リンクを知っている方も閲覧・変更できる場合があることを案内する)
    return { value: n.value, unsubmitted: n.unsubmitted, onChange: (text) => editNote(event, text), shared: backend === 'share' }
  }

  // 入力する選手の切り替え: 未提出の変更があれば確認する
  function requestMember(id) {
    if (draft.dirty && id !== member?.id) {
      setPendingMemberId(id)
      return false
    }
    select(id)
    return true
  }

  // 提出: 変更した日・予定だけを保存する。すべて保存できたら result.ok。一部でも失敗したら入力内容を残し、理由を submitError に出す
  async function submit(refreshAll) {
    if (blocked()) return null
    setSubmitError('')
    const result = await draft.submit(refreshAll)
    if (!result) return result
    if (result.ok) {
      // メモの保存の停止中に残している未保存のメモがある: 回答は保存済み。完了の画面から自動で移動せず(呼び出し側)、メモが残っていることを知らせる
      if (result.heldNotes > 0)
        setSubmitError('出欠の回答を保存しました。メモは受付を停止しているため保存していません(入力したメモは画面に残っています。受付の再開後に提出できます。画面を離れると消えます)')
      return result
    }
    const parts = []
    if (result.saved > 0) parts.push(`${result.total}件中${result.saved}件は保存しました`)
    if (result.notesStopped) {
      parts.push('メモの受付が停止されたため、メモは保存できませんでした(入力したメモは消していません)。出欠の回答はメモと別に保存しています')
      onNotesStopped?.()
    }
    if (result.stale > 0) parts.push(`${result.stale}件の予定は日時・場所が変更されていたため保存していません(最新の予定で回答し直してください)`)
    if (result.failed > 0)
      parts.push(
        result.error?.shareStatus === 'rate_limited'
          ? 'アクセスが集中しているため保存できませんでした。入力内容は残っています。時間をおいて、もう一度提出してください'
          : `${result.failed}件は保存できませんでした。入力内容は残っています。通信状況を確認して、もう一度「スケジュールを提出する」を押してください`
      )
    setSubmitError(parts.join('。'))
    return result
  }

  return {
    member,
    roster,
    draft,
    leave,
    navigate,
    pickerOpen,
    setPickerOpen,
    pendingMemberId,
    setPendingMemberId,
    selectMember: select,
    dayMenu,
    setDayMenu,
    submitError,
    setSubmitError,
    isEditableDate,
    maskOf,
    masksFor,
    editDay,
    savedResponse,
    myResponse,
    responsesFor,
    respond,
    myNote,
    editNote,
    noteField,
    requestMember,
    submit,
  }
}
