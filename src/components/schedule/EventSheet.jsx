import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarClock, Check, ChevronDown, ChevronRight, MapPin, Pencil, UserRound, Users, Vote } from 'lucide-react'
import { GameSetupSheet, SetupField, SetupSection } from '@/components/fun/GameSetupSheet'
import { PlayerIcon } from '@/components/fun/PlayerIcon'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { positionColor } from '@/lib/positionStyle'
import { formatDate } from '@/lib/format'
import { attendanceSummary, availableForEvent, eventTypeLabel, formatEventTime, trimTime, validateTimes } from '@/lib/schedule'
import { cn } from '@/lib/utils'
import { RESPONSES } from '@/components/schedule/responses'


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
export function EventSheet({ event, onOpenChange, roster, masksByPlayer, responses, member: defaultMember, onRespond, onUpdate, saveError }) {
  const [responderId, setResponderId] = useState(defaultMember?.id ?? null)
  const [listOpen, setListOpen] = useState(!defaultMember)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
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

  function startEdit() {
    setForm({ date: event.game_date, start: trimTime(event.start_time), end: trimTime(event.end_time), location: event.location ?? '' })
    setError('')
    setEditing(true)
  }

  async function saveEdit() {
    const msg = validateTimes(form.start, form.end)
    if (msg) {
      setError(msg)
      return
    }
    setSaving(true)
    try {
      await onUpdate(event, { game_date: form.date, start_time: form.start || null, end_time: form.end || null, location: form.location || null })
      setEditing(false)
    } catch (err) {
      setError(err.message ?? '保存できませんでした')
    } finally {
      setSaving(false)
    }
  }

  return (
    <GameSetupSheet
      open={!!event}
      onOpenChange={(next) => {
        if (!next) setEditing(false)
        onOpenChange(next)
      }}
      eyebrow={eventTypeLabel(event)}
      title={event.opponent_name || (event.game_type === 'shooting' ? 'シューティング' : 'スクリメージ')}
      description={`${formatDate(event.game_date)} ・ ${formatEventTime(event)}${event.location ? ` ・ ${event.location}` : ''}`}
      onSubmit={(e) => e.preventDefault()}
    >
      <SetupSection icon={Vote} title="ATTENDANCE" sub="入力するメンバーを確かめてから回答してください">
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
                        setResponderId(p.id)
                        setListOpen(false)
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
            <div className="grid grid-cols-3 gap-2">
              {RESPONSES.map((r) => {
                const active = mine?.response === r.key
                return (
                  <button
                    key={r.key}
                    type="button"
                    aria-pressed={active && !mineStale}
                    aria-label={`${member.name}: ${r.label}`}
                    onClick={() => onRespond(event, member.id, active && !mineStale ? null : r.key)}
                    className={cn(
                      'press relative flex h-16 flex-col items-center justify-center rounded-2xl border-2 font-bold transition-colors',
                      active ? r.on : 'bg-background text-foreground hover:bg-muted',
                      active && mineStale && 'border-dashed opacity-70',
                      active && !mineStale && 'shadow-md ring-2 ring-offset-2 ring-offset-background ring-foreground/30'
                    )}
                  >
                    {active && !mineStale && <Check className="absolute top-1 right-1 size-3.5" strokeWidth={3} />}
                    <span className="text-2xl leading-none">{r.mark}</span>
                    <span className="mt-1 text-xs">{r.label}</span>
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {mineStale
                ? '開催日時・場所が変わる前の回答です(人数には数えていません)。今の予定で回答し直してください'
                : mine?.response
                  ? `${member.name}さんの回答: ${RESPONSES.find((r) => r.key === mine.response)?.label}。同じボタンをもう一度押すと取り消せます`
                  : `${member.name}さんはまだ回答していません。参加できる時間に含まれていても、自動では回答されません`}
            </p>
            {saveError && <p className="rounded-lg bg-destructive/10 px-2 py-1.5 text-xs font-bold text-destructive">{saveError}</p>}
          </>
        )}
      </SetupSection>

      <SetupSection icon={Users} title="RESPONSES" sub={`参加できる時間帯に入力している人: ${available.length}人`}>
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

      <SetupSection icon={CalendarClock} title="DATE & PLACE" sub="日時・場所を変えると、それまでの回答は「再確認待ち」になります">
        {editing ? (
          <div className="flex flex-col gap-3">
            <SetupField id="event-date" label="開催日">
              <Input id="event-date" type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="h-11 rounded-xl text-base" />
            </SetupField>
            <div className="grid grid-cols-2 gap-2">
              <SetupField id="event-start" label="開始">
                <Input id="event-start" type="time" step={900} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} className="h-11 rounded-xl text-base" />
              </SetupField>
              <SetupField id="event-end" label="終了">
                <Input id="event-end" type="time" step={900} value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} className="h-11 rounded-xl text-base" />
              </SetupField>
            </div>
            <SetupField id="event-location" label="場所">
              <Input id="event-location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="任意" className="h-11 rounded-xl text-base" />
            </SetupField>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={() => setEditing(false)}>
                キャンセル
              </Button>
              <Button type="button" className="h-11 rounded-xl" disabled={saving} onClick={saveEdit}>
                {saving ? '保存中...' : '保存する'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-bold tabular-nums">
                {formatDate(event.game_date)} {formatEventTime(event)}
              </p>
              <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                <MapPin className="size-3 shrink-0" />
                {event.location || '場所未定'}
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={startEdit}>
              <Pencil className="size-3.5" />
              変更
            </Button>
          </div>
        )}
        {!event.demo && (
          <Link
            to={event.game_type === 'shooting' ? `/shooting/${event.id}` : `/games/${event.id}`}
            className="press flex items-center justify-between rounded-xl border px-3 py-2.5 text-sm font-bold hover:bg-muted"
          >
            記録画面を開く
            <ChevronRight className="size-4 text-muted-foreground" />
          </Link>
        )}
      </SetupSection>
    </GameSetupSheet>
  )
}
