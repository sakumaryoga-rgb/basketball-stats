import { useEffect, useRef } from 'react'
import { supabase } from '@/supabaseClient'
import { sanitizeMessage, sanitizeStack } from '@/lib/sanitizeErrorText'
import { normalizeLogPath } from '@/lib/logPath'
import { isPreviewDeployment } from '@/lib/deployEnv'

// window.onerror/onunhandledrejectionへの直接代入は既存のハンドラを上書きしてしまうため、
// addEventListener/removeEventListenerを使う。個人情報・秘密情報は保存しない
// (message/stack/pathのみ。message/stack は sanitizeErrorText で伏せ、path は画面の種別だけにする(招待URLのトークンを残さない))。
// Preview は本番DBにつながるため記録しない(ブラウザのコンソールには従来どおり表示される)。
export function useErrorTracking(userId) {
  const userIdRef = useRef(userId)

  useEffect(() => {
    userIdRef.current = userId
  }, [userId])

  useEffect(() => {
    function report(message, stack) {
      const uid = userIdRef.current
      if (!uid) return
      const row = {
        user_id: uid,
        path: normalizeLogPath(window.location.pathname),
        message: sanitizeMessage(message),
        stack: sanitizeStack(stack),
      }
      if (isPreviewDeployment()) {
        console.debug('[preview] client_errors は記録しません', row.path, row.message)
        return
      }
      supabase
        .from('client_errors')
        .insert(row)
        .then(({ error }) => {
          if (error) console.error('エラーの記録に失敗しました', error)
        })
    }

    function handleError(event) {
      report(event.message || String(event.error), event.error?.stack)
    }

    function handleRejection(event) {
      const reason = event.reason
      // DB(PostgREST)のエラーは、コードと本文だけを送る(details・hint などの生の応答・入力値は送らない)
      const dbCode = reason && typeof reason === 'object' && 'code' in reason && ('details' in reason || 'hint' in reason) ? reason.code : null
      const message = reason?.message || String(reason)
      report(dbCode ? `[DB ${dbCode}] ${message}` : message, reason?.stack)
    }

    window.addEventListener('error', handleError)
    window.addEventListener('unhandledrejection', handleRejection)
    return () => {
      window.removeEventListener('error', handleError)
      window.removeEventListener('unhandledrejection', handleRejection)
    }
  }, [])
}
