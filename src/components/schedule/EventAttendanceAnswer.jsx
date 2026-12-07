import { useState } from 'react'
import { usePersonalSchedule } from '@/hooks/usePersonalSchedule'
import { EventSheet } from '@/components/schedule/EventSheet'
import { MemberPickerSheet } from '@/components/schedule/MemberPickerSheet'
import { SubmitBar } from '@/components/schedule/SubmitBar'
import { SubmitCompletePopup } from '@/components/schedule/ScheduleDialogs'
import { PersonalScheduleDialogs } from '@/components/schedule/PersonalSchedule'

const NO_AVAILABILITY = { byDate: new Map() }
const NO_MASKS = new Map()

// 練習・大会の画面からの出欠の回答(予定1件だけ。日付指定の個人のスケジュール調整ページは作らない)。
// 流れ: 画面下の「出欠状況を回答する」→ WHO ARE YOU?(毎回表示。前回の選手を自動で確定しない)→ その予定の出欠(EventSheet の回答だけの表示)と
//       任意のメモ → 「出欠状況を回答する」で提出 → 提出完了の画面(SCHEDULE と同じ。3秒後または「こちら」で、この画面に戻る)
// 入力中の状態・提出・未提出の確認は、通常のSCHEDULE・共有リンクと同じ usePersonalSchedule(useScheduleDraft・useLeaveGuard)を使う。
// 入力中はDBに保存せず、提出で初めて保存する。保存後は回答元の参加状況・メモ(attendance)を取り直す。
// 出欠の保存は既存の経路(event_attendance の RLS・プロ版の利用権限)だけを使う。権限を迂回する保存はしない
//   event: 予定(sessionAsEvent / tournamentAsEvent)。backend: プロ版の出欠の backend(useProPlan の attendanceBackend)
//   attendance: 回答元の画面の useAttendance(同じ取得結果を使い、提出後に取り直す)。blocked(): Previewの閲覧のみ等で変更を止めるとき true
export function EventAttendanceAnswer({ teamId, event, roster, backend, attendance, notesEnabled, notesWritable = notesEnabled, onNotesStopped, blocked }) {
  const ctl = usePersonalSchedule({ backend, teamId, roster, availability: NO_AVAILABILITY, attendance, blocked, notesEnabled, notesWritable, onNotesStopped })
  const { member, draft } = ctl
  const [picking, setPicking] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [completed, setCompleted] = useState(false)

  function start() {
    if (blocked()) return
    // 毎回 WHO ARE YOU? から始める。未提出の入力がなければ、前回の選手の選択も外す
    if (!draft.dirty) ctl.selectMember(null)
    ctl.setSubmitError('')
    setPicking(true)
  }

  function pick(id) {
    setPicking(false)
    // 未提出の入力があるまま別の選手を選んだ場合は、破棄の確認(PersonalScheduleDialogs)の後に開く
    if (ctl.requestMember(id)) setSheetOpen(true)
  }

  async function submit() {
    const result = await ctl.submit(() => attendance.refresh())
    // メモの保存の停止中に残している未保存のメモがあるときは、回答の画面を閉じず完了の画面も出さない(入力を失わせない)
    if (result?.ok && !result.heldNotes) {
      setSheetOpen(false)
      setCompleted(true)
    }
  }

  const mine = event ? ctl.myResponse(event) : null
  const note = event ? ctl.myNote(event) : null

  return (
    <>
      <SubmitBar dirtyCount={0} submitting={false} onSubmit={start} label="出欠状況を回答する" showStatus={false} testId="answer-open-bar" />

      <MemberPickerSheet open={picking} onOpenChange={setPicking} roster={roster} selectedId={member?.id} onSelect={pick} />

      <EventSheet
        event={sheetOpen ? event : null}
        onOpenChange={(next) => !next && setSheetOpen(false)}
        roster={roster}
        masksByPlayer={NO_MASKS}
        responses={event ? ctl.responsesFor(event) : new Map()}
        member={member}
        onSwitchMember={(id) => ctl.requestMember(id)}
        unsubmitted={!!(mine?.unsubmitted || note?.unsubmitted)}
        onRespond={ctl.respond}
        note={sheetOpen ? ctl.noteField(event) : null}
        answer={{ dirtyCount: draft.dirtyCount, submitting: draft.submitting, error: ctl.submitError, onSubmit: submit }}
      />

      {/* 選手の切り替え・画面の移動での未提出の確認(SCHEDULE と同じ)。破棄して切り替えたら、その選手で回答の画面を開く */}
      <PersonalScheduleDialogs ctl={ctl} onDiscarded={() => setSheetOpen(true)} />

      {completed && <SubmitCompletePopup title="出欠状況を回答しました。" onLeave={() => setCompleted(false)} />}
    </>
  )
}
