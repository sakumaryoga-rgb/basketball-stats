// 参加可能日時の「未保存の変更」の送信待ちキュー(アプリ全体で1つ)。
// - 変更は チーム|選手|日付 をキーにして積むので、保存までの間に週・メンバー・チームを切り替えても、
//   入力したときの選手・日付・チームのまま保存される(別のメンバーの分として保存されることはない)
// - 端末(localStorage)にも書いておき、保存前にPWAを閉じた・通信が切れた場合も、次に開いたときや
//   通信が戻ったときに送り直す
// - 少し待ってから、変更のあった日の分だけを1回のupsertでまとめて送る
// - 同じ選手・同じ日を複数端末で同時に編集した場合は、後から保存した方が残る(Last Write Wins)
import { saveAvailability } from '@/lib/scheduleApi'

const STORAGE_KEY = 'scheduleAvailabilityOutbox:v1'
const SAVE_DELAY_MS = 700

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return new Map(Object.entries(v && typeof v === 'object' ? v : {}))
  } catch {
    return new Map()
  }
}

const entries = load() // `${teamId}|${playerId}|${date}` -> mask(null=未入力)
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
    const i = key.indexOf('|')
    if (key.slice(0, i) === teamId) map.set(key.slice(i + 1), mask)
  }
  return map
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
  for (const [date, mask] of Object.entries(changes)) entries.set(`${teamId}|${playerId}|${date}`, mask)
  revision++
  persist()
  if (state !== 'saving') state = 'pending'
  errorMessage = ''
  emit()
  schedule()
}

export async function flushOutbox() {
  clearTimeout(timer)
  if (backend !== 'supabase' && backend !== 'demo') return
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
  const batch = new Map(entries)
  const byTeam = new Map()
  for (const [key, mask] of batch) {
    const [teamId, player_id, date] = key.split('|')
    if (!byTeam.has(teamId)) byTeam.set(teamId, [])
    byTeam.get(teamId).push({ player_id, date, hour_mask: mask })
  }
  state = 'saving'
  emit()
  inFlight = (async () => {
    let failed = null
    for (const [teamId, changes] of byTeam) {
      try {
        await saveAvailability(backend, teamId, changes)
        for (const c of changes) {
          const key = `${teamId}|${c.player_id}|${c.date}`
          // 送信中にさらに変更された日は残して次で送る
          if (entries.get(key) === batch.get(key)) entries.delete(key)
        }
      } catch (err) {
        console.error('参加可能日時の保存に失敗しました', err)
        // 権限エラー(チームから退出した・選手が削除された等)は送り直しても通らないので破棄する
        if (err?.code === '42501' || err?.code === '23503') {
          for (const c of changes) entries.delete(`${teamId}|${c.player_id}|${c.date}`)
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
  // 通信が戻った・アプリに戻ってきたら送り直す。アプリを閉じる(裏に回す)直前にも送る
  window.addEventListener('online', () => flushOutbox())
  document.addEventListener('visibilitychange', () => {
    if (entries.size > 0) flushOutbox()
  })
}
