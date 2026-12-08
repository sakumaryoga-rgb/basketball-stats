// 参加可能日時の「未保存の変更」の送信待ちキュー(アプリ全体で1つ)。
// - 変更は チーム|選手|日付 をキーにして積むので、保存までの間に週・メンバー・チームを切り替えても、
//   入力したときの選手・日付・チームのまま保存される(別のメンバーの分として保存されることはない)
// - 端末(localStorage)にも書いておき、保存前にPWAを閉じた・通信が切れた場合も、次に開いたときや
//   通信が戻ったときに送り直す
// - 少し待ってから、変更のあった日の分だけを1回のupsertでまとめて送る
// - 同じ選手・同じ日を複数端末で同時に編集した場合は、後から保存した方が残る(Last Write Wins)
// - 入力したときのログインユーザー(匿名セッション)も記録し、そのユーザーのセッションでしか送らない。
//   セッションが変わった場合(アカウント削除後の再発行など)は前のユーザーの未送信分を破棄する。
//   チームから退出したときは、そのチームの未送信分を破棄する(discardOutboxForTeam)
import { supabase } from '@/supabaseClient'
import { saveAvailability } from '@/lib/scheduleApi'

const STORAGE_KEY = 'scheduleAvailabilityOutbox:v2'
const SAVE_DELAY_MS = 700

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return new Map(Object.entries(v && typeof v === 'object' ? v : {}))
  } catch {
    return new Map()
  }
}

const entries = load() // `${userId}|${teamId}|${playerId}|${date}` -> mask(null=未入力)
// 保存が完了した変更。画面の取得結果(DBの値)がその保存より前に取ったものである間は、こちらを表示に重ねる。
// 保存の完了と同時に送信待ちから消すと、取り直しが終わるまでの間だけ古いDBの値が見えて
// 「一度消えてから再び現れる」ちらつきになるため(`${userId}|${teamId}|${playerId}|${date}` -> { mask, version })
const confirmed = new Map()
const CONFIRMED_LIMIT = 2000
let currentUserId = null
// スケジュール共有リンクの画面では、ログインユーザーの代わりに `share:<共有ID>` を入力した人として使う
// (端末のログイン状態に左右されない。同じ端末のアプリ本体の未送信分は消さずに残す)
let shareActor = null
let backend = null
let state = 'idle' // 'idle' | 'pending' | 'saving' | 'error'
let errorMessage = ''
let revision = 0 // 中身が変わるたびに増える(画面の再計算用)
let saveVersion = 0 // 保存に成功するたびに増える(取得中に保存が終わったら取り直す判定に使う)
let timer = null
let inFlight = null
const listeners = new Set()

function persist() {
  try {
    if (entries.size === 0) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // 保存できない環境では、画面を開いている間だけ保持する
  }
}

function emit() {
  for (const f of listeners) f()
}

