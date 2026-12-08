import { useState } from 'react'

// スケジュールを入力する「自分」(PLAYERSの選手)。
// 他の選手のスケジュールを誤って登録・更新しないよう、端末には記憶せず、画面を開くたびに本人が明示的に選ぶ
// (以前の版で端末に保存していた選択は使わずに消す)。initialId は、直前に「WHO ARE YOU?」で選んだ選手(PRACTICEからの遷移)。
// 本人確認・チームへの所属確認ではなく、どの選手として入力するかの選択。ロスターにいない選手は未選択として扱う
export function useScheduleMember(teamId, roster, initialId = null) {
  const [stored, setStored] = useState(() => {
    try {
      localStorage.removeItem(`scheduleMember:${teamId}`)
    } catch {
      // 端末の保存領域を使えない環境では何もしない
    }
    return { teamId, id: initialId }
  })
  const id = stored.teamId === teamId ? stored.id : null
  const member = roster.find((p) => p.id === id) ?? null

  function select(playerId) {
    setStored({ teamId, id: playerId })
  }

  return { member, select }
}
