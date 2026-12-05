import { useEffect, useState } from 'react'
import { detectScheduleBackend } from '@/lib/scheduleApi'

// 'supabase' | 'demo' | null(判定中)
export function useScheduleBackend() {
  const [backend, setBackend] = useState(null)
  useEffect(() => {
    let cancelled = false
    detectScheduleBackend().then((b) => !cancelled && setBackend(b))
    return () => {
      cancelled = true
    }
  }, [])
  return backend
}
