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

// いいねを登録・取り消しできるか。'ok' | 'disabled' | 'preview' | 'no-session'
export async function likeWriteAvailability() {
  if (!ANNOUNCEMENT_LIKES_ENABLED) return 'disabled'
  if (isPreviewDeployment()) return 'preview'
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token ? 'ok' : 'no-session'
}

// 自分のいいねを指定の状態にする(トグルではない。連打・再送しても結果は同じ)。{ status: 'ok', count, liked } | { status: 'error' }
export async function setAnnouncementLike(announcementId, liked) {
  if (!ANNOUNCEMENT_LIKES_ENABLED || isPreviewDeployment()) return { status: 'error' }
  const { data, error } = await supabase.rpc('set_announcement_like', { p_announcement_id: announcementId, p_liked: liked })
  if (error) {
    console.error('いいねの保存に失敗しました', error.code ?? '', error.status ?? '')
    return { status: 'error' }
  }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) return { status: 'error' }
  return { status: 'ok', count: Number(row.like_count) || 0, liked: !!row.liked }
}
