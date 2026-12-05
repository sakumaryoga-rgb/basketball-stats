import { Check, Clock, UserRound } from 'lucide-react'
import { GameSetupSheet, SetupSection } from '@/components/fun/GameSetupSheet'
import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { BLOCKS, DAY_STATUS, FULL_MASK, blockState, dayStatus, formatBlock, formatHourRange, maskRanges, toggleBlock } from '@/lib/schedule'
import { formatDate } from '@/lib/format'
import { positionColor } from '@/lib/positionStyle'
import { cn } from '@/lib/utils'

function statusText(mask) {
  const st = dayStatus(mask)
  if (st === DAY_STATUS.unset) return '未入力'
  if (st === DAY_STATUS.unavailable) return '終日参加不可'
  if (st === DAY_STATUS.allDay) return '終日参加可能'
  return maskRanges(mask).map(formatHourRange).join('、')
}

// 1日分の参加可能時間の入力(選択中のメンバーの分だけを表示する。他のメンバーの入力状況は出さない)。
// 2時間ごとのブロックをタップして選択・解除し、終日参加可能・参加不可・クリアもここでまとめて設定できる
export function DayAvailabilitySheet({ date, member, mask, onOpenChange, onChange, onPickMember, saveIndicator }) {
  if (!date) return null
  const status = dayStatus(mask)
  return (
    <GameSetupSheet
      open={!!date}
      onOpenChange={onOpenChange}
      eyebrow="AVAILABILITY"
      title={formatDate(date)}
      description="参加できる時間帯をタップして選んでください(もう一度タップで解除)。入力はすぐに保存されます"
      onSubmit={(e) => e.preventDefault()}
    >
      <SetupSection icon={UserRound} title="MEMBER" sub="このメンバーの参加できる時間を入力します">
        <div className="flex items-center gap-3 rounded-2xl border-2 border-secondary bg-secondary/5 px-3 py-2">
          {member ? (
            <PlayerIcon player={member} color={positionColor(member.position)} className="size-10" />
          ) : (
            <span className="flex size-10 items-center justify-center rounded-full bg-muted">
              <UserRound className="size-5 text-muted-foreground" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-[10px] font-bold text-muted-foreground">入力中のメンバー</span>
            <span className="block truncate text-base font-bold" data-testid="day-sheet-member">
              {member ? `${member.number != null ? `#${member.number} ` : ''}${member.name}` : '未選択'}
            </span>
          </span>
          <button type="button" onClick={onPickMember} className="press rounded-full border bg-background px-3 py-1.5 text-xs font-bold">
            変更
          </button>
        </div>
        {member && saveIndicator}
      </SetupSection>

      {member && (
        <SetupSection icon={Clock} title="TIME" sub={`現在: ${statusText(mask)}`}>
          <div className="grid grid-cols-3 gap-1.5">
            {BLOCKS.map((b) => {
              const state = blockState(mask, b)
              return (
                <button
                  key={b}
                  type="button"
                  aria-pressed={state === 'full'}
                  aria-label={`${formatBlock(b)} ${state === 'full' ? '参加可能' : state === 'partial' ? '一部参加可能' : '未選択'}`}
                  onClick={() => onChange(toggleBlock(mask ?? null, b))}
                  className={cn(
                    'press flex h-12 flex-col items-center justify-center rounded-xl border-2 text-xs font-bold tabular-nums transition-colors',
                    state === 'full' && 'border-emerald-600 bg-emerald-500 text-white',
                    state === 'partial' && 'border-emerald-500 border-dashed bg-emerald-500/20 text-emerald-900 dark:text-emerald-100',
                    state === 'none' && 'bg-background text-foreground'
                  )}
                >
                  <span className="flex items-center gap-0.5">
                    {state === 'full' && <Check className="size-3" strokeWidth={3} />}
                    {formatBlock(b)}
                  </span>
                  {state === 'partial' && <span className="text-[9px] leading-none">一部(1時間)</span>}
                </button>
              )
            })}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { label: '終日OK', value: FULL_MASK, active: status === DAY_STATUS.allDay, cls: 'bg-emerald-600 text-white border-emerald-600' },
              { label: '終日NG', value: 0, active: status === DAY_STATUS.unavailable, cls: 'bg-destructive text-white border-destructive' },
              { label: 'クリア', value: null, active: false, cls: '' },
            ].map((o) => (
              <button
                key={o.label}
                type="button"
                aria-pressed={o.active}
                onClick={() => onChange(o.value)}
                className={cn('press h-11 rounded-xl border-2 text-sm font-bold', o.active ? o.cls : 'bg-background')}
              >
                {o.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">「一部」は以前の1時間単位の入力です。タップすると2時間とも選択されます</p>
        </SetupSection>
      )}
    </GameSetupSheet>
  )
}
