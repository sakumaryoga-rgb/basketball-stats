import { useCallback, useEffect, useState } from 'react'
import { detectScheduleBackend } from '@/lib/scheduleApi'

// 'supabase' | 'demo' | 'missing' | 'error' | null(判定中)。retry()で判定し直す
export function useScheduleBackend() {
  const [backend, setBackend] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let cancelled = false
    detectScheduleBackend({ retry: attempt > 0 }).then((b) => !cancelled && setBackend(b))
    return () => {
      cancelled = true
    }
  }, [attempt])
  const retry = useCallback(() => {
    setBackend(null)
    setAttempt((n) => n + 1)
  }, [])
  return { backend, retry }
}