export function subscribeOutbox(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function outboxSnapshot() {
  return { state, errorMessage, size: entries.size, saveVersion, revision }
}

// あるチームの未保存の変更: Map(`${playerId}|${date}` -> mask)
export function pendingForTeam(teamId) {
  const map = new Map()
  for (const [key, mask] of entries) {
    const [userId, team, playerId, date] = key.split('|')
    if (userId === currentUserId && team === teamId) map.set(`${playerId}|${date}`, mask)
  }
  return map
}

// あるチームの保存済みの変更のうち、version(その時点までに完了していた保存の回数)より後に保存されたもの。
// 取得を始めた時点の saveVersion を渡すと、その取得結果にまだ含まれていない可能性がある変更だけが返る
export function confirmedForTeam(teamId, sinceVersion) {
  const map = new Map()
  for (const [key, c] of confirmed) {
    if (c.version <= sinceVersion) continue
    const [userId, team, playerId, date] = key.split('|')
    if (userId === currentUserId && team === teamId) map.set(`${playerId}|${date}`, c.mask)
  }
  return map
}

// そのチームの未送信分を破棄する(チームから退出したとき)
export function discardOutboxForTeam(teamId) {
  for (const key of [...entries.keys()]) if (key.split('|')[1] === teamId) entries.delete(key)
  revision++
  persist()
  if (entries.size === 0 && state !== 'saving') state = 'idle'
  emit()
}

// ログインユーザーが変わったら、別のユーザーとして入力された未送信分を破棄する
function setCurrentUser(userId) {
  if (shareActor) return
  if (currentUserId === userId) return
  currentUserId = userId
  if (!userId) return
  let dropped = false
  for (const key of [...entries.keys()]) {
    if (key.split('|')[0] !== userId) {
      entries.delete(key)
      dropped = true
    }
  }
  if (dropped) {
    revision++
    persist()
  }
  emit()
  if (entries.size > 0) schedule(0)
}

// 共有リンクの画面で呼ぶ。以後このページでは、その共有の分だけを送る(ほかのユーザー・共有の未送信分は残す)
export function setOutboxShareActor(actorId) {
  if (shareActor === actorId) return
  shareActor = actorId
  currentUserId = actorId
  revision++
  emit()
  if (entries.size > 0) schedule(0)
}

export function setOutboxBackend(next) {
  if (backend === next) return
  backend = next
  if (entries.size > 0) schedule(0)
}

function schedule(delay = SAVE_DELAY_MS) {
  clearTimeout(timer)
  timer = setTimeout(() => flushOutbox(), delay)
}

export function queueAvailability(teamId, playerId, changes) {
  if (!currentUserId) return false
  for (const [date, mask] of Object.entries(changes)) entries.set(`${currentUserId}|${teamId}|${playerId}|${date}`, mask)
  revision++
  persist()
  if (state !== 'saving') state = 'pending'
  errorMessage = ''
  emit()
  schedule()
  return true
}

export async function flushOutbox() {
  clearTimeout(timer)
  if ((backend !== 'supabase' && backend !== 'demo' && backend !== 'share') || !currentUserId) return
  if (inFlight) {
    // 送信中なら、終わってから残りを送る
    await inFlight
    if (entries.size > 0) return flushOutbox()
    return
  }
  if (entries.size === 0) {
    if (state !== 'idle') {
      state = 'idle'
      emit()
    }
    return
  }
  const batch = new Map([...entries].filter(([key]) => key.split('|')[0] === currentUserId))
  if (batch.size === 0) return
  const userId = currentUserId
  const byTeam = new Map()
  for (const [key, mask] of batch) {
    const [, teamId, player_id, date] = key.split('|')
    if (!byTeam.has(teamId)) byTeam.set(teamId, [])
    byTeam.get(teamId).push({ player_id, date, hour_mask: mask })
  }
  state = 'saving'
  emit()
  inFlight = (async () => {
    let failed = null
    let discarded = null
    const version = saveVersion + 1 // この保存が完了した後の saveVersion
    for (const [teamId, changes] of byTeam) {
      try {
        await saveAvailability(backend, teamId, changes)
        for (const c of changes) {
          const key = `${userId}|${teamId}|${c.player_id}|${c.date}`
          // 保存した値は、取り直した結果に反映されるまで表示に重ねる
          confirmed.delete(key)
          confirmed.set(key, { mask: batch.get(key), version })
          // 送信中にさらに変更された日は残して次で送る
          if (entries.get(key) === batch.get(key)) entries.delete(key)
        }
        while (confirmed.size > CONFIRMED_LIMIT) confirmed.delete(confirmed.keys().next().value)
      } catch (err) {
        console.error('参加可能日時の保存に失敗しました', err)
        // 権限エラー(チームから退出した・選手が削除された等)は送り直しても通らないので破棄する
        // (共有リンクの無効化・期限切れ・範囲外も 42501。無効になったリンクの未送信分は保存しない)
        if (err?.code === '42501' || err?.code === '23503') {
          for (const c of changes) entries.delete(`${userId}|${teamId}|${c.player_id}|${c.date}`)
          discarded = err
        } else {
          failed = err
        }
      }
    }
    revision++
    persist()
    saveVersion++
    if (failed) {
      state = 'error'
      errorMessage = typeof navigator !== 'undefined' && navigator.onLine === false ? 'オフラインのため保存できていません' : '保存できませんでした'
    } else if (discarded && entries.size === 0) {
      // 送り直しても通らない変更は取り消した(表示はDBの値に戻る)
      state = 'error'
      errorMessage = '保存できませんでした'
    } else {
      state = entries.size > 0 ? 'pending' : 'idle'
    }
  })()
  try {
    await inFlight
  } finally {
    inFlight = null
    emit()
    if (state === 'pending') schedule()
  }
}

if (typeof window !== 'undefined') {
  supabase.auth.getSession().then(({ data }) => setCurrentUser(data.session?.user?.id ?? null))
  supabase.auth.onAuthStateChange((_event, session) => setCurrentUser(session?.user?.id ?? null))
  // 通信が戻った・アプリに戻ってきたら送り直す。アプリを閉じる(裏に回す)直前にも送る
  window.addEventListener('online', () => flushOutbox())
  document.addEventListener('visibilitychange', () => {
    if (entries.size > 0) flushOutbox()
  })
}
