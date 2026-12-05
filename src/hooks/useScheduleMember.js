import { useState } from 'react'

const keyOf = (teamId) => `scheduleMember:${teamId}`

function load(teamId) {
  try {
    return localStorage.getItem(keyOf(teamId))
  } catch {
    return null
  }
}

// スケジュールを入力する「自分」(PLAYERSの選手)。チームごとに端末へ記憶する。
// 本人確認ではなく、どの選手として入力するかの選択(チームのメンバーなら誰の分でも入力できる)。
// 記憶していた選手が削除された・別チームの選手だった場合は未選択として扱う
export function useScheduleMember(teamId, roster) {
  const [stored, setStored] = useState(() => ({ teamId, id: load(teamId) }))
  const id = stored.teamId === teamId ? stored.id : load(teamId)
  const member = roster.find((p) => p.id === id) ?? null

  function select(playerId) {
    try {
      localStorage.setItem(keyOf(teamId), playerId)
    } catch {
      // 保存できない環境では、この画面を開いている間だけ有効
    }
    setStored({ teamId, id: playerId })
  }

  return { member, select }
}
