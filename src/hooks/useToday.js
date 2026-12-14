import { useEffect, useState } from 'react'
import { todayStr } from '@/lib/schedule'

// 今日の日付('YYYY-MM-DD'。todayStr と同じ端末の日付)。画面を開いたまま日付が変わったときも更新する
// (1分ごとと、アプリに戻ってきたときに確かめる。日付が同じなら再描画しない)
export function useToday() {
  const [today, setToday] = useState(todayStr)
  useEffect(() => {
    const update = () => setToday(todayStr())
    const t = setInterval(update, 60_000)
    const onVisible = () => document.visibilityState === 'visible' && update()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return today
}
