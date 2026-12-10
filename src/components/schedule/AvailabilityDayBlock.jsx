import { Check } from 'lucide-react'
import { formatHourRange, maskRanges } from '@/lib/schedule'
import { DAY_ANSWERS, dayAnswerOf } from '@/lib/availabilityAnswers'
import { parseLocalDate } from '@/lib/dates'
import { cn } from '@/lib/utils'

const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']

// 日付ごとの参加可能時間の回答(共有リンクの、カレンダーで表示しない日)。出欠のブロック(ScheduleEventCard + AttendanceButtons)と同じ見た目。
// 回答の種類と値は lib/availabilityAnswers.js
export function AvailabilityDayBlock({ date, mask, undecided, disabled = false, onAnswer, onDetail }) {
  const d = parseLocalDate(date)
  const active = dayAnswerOf(mask, undecided)
  const detailText = active === 'detail' ? maskRanges(mask).map(formatHourRange).join('、') : ''
  return (
    <li data-testid="availability-day" data-date={date} data-answer={active ?? ''}>
      <div className={cn('flex w-full flex-col gap-2 rounded-2xl border bg-card p-3 text-left shadow-xs', disabled && 'opacity-60')}>
        <div className="flex items-center gap-3">
          <span className="flex w-12 shrink-0 flex-col items-center rounded-xl bg-emerald-600 py-1.5 text-white">
            <span className="text-[10px] font-bold leading-none">{DAY_LABELS[d.getDay()]}</span>
            <span className="font-heading text-lg leading-none tabular-nums">{d.getDate()}</span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-heading text-[10px] tracking-[0.2em] text-muted-foreground">AVAILABILITY</span>
            <span className="block font-bold tabular-nums">
              {d.getMonth() + 1}/{d.getDate()}({DAY_LABELS[d.getDay()]}) 参加可能時間
            </span>
            <span className="block truncate text-xs text-muted-foreground" data-testid="availability-day-status">
              {active ? (active === 'detail' ? detailText : DAY_ANSWERS.find((a) => a.key === active).label) : '未回答'}
            </span>
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {DAY_ANSWERS.map((a) => {
            const on = active === a.key
            return (
              <button
                key={a.key}
                type="button"
                disabled={disabled}
                aria-pressed={a.key === 'detail' ? undefined : on}
                aria-label={`${date} ${a.label}`}
                data-answer={a.key}
                onClick={() => {
                  if (a.key === 'detail') onDetail()
                  // 選択中の回答をもう一度押すと未回答に戻す(出欠のボタンと同じ)
                  else if (on) onAnswer(null, false)
                  else onAnswer(a.mask, a.key === 'undecided')
                }}
                className={cn(
                  'press relative flex h-14 flex-col items-center justify-center rounded-2xl border-2 px-1 text-center font-bold leading-tight transition-colors',
                  on ? a.on : 'bg-background text-foreground hover:bg-muted',
                  on && 'shadow-md ring-2 ring-offset-2 ring-offset-background ring-foreground/30'
                )}
              >
                {on && <Check className="pointer-events-none absolute top-1 right-1 size-3.5" strokeWidth={3} />}
                <span className="pointer-events-none text-xs">{a.label}</span>
                {a.sub && <span className={cn('pointer-events-none mt-0.5 text-[10px] tabular-nums', on ? 'opacity-90' : 'text-muted-foreground')}>{a.sub}</span>}
              </button>
            )
          })}
        </div>
      </div>
    </li>
  )
}
