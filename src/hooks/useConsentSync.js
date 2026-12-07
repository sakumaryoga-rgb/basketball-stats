import { useEffect } from 'react'
import { syncPendingConsents } from '@/lib/consent'

// サーバーへの記録が済んでいない同意(通信の失敗など)を、起動時・通信の復旧時・画面に戻ったときに記録し直す
export function useConsentSync(userId) {
  useEffect(() => {
    if (!userId) return
    const sync = () => syncPendingConsents(userId)
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync()
    }
    sync()
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId])
}
