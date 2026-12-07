import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarClock, ChevronDown, ChevronRight, MapPin, Share2, UserRound, Users, Vote } from 'lucide-react'
import { GameSetupSheet, SetupSection } from '@/components/fun/GameSetupSheet'
import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { positionColor } from '@/lib/positionStyle'
import { formatDate } from '@/lib/format'
import { attendanceSummary, availableForEvent, eventTypeLabel, formatEventTime } from '@/lib/schedule'
import { cn } from '@/lib/utils'
import { RESPONSES } from '@/components/schedule/responses'
import { AttendanceButtons } from '@/components/schedule/AttendanceButtons'
import { AttendanceNoteSlot } from '@/components/schedule/AttendanceNote'
import { SubmitBar } from '@/components/schedule/SubmitBar'


function MemberChips({ players, previous }) {
  if (players.length === 0) return <p className="text-xs text-muted-foreground">なし</p>
  return (
    <ul className="flex flex-wrap gap-1.5">
      {players.map((p) => (
        <li key={p.id} className="flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-2.5 pl-0.5">
          <PlayerIcon player={p} color={positionColor(p.position)} className="size-6" />
          <span className="max-w-[7rem] truncate text-xs font-bold">{p.name}</span>
          {previous?.has(p.id) && (
            <span className="rounded bg-amber-100 px-1 text-[9px] font-bold text-amber-800">
              変更前 {RESPONSES.find((r) => r.key === previous.get(p.id))?.mark}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

// 練習予定の詳細。入力するメンバーを画面内で選び、そのメンバーとして○△×で出欠を回答し、予定ごとの回答状況を確認する。
// 入力するメンバーは、この画面を開いたときは端末で選んでいるメンバー。画面内で切り替えても端末の設定は変えない。
// 回答のボタンは常に「表示中のメンバー」の分だけを保存する(切り替えたら、そのメンバーの登録済みの回答を表示する)。
// 出欠は参加可能時間帯とは別のデータで、試合の参加者・STARTING FIVE・シューティングの記録対象には影響しない
// 出欠を入力するのは、画面で選んでいる選手(member)だけ。別の選手にするときは onSwitchMember(画面の「WHO ARE YOU?」)で切り替える。
// 回答は画面の中だけに持ち、画面の「スケジュールを提出する」で保存する(unsubmitted: この予定に未提出の回答がある)
// note: 選んだ選手のメモの欄(usePersonalSchedule の noteField)。入力欄 { value, onChange }、メモの保存の停止中は
//       読み取り専用 { value, readOnly }。メモを使えない予定・環境、停止中で保存済みのメモがないときは null(何も出さない)
// answer: 練習・大会の画面からの出欠の回答({ dirtyCount, submitting, error, onSubmit })。指定すると、ATTENDANCE(回答とメモ)だけを表示し、
//   画面の下に「出欠状況を回答する」(SubmitBar)を出す。参加状況・日時・場所は回答元の画面に表示されているため出さない
export function EventSheet({ event, onOpenChange, roster, masksByPlayer, responses, member: defaultMember, onRespond, onSwitchMember, unsubmitted, note, onShare, answer = null }) {
  const responderId = defaultMember?.id ?? null
  const [listOpen, setListOpen] = useState(false)
  if (!event) return null

  const member = roster.find((p) => p.id === responderId) ?? null
  const available = availableForEvent(roster, masksByPlayer, event)
  const { groups, previous } = attendanceSummary(roster, responses, event)
  const mine = member ? responses.get(member.id) : null
  const mineStale = !!member && previous.has(member.id)
  // メンバーごとの現在の回答(日時・場所の変更前の回答は「再確認」)
  const markOf = (p) => {
    if (previous.has(p.id)) return { mark: '?', label: '再確認', cls: 'border-dashed border-amber-500 text-amber-700' }
    const def = RESPONSES.find((r) => r.key === responses.get(p.id)?.response)
    return def ? { mark: def.mark, label: def.label, cls: def.on } : { mark: '−', label: '未回答', cls: 'border-dashed text-muted-foreground' }
  }

  return (
    <GameSetupSheet
      open={!!event}
      onOpenChange={onOpenChange}
      eyebrow={eventTypeLabel(event)}
      title={event.kind === 'tournament' ? (event.name || '大会') : event.kind === 'official' ? (event.opponent_name ? `公式戦 vs ${event.opponent_name}` : '公式戦') : '練習'}
      description={`${formatDate(event.game_date)} ・ ${formatEventTime(event)}${event.location ? ` ・ ${event.location}` : ''}`}
      onSubmit={(e) => e.preventDefault()}
    >
      <SetupSection icon={Vote} title="ATTENDANCE">
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setListOpen((v) => !v)}
            aria-expanded={listOpen}
            className="press flex items-center gap-3 rounded-2xl border-2 border-secondary bg-secondary/5 px-3 py-2 text-left"
          >
            {member ? (
              <PlayerIcon player={member} color={positionColor(member.position)} className="size-10" />
            ) : (
              <span className="flex size-10 items-center justify-center rounded-full bg-muted">
                <UserRound className="size-5 text-muted-foreground" />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-bold text-muted-foreground">出欠を入力中のメンバー</span>
              <span className="block truncate text-base font-bold" data-testid="event-sheet-member">
                {member ? `${member.number != null ? `#${member.number} ` : ''}${member.name}` : 'メンバーを選んでください'}
              </span>
            </span>
            {member && (
              <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full border-2 text-base font-bold', markOf(member).cls)} aria-label={`現在の回答: ${markOf(member).label}`}>
                {markOf(member).mark}
              </span>
            )}
            <span className="flex shrink-0 items-center gap-0.5 text-xs font-bold text-primary">
              切替
              <ChevronDown className={cn('size-4 transition-transform', listOpen && 'rotate-180')} />
            </span>
          </button>
          {listOpen && (
            <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-2xl border p-1" aria-label="出欠を入力するメンバー">
              {roster.length === 0 && <li className="p-2 text-xs text-muted-foreground">先にPLAYERSタブで選手を登録してください</li>}
              {roster.map((p) => {
                const m = markOf(p)
                const active = p.id === responderId
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setListOpen(false)
                        if (!active) onSwitchMember(p.id)
                      }}
                      className={cn('press flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left', active ? 'bg-secondary text-secondary-foreground' : 'hover:bg-muted')}
                    >
                      <PlayerIcon player={p} color={positionColor(p.position)} className="size-7" />
                      <span className="min-w-0 flex-1 truncate text-sm font-bold">
                        {p.number != null ? `#${p.number} ` : ''}
                        {p.name}
                      </span>
                      <span className={cn('flex h-6 min-w-6 items-center justify-center rounded-full border-2 px-1 text-xs font-bold', m.cls)}>{m.mark}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        {member && (
          <>
            <AttendanceButtons member={member} response={mine?.response} stale={mineStale} onRespond={(response) => onRespond(event, member.id, response)} />
            <AttendanceNoteSlot note={note} stale={mineStale} />
            {unsubmitted && (
              <p className="rounded-lg bg-amber-100 px-2 py-1.5 text-xs font-bold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" data-testid="event-unsubmitted">
                未提出です。画面下の「{answer ? '出欠状況を回答する' : 'スケジュールを提出する'}」で保存されます
              </p>
            )}
          </>
        )}
      </SetupSection>

      {answer && member && (
        <SubmitBar
          dirtyCount={answer.dirtyCount}
          submitting={answer.submitting}
          error={answer.error}
          onSubmit={answer.onSubmit}
          label="出欠状況を回答する"
          submittingLabel="回答しています..."
          testId="answer-submit-bar"
        />
      )}

      {!answer && (
      <>
      <SetupSection icon={Users} title="RESPONSES" sub={`参加可能 ${available.length}人`}>
        <div className={cn('grid gap-1.5 text-center', groups.stale.length > 0 ? 'grid-cols-5' : 'grid-cols-4')}>
          {[
            ...RESPONSES.map((r) => ({ key: r.key, label: `${r.mark} ${r.label}` })),
            { key: 'none', label: '未回答' },
            ...(groups.stale.length > 0 ? [{ key: 'stale', label: '再確認' }] : []),
          ].map((g) => (
            <div key={g.key} className="rounded-xl bg-muted py-1.5">
              <p className="font-heading text-xl leading-none tabular-nums">{groups[g.key].length}</p>
              <p className="mt-0.5 text-[10px] font-bold text-muted-foreground">{g.label}</p>
            </div>
          ))}
        </div>
        {RESPONSES.map((r) => (
          <div key={r.key} className="flex flex-col gap-1">
            <p className="text-xs font-bold">
              {r.mark} {r.label}
            </p>
            <MemberChips players={groups[r.key]} />
          </div>
        ))}
        <div className="flex flex-col gap-1">
          <p className="text-xs font-bold text-muted-foreground">未回答</p>
          <MemberChips players={groups.none} />
        </div>
        {groups.stale.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-xs font-bold text-amber-700 dark:text-amber-400">再確認待ち(日時・場所の変更前に回答した人)</p>
            <MemberChips players={groups.stale} previous={previous} />
          </div>
        )}
      </SetupSection>

      {/* 日時・場所は表示のみ(変更は練習・大会・試合の管理画面で行う) */}
      <SetupSection icon={CalendarClock} title="DATE & PLACE">
        <div className="min-w-0 text-sm">
          <p className="font-bold tabular-nums">
            {formatDate(event.game_date)} {formatEventTime(event)}
          </p>
          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <MapPin className="size-3 shrink-0" />
            {event.location || '場所未定'}
          </p>
        </div>
        {onShare && !event.demo && (
          <button
            type="button"
            onClick={() => onShare(event)}
            className="press flex items-center justify-between rounded-xl border px-3 py-2.5 text-sm font-bold hover:bg-muted"
          >
            <span className="flex items-center gap-2">
              <Share2 className="size-4" />
              この予定の出欠を共有
            </span>
            <ChevronRight className="size-4 text-muted-foreground" />
          </button>
        )}
        {!event.demo && event.kind !== 'practice' && event.kind != null && (
          <Link
            to={event.kind === 'tournament' ? `/games/t/${event.id}` : `/games/${event.id}`}
            className="press flex items-center justify-between rounded-xl border px-3 py-2.5 text-sm font-bold hover:bg-muted"
          >
            {event.kind === 'tournament' ? '大会の画面を開く' : '試合の記録画面を開く'}
            <ChevronRight className="size-4 text-muted-foreground" />
          </Link>
        )}
      </SetupSection>
      </>
      )}
    </GameSetupSheet>
  )
}
