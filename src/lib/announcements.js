// お知らせの取得・管理(表示の部品からは、このファイルの関数だけを使う)。
// 現在の取得元は、ビルド時に記事のファイル(src/content/announcements/*.md)から作るモジュール(vite-plugins/announcements.js)。
// 将来 Supabase・管理ダッシュボードから記事を管理する方式に移すときは、このファイルの取得部分
// (loadAnnouncementIndex・loadAnnouncementBody)だけを差し替え、表示の部品(routes/Announcements*.jsx)は変えない。
//
// 公開の判定:
//   - status が "published" の記事だけを表示する(下書きは本番用のビルドには含まれない)
//   - 公開日時(publishedAt。JST 基準)より前は、一覧にも詳細にも表示しない
//     (公開予定の記事もビルドには含まれるため、内容を秘密にしたい記事は公開日まで追加しない)
import { announcements as RAW_INDEX, bodyLoaders } from 'virtual:announcements'
import { ANNOUNCEMENT_CATEGORIES, validateAnnouncementMeta } from '@/lib/announcementSchema'

let indexCache = null

// 記事の一覧(公開・未公開を問わず、形式の正しいものだけ)。取得元のデータも表示前にもう一度検査する
function loadAnnouncementIndex() {
  if (indexCache) return indexCache
  const list = []
  const seen = new Set()
  for (const raw of Array.isArray(RAW_INDEX) ? RAW_INDEX : []) {
    const { ok, value, errors } = validateAnnouncementMeta(stripDerived(raw))
    if (!ok) {
      if (import.meta.env.DEV) console.warn('[announcements] 表示しない記事があります', raw?.id, errors)
      continue
    }
    if (seen.has(value.id)) continue
    seen.add(value.id)
    list.push({ ...value, images: sanitizeImages(raw.images) })
  }
  indexCache = list
  return list
}

function stripDerived(raw) {
  if (!raw || typeof raw !== 'object') return raw
  const { images: _images, ...meta } = raw
  return meta
}

function sanitizeImages(images) {
  const out = {}
  if (!images || typeof images !== 'object') return out
  for (const [k, v] of Object.entries(images)) {
    if (Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && n > 0 && n < 20000)) out[k] = [v[0], v[1]]
  }
  return out
}

export function isAnnouncementVisible(a, now = Date.now()) {
  return !!a && a.status === 'published' && typeof a.publishedTime === 'number' && a.publishedTime <= now
}

// 公開中の記事(新しい順。公開日時が同じときは ID の降順)
export function getPublishedAnnouncements(now = Date.now()) {
  return loadAnnouncementIndex()
    .filter((a) => isAnnouncementVisible(a, now))
    .sort((a, b) => b.publishedTime - a.publishedTime || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
}

// 公開中の記事を1件(存在しない・公開前・下書きのときは null)
export function getAnnouncement(id, now = Date.now()) {
  if (typeof id !== 'string') return null
  const a = loadAnnouncementIndex().find((x) => x.id === id)
  return isAnnouncementVisible(a, now) ? a : null
}

// 記事の本文(Markdown の文字列)。公開中の記事だけを取得する
export async function loadAnnouncementBody(id, now = Date.now()) {
  if (!getAnnouncement(id, now)) return null
  const loader = Object.prototype.hasOwnProperty.call(bodyLoaders, id) ? bodyLoaders[id] : null
  if (!loader) return null
  const mod = await loader()
  return typeof mod?.default === 'string' ? mod.default : null
}

export function categoryLabel(category) {
  return ANNOUNCEMENT_CATEGORIES[category] ?? ''
}

const DATE_FORMAT = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' })

// 表示用の日付(JST)。例: 2026年12月8日
export function formatAnnouncementDate(time) {
  return typeof time === 'number' && Number.isFinite(time) ? DATE_FORMAT.format(new Date(time)) : ''
}

// <time datetime> 用(ISO 8601)
export function isoString(time) {
  return typeof time === 'number' && Number.isFinite(time) ? new Date(time).toISOString() : undefined
}

// テスト用(記事の一覧のキャッシュを消す)
export function __resetAnnouncementCacheForTest() {
  indexCache = null
}
