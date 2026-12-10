// お知らせの取得・管理(表示の部品からは、このファイルの関数だけを使う)。
// 現在の取得元は、ビルド時に記事のファイル(src/content/announcements/*.md)から作るモジュール(vite-plugins/announcements.js)。
// 将来 Supabase・管理ダッシュボードから記事を管理する方式に移すときは、このファイルの取得部分
// (loadAnnouncementIndex・loadAnnouncementBody)だけを差し替え、表示の部品(routes/Announcements*.jsx)は変えない。
//
// 公開の判定:
//   - status が "published" の記事だけを表示する(下書きは本番用のビルドには含まれない)
//   - 公開日時(publishedAt。JST 基準)より前は、一覧にも詳細にも表示しない
//     (公開予定の記事もビルドには含まれるため、内容を秘密にしたい記事は公開日まで追加しない)
//
// 追記(既存の記事の末尾に日付ごとに加える文章。src/content/announcements/<記事ID>/addenda/*.md):
//   - 追記の公開日時(publishedAt)を過ぎたものだけを、本文の末尾に「区切り線 + ## 追記(日付)」として古い順に加える
//   - 記事の更新日時(表示)は、記事の updatedAt と表示中の追記の公開日時のうち新しい方
//   - 記事のリビジョン(revision)は、表示中の最新の追記のキー。既読の判定に使う(lib/announcementReadState.js)。
//     タイトル・本文の修正、いいねの件数の変化ではリビジョンは変わらない
import { announcements as RAW_INDEX, bodyLoaders } from 'virtual:announcements'
import { ADDENDUM_KEY_PATTERN, ANNOUNCEMENT_CATEGORIES, parseJstDateTime, validateAnnouncementMeta } from '@/lib/announcementSchema'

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
    list.push({ ...value, images: sanitizeImages(raw.images), addenda: sanitizeAddenda(raw.addenda) })
  }
  indexCache = list
  return list
}

function stripDerived(raw) {
  if (!raw || typeof raw !== 'object') return raw
  const { images: _images, addenda: _addenda, ...meta } = raw
  return meta
}

function sanitizeAddenda(addenda) {
  if (!Array.isArray(addenda)) return []
  return addenda
    .filter((a) => a && typeof a.key === 'string' && ADDENDUM_KEY_PATTERN.test(a.key) && parseJstDateTime(a.publishedAt) != null)
    .map((a) => ({ key: a.key, publishedTime: parseJstDateTime(a.publishedAt) }))
    .sort((a, b) => a.publishedTime - b.publishedTime || (a.key < b.key ? -1 : 1))
}

// 表示中の追記(公開日時を過ぎたもの。古い順)
function visibleAddenda(a, now) {
  return (a.addenda ?? []).filter((ad) => ad.publishedTime <= now)
}

// 記事に、表示中の追記から決まる更新日時とリビジョンを加える
function withAddenda(a, now) {
  const shown = visibleAddenda(a, now)
  const last = shown[shown.length - 1]
  if (!last) return { ...a, revision: null }
  return { ...a, updatedTime: Math.max(a.updatedTime ?? 0, last.publishedTime), revision: last.key }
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
    .map((a) => withAddenda(a, now))
    .sort((a, b) => b.publishedTime - a.publishedTime || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
}

// 公開中の記事を1件(存在しない・公開前・下書きのときは null)
export function getAnnouncement(id, now = Date.now()) {
  if (typeof id !== 'string') return null
  const a = loadAnnouncementIndex().find((x) => x.id === id)
  return isAnnouncementVisible(a, now) ? withAddenda(a, now) : null
}

// 記事の本文(Markdown の文字列)。公開中の記事だけを取得する。表示中の追記を末尾に加える
export async function loadAnnouncementBody(id, now = Date.now()) {
  const a = getAnnouncement(id, now)
  if (!a) return null
  const loader = Object.prototype.hasOwnProperty.call(bodyLoaders, id) ? bodyLoaders[id] : null
  if (!loader) return null
  const mod = await loader()
  if (typeof mod?.default !== 'string') return null
  return composeAnnouncementBody(mod.default, visibleAddenda(a, now), mod.addenda)
}

// 本文 + 追記(区切り線・「## 追記(日付)」の見出しを付ける。日付は追記の公開日時の JST)
export function composeAnnouncementBody(body, shown, texts) {
  let out = body.replace(/\s+$/, '')
  for (const ad of shown) {
    const text = texts && Object.prototype.hasOwnProperty.call(texts, ad.key) ? texts[ad.key] : null
    if (typeof text !== 'string' || !text.trim()) continue
    out += `\n\n---\n\n## 追記（${formatAnnouncementDate(ad.publishedTime)}）\n\n${text.trim()}`
  }
  return `${out}\n`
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
