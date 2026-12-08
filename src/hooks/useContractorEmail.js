import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/supabaseClient'

// 契約者(有料機能を申し込む人)のメールアドレスの確認状態。
// 匿名ユーザーにメールアドレスを登録し、確認メールのリンクを開くと確認済みになる(同じユーザーのまま。チームの所属も変わらない)。
// 確認後に画面へ戻ったときに分かるよう、表示時・アプリへの復帰時にセッションを更新して取り直す
export function useContractorEmail() {
  const [state, setState] = useState({ loaded: false, email: null, verified: false, pendingEmail: null })

  const refresh = useCallback(async () => {
    await supabase.auth.refreshSession().catch(() => {})
    const { data } = await supabase.auth.getUser()
    const user = data?.user
    setState({
      loaded: true,
      email: user?.email ?? null,
      verified: !!(user?.email && user?.email_confirmed_at),
      pendingEmail: user?.new_email ?? (user?.email && !user?.email_confirmed_at ? user.email : null),
    })
  }, [])

  useEffect(() => {
    refresh()
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [refresh])

  // 確認メールを送る。確認後は redirectPath に戻ってくる
  async function sendVerification(email, redirectPath) {
    const { error } = await supabase.auth.updateUser(
      { email: email.trim() },
      { emailRedirectTo: `${window.location.origin}${redirectPath}` }
    )
    if (error) throw new Error(error.message)
    await refresh()
  }

  return { ...state, refresh, sendVerification }
}
