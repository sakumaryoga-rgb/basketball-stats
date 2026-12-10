import { supabase } from '@/supabaseClient'
import { isPreviewDeployment } from '@/lib/deployEnv'
import { ANNOUNCEMENT_LIKES_ENABLED } from '@/lib/featureFlags'

// お知らせのいいね(Migration 046 の get_announcement_like・set_announcement_like)。
//   ・いいね数はアプリ全体で共通(チームに関係しない)。状態はサーバー(匿名アカウント単位)に保存し、端末には保存しない
//   ・匿名アカウントは、いいねのために新しく作らない(アプリを開いただけ・いいねを押しただけでは作らない。
//     まだ利用規約・プライバシーポリシーに同意していない方のアカウントを作らないため)。セッションがなければ「チームへの参加・作成後に利用できる」と案内する
//   ・Preview(本番DBにつながっている)では、いいね数の表示だけにし、登録・取り消しはしない(サーバー側でも Origin で拒否する)
//   ・機能が無効(featureFlags.js。本番の既定)のときは RPC を呼ばずに 'unavailable' を返す
//   ・046 が未適用・記事が未登録のときは 'unavailable' を返し、画面はいいねの欄を表示しない

export const LIKE_UNAVAILABLE = 'unavailable'

function isMissingFunction(error) {
  // PostgREST: 関数が無い(PGRST202)・スキーマのキャッシュに無い(404)
  return error?.code === 'PGRST202' || error?.status === 404 || /Could not find the function/i.test(error?.message ?? '')
}

// { status: 'ok', count, liked } | { status: 'unavailable' } | { status: 'error' }
export async function fetchAnnouncementLike(announcementId) {
  if (!ANNOUNCEMENT_LIKES_ENABLED) return { status: LIKE_UNAVAILABLE }
  const { data, error } = await supabase.rpc('get_announcement_like', { p_announcement_id: announcementId })
  if (error) return isMissingFunction(error) ? { status: LIKE_UNAVAILABLE } : { status: 'error' }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) return { status: LIKE_UNAVAILABLE }
  return { status: 'ok', count: Number(row.like_count) || 0, liked: !!row.liked }
}

// 複数の記事のいいね数と自分の状態を1回の呼び出しで取得する(一覧・詳細で共通。記事ごとに呼び出さない。最大50件)。
// { status: 'ok', items: { [id]: { count, liked } } } | { status: 'unavailable' } | { status: 'error' }
//   items に含まれない記事は、登録されていない・公開前(いいねの欄を表示しない)
export const LIKES_BATCH_LIMIT = 50
export async function fetchAnnouncementLikes(announcementIds) {
  if (!ANNOUNCEMENT_LIKES_ENABLED) return { status: LIKE_UNAVAILABLE }
  const ids = [...new Set(announcementIds)].slice(0, LIKES_BATCH_LIMIT)
  if (ids.length === 0) return { status: 'ok', items: {} }
  const { data, error } = await supabase.rpc('get_announcement_likes', { p_announcement_ids: ids })
  if (error) return isMissingFunction(error) ? { status: LIKE_UNAVAILABLE } : { status: 'error' }
  const items = {}
  for (const row of Array.isArray(data) ? data : []) items[row.announcement_id] = { count: Number(row.like_count) || 0, liked: !!row.liked }
  return { status: 'ok', items }
}

// いいねを登録・取り消しできるか。'ok' | 'disabled' | 'preview' | 'no-session'
export async function likeWriteAvailability() {
  if (!ANNOUNCEMENT_LIKES_ENABLED) return 'disabled'
  if (isPreviewDeployment()) return 'preview'
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token ? 'ok' : 'no-session'
}

// サーバーが拒否した理由(Migration 046 の set_announcement_like のエラーコード)。画面の案内の切り替えにだけ使う(判定はサーバー側)
//   42501 + 同意 … 最新の利用規約・プライバシーポリシーに同意した記録がない / 54000 … 呼び出しの回数の上限 / 55000 … 受付の停止中
export function likeErrorReason(error) {
  if (error?.code === '42501' && /同意/.test(error?.message ?? '')) return 'consent'
  if (error?.code === '54000') return 'rateLimited'
  if (error?.code === '55000') return 'stopped'
  return null
}

// 自分のいいねを指定の状態にする(トグルではない。連打・再送しても結果は同じ)。{ status: 'ok', count, liked } | { status: 'error' }
export async function setAnnouncementLike(announcementId, liked) {
  if (!ANNOUNCEMENT_LIKES_ENABLED || isPreviewDeployment()) return { status: 'error' }
  const { data, error } = await supabase.rpc('set_announcement_like', { p_announcement_id: announcementId, p_liked: liked })
  if (error) {
    console.error('いいねの保存に失敗しました', error.code ?? '', error.status ?? '')
    return { status: 'error', reason: likeErrorReason(error) }
  }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) return { status: 'error' }
  return { status: 'ok', count: Number(row.like_count) || 0, liked: !!row.liked }
}
