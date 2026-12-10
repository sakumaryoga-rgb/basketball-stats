import { useEffect, useSyncExternalStore } from 'react'
import { fetchAnnouncementLikes, likeWriteAvailability, setAnnouncementLike, LIKE_UNAVAILABLE } from '@/lib/announcementLikes'
import { ANNOUNCEMENT_LIKES_ENABLED } from '@/lib/featureFlags'

// お知らせのいいねの状態(一覧と詳細で共通。どちらの画面で操作しても、もう一方の表示に同じ件数・状態が出る)。
//   ・画面を開いたときに、表示する記事の分をまとめて1回だけ取得する(fetchAnnouncementLikes。記事ごとに呼び出さない)
//   ・状態はメモリだけに持つ(端末には保存しない。正はサーバー)
//   ・機能が無効(本番の既定)のときは、取得も操作もしない(RPC を呼ばない)
// 記事ごとの状態: { status: 'loading' | 'ok' | 'unavailable' | 'error', count, liked, busy }
const states = new Map()
const listeners = new Set()

function emit() {
  for (const l of listeners) l()
}
function update(id, patch) {
  states.set(id, { status: 'loading', count: 0, liked: false, busy: false, ...states.get(id), ...patch })
  emit()
}
function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// 記事の一覧のいいねを取得する(画面を開くたびに最新の値に更新する)。操作中(busy)の記事は上書きしない
export async function loadAnnouncementLikes(ids) {
  if (!ANNOUNCEMENT_LIKES_ENABLED || ids.length === 0) return
  for (const id of ids) if (!states.has(id)) update(id, { status: 'loading' })
  const r = await fetchAnnouncementLikes(ids).catch(() => ({ status: 'error' }))
  for (const id of ids) {
    const cur = states.get(id)
    if (cur?.busy) continue
    if (r.status === 'ok') {
      const item = r.items[id]
      update(id, item ? { status: 'ok', count: item.count, liked: item.liked } : { status: LIKE_UNAVAILABLE })
    } else if (cur?.status !== 'ok') {
      // 取得に失敗: 表示中の値があれば残す。なければいいねの欄を表示しない
      update(id, { status: r.status === LIKE_UNAVAILABLE ? LIKE_UNAVAILABLE : 'error' })
    }
  }
}

// いいねする/取り消す。押した結果をその場で反映し、保存に失敗したら元に戻す。保存中は次の操作を受け付けない。
// 戻り値: 案内の種類(null = 案内なし)'preview' | 'noSession' | 'likeFailed' | 'likeConsent' | 'likeRateLimited' | 'likeStopped'
export async function toggleAnnouncementLike(id) {
  const before = states.get(id)
  if (!ANNOUNCEMENT_LIKES_ENABLED || !before || before.status !== 'ok' || before.busy) return null
  update(id, { busy: true })
  try {
    const availability = await likeWriteAvailability()
    if (availability !== 'ok') return availability === 'preview' ? 'preview' : 'noSession'
    const next = !before.liked
    update(id, { liked: next, count: Math.max(0, before.count + (next ? 1 : -1)) })
    const r = await setAnnouncementLike(id, next).catch(() => ({ status: 'error' }))
    if (r.status === 'ok') {
      update(id, { count: r.count, liked: r.liked })
      return null
    }
    update(id, { count: before.count, liked: before.liked })
    if (r.reason === 'consent') return 'likeConsent'
    if (r.reason === 'rateLimited') return 'likeRateLimited'
    if (r.reason === 'stopped') return 'likeStopped'
    return 'likeFailed'
  } finally {
    update(id, { busy: false })
  }
}

const EMPTY = { status: 'loading', count: 0, liked: false, busy: false }
const DISABLED = { status: LIKE_UNAVAILABLE, count: 0, liked: false, busy: false }
export function useAnnouncementLike(id) {
  return useSyncExternalStore(subscribe, () => (ANNOUNCEMENT_LIKES_ENABLED ? (states.get(id) ?? EMPTY) : DISABLED))
}

// 画面を開いたときに、表示する記事のいいねをまとめて取得する
export function useLoadAnnouncementLikes(ids) {
  const key = ids.join('\n')
  useEffect(() => {
    if (!ANNOUNCEMENT_LIKES_ENABLED || !key) return
    loadAnnouncementLikes(key.split('\n'))
  }, [key])
}

// テスト用(状態を空にする)
export function resetAnnouncementLikesForTest() {
  states.clear()
  emit()
}
