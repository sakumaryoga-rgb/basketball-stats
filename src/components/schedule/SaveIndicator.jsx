import { Check, CloudOff, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

// 参加可能時間の保存状態(保存中・保存済み・保存できなかった=タップで再試行)。SCHEDULEと共有リンクの画面で共通に使う
export function SaveIndicator({ state, message, onRetry }) {
  if (state === 'error') {
    return (
      <button type="button" onClick={onRetry} className="press flex shrink-0 items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-left text-[11px] font-bold leading-tight text-destructive">
        <CloudOff className="size-3.5 shrink-0" />
        <span>
          {message || '保存できませんでした'}
          <br />
          タップで再試行
        </span>
      </button>
    )
  }
  const saving = state === 'saving' || state === 'dirty'
  return (
    <span className={cn('flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold', saving ? 'bg-muted text-muted-foreground' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400')}>
      {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
      {saving ? '保存中...' : '保存済み'}
    </span>
  )
}
