import { useEffect, useState } from 'react'
import { supabase } from '@/supabaseClient'

// 端末に保存されたログイン状態(匿名セッション)を読み込む。
// アプリを開いただけでは匿名ユーザーを作らない(セッションがなければ null のまま)。
// 匿名ユーザーは、チームへの参加・作成を実行するときに ensureAuthUser(lib/authSession.js)で作る。
export function useSession() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) setSession(data.session ?? null)
      })
      .catch((err) => console.error('ログイン状態の読み込みに失敗しました', err))
      .finally(() => {
        if (active) setLoading(false)
      })

    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession)
    })

    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [])

  return { session, loading }
}
