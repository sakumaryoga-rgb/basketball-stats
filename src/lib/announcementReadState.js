// お知らせの既読状態(この端末・このブラウザごと。localStorage に記事IDの一覧として保存する)。
//   - 記事の詳細を開いた時点で、その記事を既読にする
//   - 記事IDで管理するため、本文・タイトルの修正や updatedAt の変更では既読は消えない
//   - 記事に追記(lib/announcements.js の revision)が加わったときだけ、既読の利用者にも未読に戻す。
//     追記を表示したうえで記事を開くと「<記事ID>#<追記のキー>」も保存し、既読に戻る。いいねの件数の変化は関係しない
//     (保存の形式は従来と同じ文字列の配列。追記のない記事・他の記事の既読はそのまま)
//   - チームの切り替え・チームへの参加・匿名アカウントとは関係しない(キーにチームIDを含めない)
//   - サーバー(本番DB)には送らない
import { useEffect, useState, useSyncExternalStore } from 'react'
import { getPublishedAnnouncements } from '@/lib/announcements'

export const READ_STORAGE_KEY = 'announcementsRead.v1'
const MAX_IDS = 500 // 保存する既読の記事IDの上限(古い記事から消す)
const listeners = new Set()
let memoryFallback = '[]' // localStorage を使えない環境(プライベートブラウズの一部など)ではメモリにだけ持つ

function readRaw() {
  try {
    const v = window.localStorage.getItem(READ_STORAGE_KEY)
    return v ?? '[]'
  } catch {
    return memoryFallback
  }
}

function parseIds(raw) {
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length <= 64) : []
  } catch {
    return []
  }
}

let snapshotRaw = null
let snapshotSet = new Set()
function getSnapshot() {
  const raw = readRaw()
  if (raw !== snapshotRaw) {
    snapshotRaw = raw
    snapshotSet = new Set(parseIds(raw))
  }
  return snapshotSet
}

function emit() {
  for (const l of listeners) l()
}

function subscribe(listener) {
  listeners.add(listener)
  const onStorage = (e) => {
    if (e.key === null || e.key === READ_STORAGE_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function getReadIds() {
  return getSnapshot()
}

// 既読の判定(記事ID と、追記があるときは表示中の最新の追記)
export function isAnnouncementRead(readIds, a) {
  if (!a || !readIds.has(a.id)) return false
  return !a.revision || readIds.has(revisionKey(a.id, a.revision))
}

const revisionKey = (id, revision) => `${id}#${revision}`

export function markAnnouncementRead(id, revision = null) {
  if (typeof id !== 'string' || !id) return
  const ids = parseIds(readRaw())
  const add = [id, ...(typeof revision === 'string' && revision ? [revisionKey(id, revision)] : [])].filter((x) => !ids.includes(x))
  if (!add.length) return
  const next = JSON.stringify([...ids, ...add].slice(-MAX_IDS))
  try {
    window.localStorage.setItem(READ_STORAGE_KEY, next)
  } catch {
    memoryFallback = next
  }
  emit()
}

export function useReadAnnouncementIds() {
  return useSyncExternalStore(subscribe, getSnapshot, () => snapshotSet)
}

// 公開予定の記事が公開日時を迎えたら表示に加えるため、1分ごとに現在時刻を更新する
export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    const onVisible = () => document.visibilityState === 'visible' && setNow(Date.now())
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [intervalMs])
  return now
}

// 公開中の記事と、未読の件数
export function useAnnouncements() {
  const now = useNow()
  const readIds = useReadAnnouncementIds()
  const list = getPublishedAnnouncements(now)
  const unreadCount = list.reduce((n, a) => n + (isAnnouncementRead(readIds, a) ? 0 : 1), 0)
  return { list, readIds, unreadCount, now }
}
