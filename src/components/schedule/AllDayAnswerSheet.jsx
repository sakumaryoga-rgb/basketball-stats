import { Check, Clock, ListChecks } from 'lucide-react'
import { GameSetupSheet, SetupSection } from '@/components/fun/GameSetupSheet'
import { DAY_STATUS, dayStatus, formatHourRange, maskRanges } from '@/lib/schedule'
import { ALL_DAY_CHOICES, allDayChoiceOf } from '@/lib/availabilityAnswers'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'

// 共有リンクのカレンダー形式で、日付の終日ボタンを押したときの回答の選択(タップごとの切り替えではなく、回答の状態を直接選ぶ)。
// 選択肢と値は lib/availabilityAnswers.js の ALL_DAY_CHOICES。
// 選ぶと親の画面の入力中の状態に渡して閉じる(サーバーへの保存は「スケジュールを提出する」で行う)。
// 時間帯の指定は、従来どおりグリッドのセルのタップ・なぞる操作と、ここから開く1日分の入力画面(時間帯を指定する)で行う
function currentText(mask) {
  const st = dayStatus(mask)
  if (st === DAY_STATUS.allDay) return '全日OK'
  if (st === DAY_STATUS.undecided) return '未定'
  if (st === DAY_STATUS.unavailable) return '終日NG'
  if (st === DAY_STATUS.unset) return '未回答'
  return maskRanges(mask).map(formatHourRange).join('、')
}

export function AllDayAnswerSheet({ date, mask, onOpenChange, onChoose, onDetail }) {
  const active = date ? allDayChoiceOf(mask) : null
  return (
    <GameSetupSheet open={!!date} onOpenChange={onOpenChange} eyebrow="AVAILABILITY" title={date ? formatDate(date) : ''} onSubmit={(e) => e.preventDefault()}>
      <SetupSection icon={ListChecks} title="ANSWER" sub={`現在の回答: ${date ? currentText(mask) : ''}`}>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="この日の回答" data-testid="allday-choices">
          {ALL_DAY_CHOICES.map((c) => {
            const on = active === c.key
            return (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={on}
                data-choice={c.key}
                onClick={() => onChoose(c.mask)}
                className={cn(
                  'press relative flex h-14 flex-col items-center justify-center rounded-2xl border-2 px-1 text-center font-bold leading-tight transition-colors',
                  on ? c.on : 'bg-background text-foreground hover:bg-muted',
                  on && 'shadow-md ring-2 ring-offset-2 ring-offset-background ring-foreground/30'
                )}
              >
                {on && <Check className="pointer-events-none absolute top-1 right-1 size-3.5" strokeWidth={3} />}
                <span className="pointer-events-none text-sm">{c.label}</span>
                {c.sub && <span className={cn('pointer-events-none mt-0.5 text-[10px]', on ? 'opacity-90' : 'text-muted-foreground')}>{c.sub}</span>}
              </button>
            )
          })}
        </div>
      </SetupSection>
      <SetupSection icon={Clock} title="TIME" sub="一部の時間帯だけ参加できる場合">
        <button
          type="button"
          onClick={onDetail}
          className={cn(
            'press flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl border-2 text-sm font-bold',
            active === null ? 'border-sky-600 bg-sky-500 text-white' : 'bg-background hover:bg-muted'
          )}
          data-testid="allday-detail"
        >
          <Clock className="size-4" />
          時間帯を指定する
        </button>
      </SetupSection>
    </GameSetupSheet>
  )
}
