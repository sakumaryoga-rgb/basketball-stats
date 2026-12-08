// お知らせの既読状態(この端末・このブラウザごと。localStorage に記事IDの一覧として保存する)。
//   - 記事の詳細を開いた時点で、その記事を既読にする
//   - 記事IDで管理するため、本文・タイトルの修正や updatedAt の変更では既読は消えない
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

export function markAnnouncementRead(id) {
  if (typeof id !== 'string' || !id) return
  const ids = parseIds(readRaw())
  if (ids.includes(id)) return
  const next = JSON.stringify([...ids, id].slice(-MAX_IDS))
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
  const unreadCount = list.reduce((n, a) => n + (readIds.has(a.id) ? 0 : 1), 0)
  return { list, readIds, unreadCount, now }
}
