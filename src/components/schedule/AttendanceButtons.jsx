import { Check } from 'lucide-react'
import { RESPONSES } from '@/components/schedule/responses'
import { cn } from '@/lib/utils'

// 出欠の回答ボタン(○ 参加 / △ 未定 / × 不参加)。選択中のボタンをもう一度押すと回答を取り消す。
// 日時・場所の変更前の回答(stale)は、選択を薄く表示して回答し直しを促す。
// SCHEDULEの出欠入力画面(EventSheet)とスケジュール共有リンクの画面で共通に使う
export function AttendanceButtons({ member, response, stale, onRespond, size = 'lg' }) {
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {RESPONSES.map((r) => {
          const active = response === r.key
          return (
            <button
              key={r.key}
              type="button"
              aria-pressed={active && !stale}
              aria-label={`${member.name}: ${r.label}`}
              onClick={() => onRespond(active && !stale ? null : r.key)}
              className={cn(
                'press relative flex flex-col items-center justify-center rounded-2xl border-2 font-bold transition-colors',
                size === 'lg' ? 'h-16' : 'h-12',
                active ? r.on : 'bg-background text-foreground hover:bg-muted',
                active && stale && 'border-dashed opacity-70',
                active && !stale && 'shadow-md ring-2 ring-offset-2 ring-offset-background ring-foreground/30'
              )}
            >
              {active && !stale && <Check className="pointer-events-none absolute top-1 right-1 size-3.5" strokeWidth={3} />}
              <span className={cn('pointer-events-none leading-none', size === 'lg' ? 'text-2xl' : 'text-xl')}>{r.mark}</span>
              <span className={cn('pointer-events-none text-xs', size === 'lg' ? 'mt-1' : 'mt-0.5')}>{r.label}</span>
            </button>
          )
        })}
      </div>
      {stale && <p className="rounded-lg bg-amber-100 px-2 py-1.5 text-[11px] font-bold text-amber-900">開催日時・場所の変更前の回答です。回答し直してください</p>}
    </>
  )
}
