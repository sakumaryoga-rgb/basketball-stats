import { isAuthApiError, isAuthRetryableFetchError } from '@supabase/supabase-js'
import { supabase } from '@/supabaseClient'

// チームへの参加・作成の直前に呼ぶ「有効なログイン状態(匿名ユーザー)の確保」。
// 匿名ユーザーはアプリを開いただけでは作らず、参加・作成を実行するときにだけ作る(不要な匿名ユーザーを増やさない)。
//
// Reactのstateに残っているセッションは使わない。Supabaseのクライアントは、アクセストークンの期限切れ後に
// 更新(リフレッシュ)に失敗すると、そのリクエストをログインなし(公開キーのみ)で送る。そのままRPCを呼ぶと
// DB側の auth.uid() が NULL になり、team_members.user_id のNOT NULL制約違反になる。
// そのため、呼び出しの直前にクライアント自身のセッションを確かめ、サーバーで本人を確認できた場合だけ user_id を返す。
//   ・有効なセッションがある: そのユーザーを再利用する(新しい匿名ユーザーは作らない)
//   ・セッションがない、またはサーバーで無効と判定された: 匿名サインインし、完了とuser_idを確かめる
//   ・通信エラー等で判定できない: 匿名ユーザーを作らずにエラーにする(既存の所属を失わないため)
// 同時に呼ばれても匿名サインインは1回だけにする(実行中の処理を共有する)。
const NETWORK_MESSAGE = '通信できませんでした。電波の良いところでもう一度お試しください'
const FAILED_MESSAGE = 'ログインの準備ができませんでした。時間をおいてもう一度お試しください'

let pending = null

export function ensureAuthUser() {
  if (!pending) {
    pending = resolveAuthUser().finally(() => {
      pending = null
    })
  }
  return pending
}

async function resolveAuthUser() {
  const { data, error } = await supabase.auth.getSession()
  // 更新トークンが無効と判定された(セッションが失効した)場合だけ作り直しへ進む。それ以外の失敗では作り直さない
  if (error && !(isAuthApiError(error) && [400, 401, 403, 404].includes(error.status))) {
    throw new Error(isAuthRetryableFetchError(error) ? NETWORK_MESSAGE : FAILED_MESSAGE)
  }

  const session = data?.session
  if (session?.access_token && session.user?.id) {
    // 端末に保存されたセッションが、サーバー側でも有効か(ユーザーが削除されていないか等)を確かめる
    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (!userError) {
      if (userData?.user?.id === session.user.id) return session.user.id
      throw new Error(FAILED_MESSAGE)
    }
    if (!isAuthApiError(userError)) throw new Error(NETWORK_MESSAGE)
    // サーバーの一時的な障害(5xx等)では作り直さない(作り直すと、この端末の既存の所属を失うため)
    if (![401, 403, 404].includes(userError.status)) throw new Error(FAILED_MESSAGE)
    // サーバーで無効と判定されたセッションは、この端末からだけ破棄して作り直す
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
  }

  const { data: anonData, error: anonError } = await supabase.auth.signInAnonymously()
  if (anonError) {
    console.error('匿名サインインに失敗しました', anonError.status ?? '', anonError.code ?? '')
    throw new Error(isAuthRetryableFetchError(anonError) ? NETWORK_MESSAGE : FAILED_MESSAGE)
  }
  const userId = anonData?.user?.id
  if (!anonData?.session?.access_token || !userId) throw new Error(FAILED_MESSAGE)

  // 以降のRPCが、いま作成したセッションで送られることを確かめる
  const { data: check } = await supabase.auth.getSession()
  if (check?.session?.user?.id !== userId) throw new Error(FAILED_MESSAGE)
  return userId
}
