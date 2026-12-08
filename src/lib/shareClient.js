import { createClient } from '@supabase/supabase-js'

// スケジュール共有リンク(/s#トークン)専用のSupabaseクライアント。
// ログイン状態を一切持たない(端末のセッションを読まない・保存しない・更新しない)ため、常に anon ロールで
// 共有用の関数(get_shared_schedule / save_shared_*)だけを呼ぶ。匿名ユーザーの作成やチームへの参加は起きない
let client = null

export function shareClient() {
  if (!client) {
    client = createClient(import.meta.env.VITE_SUPABASE_URL || 'https://placeholder.supabase.co', import.meta.env.VITE_SUPABASE_ANON_KEY || 'placeholder-anon-key', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'sb-schedule-share-none' },
    })
  }
  return client
}
