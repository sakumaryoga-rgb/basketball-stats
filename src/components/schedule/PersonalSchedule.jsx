import { ChevronLeft, ChevronRight, MapPin, UserRound } from 'lucide-react'
import { cycleAllDay, formatEventTime, setBlock, toggleBlock } from '@/lib/schedule'
import { parseLocalDate } from '@/lib/dates'
import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { WeekGrid } from '@/components/schedule/WeekGrid'
import { MemberPickerSheet } from '@/components/schedule/MemberPickerSheet'
import { DayAvailabilitySheet } from '@/components/schedule/DayAvailabilitySheet'
import { DiscardDialog } from '@/components/schedule/ScheduleDialogs'
import { Button } from '@/components/ui/button'
import { positionColor } from '@/lib/positionStyle'
import { cn } from '@/lib/utils'

// 個人のスケジュール調整の画面部品(通常のSCHEDULEとスケジュール共有リンクで共通)。状態と処理は usePersonalSchedule(hooks)。
// 通常のSCHEDULEの画面をマスターとし、見た目・操作をここにまとめる(共有リンク側に別の部品を作らない)

const DAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']

// 入力する選手(WHO ARE YOU? で選んだ選手)の表示と変更
export function MemberSelectCard({ member, onPick, testId }) {
  return (
    <div className="flex items-center gap-2 rounded-2xl border bg-card px-3 py-2 shadow-xs">
      <button type="button" onClick={onPick} className="press flex min-w-0 flex-1 items-center gap-3 text-left">
        {member ? (
          <PlayerIcon player={member} color={positionColor(member.position)} className="size-9" />
        ) : (
          <span className="flex size-9 items-center justify-center rounded-full bg-muted">
            <UserRound className="size-4 text-muted-foreground" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-bold text-muted-foreground">
            入力するメンバー <span className="text-primary">変更</span>
          </span>
          <span className="block truncate font-bold" data-testid={testId}>
            {member ? `${member.number != null ? `#${member.number} ` : ''}${member.name}` : 'タップして選択'}
          </span>
        </span>
      </button>
    </div>
  )
}

// 週の切り替え(前の週・次の週・今週)。onToday を省略すると「今週」は出さない
export function WeekNav({ label, onPrev, onNext, prevDisabled = false, nextDisabled = false, onToday, todayDisabled = false }) {
  return (
    <div className="flex items-center gap-1">
      <Button variant="outline" size="icon-sm" aria-label="前の週" disabled={prevDisabled} onClick={onPrev}>
        <ChevronLeft className="size-4" />
      </Button>
      <p className="min-w-0 flex-1 truncate text-center text-sm font-bold tabular-nums">{label}</p>
      <Button variant="outline" size="icon-sm" aria-label="次の週" disabled={nextDisabled} onClick={onNext}>
        <ChevronRight className="size-4" />
      </Button>
      {onToday && (
        <Button variant="ghost" size="sm" disabled={todayDisabled} onClick={onToday} className="px-2 text-xs">
          今週
        </Button>
      )}
    </div>
  )
}

// 予定(練習・公式戦)のカード。onClick があればカード全体を押せる。meta: 時刻・場所の下に出す内容、trailing: 右端、children: カードの下部
export function ScheduleEventCard({ event, onClick, meta, trailing, children, id, testId, dateInTime = false }) {
  const d = parseLocalDate(event.game_date)
  const body = (
    <div className="flex items-center gap-3">
      <span className={cn('flex w-12 shrink-0 flex-col items-center rounded-xl py-1.5', event.kind === 'official' || event.kind === 'tournament' ? 'bg-secondary text-secondary-foreground' : 'bg-primary text-white')}>
        <span className="text-[10px] font-bold leading-none">{DAY_LABELS[d.getDay()]}</span>
        <span className="font-heading text-lg leading-none tabular-nums">{d.getDate()}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-heading text-[10px] tracking-[0.2em] text-muted-foreground">
          {event.kind === 'tournament' ? `TOURNAMENT${event.name ? ` ・ ${event.name}` : ''}` : event.kind === 'official' ? `GAME${event.opponent_name ? ` ・ vs ${event.opponent_name}` : ''}` : 'PRACTICE'}
        </span>
        <span className="block truncate font-bold tabular-nums">
          {dateInTime && `${d.getMonth() + 1}/${d.getDate()} `}
          {formatEventTime(event)}
        </span>
        <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
          <MapPin className="size-3 shrink-0" />
          {event.location || '場所未定'}
        </span>
        {meta}
      </span>
      {trailing}
    </div>
  )
  const frame = 'flex w-full flex-col gap-2 rounded-2xl border bg-card p-3 text-left shadow-xs'
  return (
    <li id={id} data-testid={testId}>
      {onClick ? (
        <button type="button" onClick={onClick} className={cn('press hover:shadow-md', frame)}>
          {body}
          {children}
        </button>
      ) : (
        <div className={frame}>
          {body}
          {children}
        </div>
      )}
    </li>
  )
}

// 個人の参加可能時間の週間グリッド(タップ・なぞる操作・終日ボタン・日付の見出しから1日分の入力)
// onDayChoice(date): 指定すると、終日ボタンはタップごとの切り替え(未回答 → 終日OK → 終日NG)ではなく、回答を選ぶ画面を開く(共有リンクのカレンダー形式)
export function PersonalScheduleGrid({ ctl, dates, today, focusDate = null, events, editableDates, onEventClick, onDayChoice = null }) {
  return (
    <WeekGrid
      dates={dates}
      mode="me"
      today={today}
      focusDate={focusDate}
      memberMasks={ctl.masksFor(dates)}
      countsByDate={EMPTY}
      allDayCountByDate={EMPTY}
      rosterSize={0}
      events={events}
      editableDates={editableDates}
      onToggleBlock={(date, block) => ctl.editDay(date, (cur) => toggleBlock(cur, block))}
      onPaintBlock={(date, block, on) => ctl.editDay(date, (cur) => setBlock(cur, block, on))}
      onSelectCell={() => {}}
      onDayAllDay={onDayChoice ?? ((date) => ctl.editDay(date, cycleAllDay))}
      allDayChoice={!!onDayChoice}
      onDayHeader={(date) => ctl.isEditableDate(date) && ctl.setDayMenu(date)}
      onEventClick={onEventClick}
    />
  )
}
const EMPTY = new Map()

// 選手の選択(WHO ARE YOU?)・未提出の変更の確認(選手の切り替え・画面の移動)・1日分の入力画面
export function PersonalScheduleDialogs({ ctl, onDiscarded }) {
  const { draft, leave } = ctl
  return (
    <>
      <MemberPickerSheet
        open={ctl.pickerOpen}
        onOpenChange={ctl.setPickerOpen}
        roster={ctl.roster}
        selectedId={ctl.member?.id}
        onSelect={(id) => ctl.requestMember(id)}
      />
      <DiscardDialog
        open={!!ctl.pendingMemberId}
        what="別の選手に切り替える"
        confirmLabel="破棄して切り替える"
        onCancel={() => ctl.setPendingMemberId(null)}
        onDiscard={() => {
          draft.discard()
          ctl.selectMember(ctl.pendingMemberId)
          ctl.setPendingMemberId(null)
          ctl.setSubmitError('')
          onDiscarded?.()
        }}
      />
      <DiscardDialog
        open={!!leave.pendingHref}
        what="このページを離れる"
        confirmLabel="破棄して移動する"
        onCancel={leave.clear}
        onDiscard={() => {
          const href = leave.pendingHref
          draft.discard()
          leave.clear()
          // 変更を破棄してから移動する(確認の対象から外れた後に移動する)
          setTimeout(() => ctl.navigate(href), 0)
        }}
      />
      <DayAvailabilitySheet
        date={ctl.dayMenu}
        member={ctl.member}
        mask={ctl.dayMenu ? ctl.maskOf(ctl.dayMenu) : null}
        onOpenChange={(next) => !next && ctl.setDayMenu(null)}
        onConfirm={(mask) => {
          // 確定: 入力中の状態に入れて閉じる(保存は「スケジュールを提出する」)
          ctl.editDay(ctl.dayMenu, () => mask)
          ctl.setDayMenu(null)
        }}
        onPickMember={() => {
          ctl.setDayMenu(null)
          ctl.setPickerOpen(true)
        }}
      />
    </>
  )
}
