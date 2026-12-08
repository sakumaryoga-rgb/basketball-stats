import { useEffect, useMemo, useState } from 'react'
import { CalendarRange, Check, ChevronDown, Copy, Link2, ListChecks, MessageSquareText, Send, Timer } from 'lucide-react'
import { GameSetupSheet, SetupSection } from '@/components/fun/GameSetupSheet'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { usePracticeEvents } from '@/hooks/usePracticeEvents'
import { supabase } from '@/supabaseClient'
import { formatEventTime, todayStr } from '@/lib/schedule'
import {
  PERIODS,
  KIND_LABELS,
  SHARE_KINDS,
  buildShareMessage,
  dateWithDay,
  expiryDate,
  forgetLink,
  maxDeadline,
  rememberLink,
  resolvePeriod,
  savedLinks,
  shareUrl,
  shortDate,
  validateShare,
} from '@/lib/scheduleShare'
import { cn } from '@/lib/utils'

const URL_PLACEHOLDER = '［共有URL］'

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // クリップボードAPIが使えない環境: 選択してコピーする
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    el.remove()
    return ok
  }
}

function Chip({ active, onClick, children, className }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'press flex h-10 items-center justify-center gap-1 rounded-xl border px-2 text-sm font-bold',
        active ? 'border-secondary bg-secondary text-secondary-foreground shadow-sm' : 'bg-background',
        className
      )}
    >
      {active && <Check className="size-3.5 shrink-0" strokeWidth={3} />}
      {children}
    </button>
  )
}

function shareStatus(s, now) {
  if (s.revoked_at) return { label: '無効', cls: 'bg-muted text-muted-foreground' }
  if (Date.parse(s.expires_at) <= now) return { label: '期限切れ', cls: 'bg-muted text-muted-foreground' }
  return { label: '有効', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' }
}

// 発行済みのリンク(折りたたみ)。同じ端末で発行したURLは再コピーでき、無効化・削除ができる
function IssuedLinks({ teamId, refreshKey, onNotice }) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState(null)
  const [confirm, setConfirm] = useState(null) // { id, action }
  const [now] = useState(() => Date.now())

  useEffect(() => {
    if (!open) return
    let cancelled = false
    supabase.rpc('list_schedule_shares', { p_team_id: teamId }).then(({ data, error }) => {
      if (!cancelled) setList(error ? [] : (data ?? []))
    })
    return () => {
      cancelled = true
    }
  }, [open, teamId, refreshKey])

  const links = savedLinks()

  async function act(id, action) {
    const { error } = await supabase.rpc('manage_schedule_share', { p_share_id: id, p_action: action })
    setConfirm(null)
    if (error) {
      onNotice('操作できませんでした。通信状況を確認してください')
      return
    }
    // 無効化・削除したリンクのURLは、この端末からも消す
    forgetLink(id)
    if (action === 'delete') {
      setList((prev) => prev.filter((s) => s.id !== id))
    } else {
      setList((prev) => prev.map((s) => (s.id === id ? { ...s, revoked_at: new Date().toISOString() } : s)))
    }
    onNotice(action === 'delete' ? 'リンクを削除しました' : 'リンクを無効にしました')
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex items-center gap-1 text-sm font-bold text-muted-foreground">
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
        発行済みのリンク{list ? `(${list.length})` : ''}
      </button>
      {open && (
        <ul className="flex flex-col gap-1.5" data-testid="issued-links">
          {list === null && <li className="text-xs text-muted-foreground">読み込み中...</li>}
          {list?.length === 0 && <li className="text-xs text-muted-foreground">ありません</li>}
          {list?.map((s) => {
            const st = shareStatus(s, now)
            const usable = st.label === '有効'
            const saved = links[s.id]
            return (
              <li key={s.id} className="flex flex-col gap-1.5 rounded-xl border p-2">
                <div className="flex items-center gap-2">
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold', st.cls)}>{st.label}</span>
                  <span className="min-w-0 flex-1 truncate text-xs font-bold">
                    {s.title ? `${s.title} ` : ''}
                    {shortDate(s.start_date)}〜{shortDate(s.end_date)}
                  </span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{s.kinds.map((k) => KIND_LABELS[k] ?? k).join('・')}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {usable && saved && (
                    <Button type="button" size="sm" variant="outline" onClick={async () => onNotice((await copyText(saved.url)) ? 'URLをコピーしました' : 'コピーできませんでした')}>
                      <Copy className="size-3.5" />
                      URLをコピー
                    </Button>
                  )}
                  {usable && (
                    <Button type="button" size="sm" variant={confirm?.id === s.id ? 'destructive' : 'outline'} onClick={() => (confirm?.id === s.id && confirm.action === 'revoke' ? act(s.id, 'revoke') : setConfirm({ id: s.id, action: 'revoke' }))}>
                      {confirm?.id === s.id && confirm.action === 'revoke' ? '無効にする' : '無効化'}
                    </Button>
                  )}
                  {!usable && (
                    <Button type="button" size="sm" variant={confirm?.id === s.id ? 'destructive' : 'outline'} onClick={() => (confirm?.id === s.id && confirm.action === 'delete' ? act(s.id, 'delete') : setConfirm({ id: s.id, action: 'delete' }))}>
                      {confirm?.id === s.id && confirm.action === 'delete' ? '削除する' : '削除'}
                    </Button>
                  )}
                  <span className="ml-auto text-[10px] text-muted-foreground">期限 {dateWithDay(s.expires_at.slice(0, 10))}</span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// スケジュールの共有(LINE等で送るリンクとメッセージ)。SCHEDULE画面の右上と、練習予定の詳細(EventSheet)から開く。
// 期間・内容・対象の予定・回答期限を選んでリンクを作り、メッセージと一緒に共有・コピーする
export function ScheduleShareSheet({ open, onOpenChange, teamId, teamName, backend, initial, readOnly }) {
  const today = todayStr()
  const [periodKey, setPeriodKey] = useState(initial?.periodKey ?? 'thisWeek')
  const [custom, setCustom] = useState(initial?.custom ?? { start: today, end: today })
  const [kinds, setKinds] = useState(initial?.kinds ?? ['availability'])
  const [eventIds, setEventIds] = useState(initial?.eventIds ?? null) // null = 期間内のすべて
  const [deadline, setDeadline] = useState('')
  const [edited, setEdited] = useState(null) // 編集したメッセージ(null = 自動作成のまま)
  const [link, setLink] = useState(null) // { key, id, url, expiresAt }
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [issuedVersion, setIssuedVersion] = useState(0)

  const period = resolvePeriod(periodKey, today, custom)
  const singleEvent = !!initial?.singleEvent
  const usesEvents = kinds.includes('attendance')
  const { events: periodEvents } = usePracticeEvents(backend, teamId, period.start, period.end)
  // 練習・公式戦・大会(大会は migration 041 の適用後に予定として届く。共有リンクの関数も 041 で大会に対応)
  const events = useMemo(() => periodEvents.filter((e) => !e.demo), [periodEvents])
  const selectedEvents = usesEvents ? (eventIds ? events.filter((e) => eventIds.includes(e.id)) : events) : []
  // 選んだ予定のうち、共有期間内のものだけを送る(期間を変えて期間外になった予定は含めない。サーバーでも確認する)
  const selectedIds = usesEvents && eventIds ? selectedEvents.map((e) => e.id).sort() : null
  const settings = { start: period.start, end: period.end, kinds: [...kinds].sort(), eventIds: selectedIds, deadline: deadline || null }
  const settingsKey = JSON.stringify(settings)
  const current = link?.key === settingsKey ? link : null
  const invalid = validateShare({ ...settings, kinds }, today) || (selectedIds && selectedIds.length === 0 ? '共有する予定を選んでください' : null)

  const auto = buildShareMessage({
    teamName,
    kinds,
    start: period.start,
    end: period.end,
    title: period.title,
    events: selectedEvents,
    deadline: deadline || null,
    url: current?.url ?? URL_PLACEHOLDER,
    singleEvent,
  })
  const message = edited ?? auto
  // 送る文面: 編集した文面でもURLが必ず入るようにする
  function finalText() {
    if (!current) return message
    if (message.includes(current.url)) return message
    if (message.includes(URL_PLACEHOLDER)) return message.replace(URL_PLACEHOLDER, current.url)
    return `${message.trimEnd()}\n\n${current.url}`
  }

  function flash(text) {
    setNotice(text)
    setTimeout(() => setNotice((n) => (n === text ? '' : n)), 2500)
  }

  function toggleKind(key) {
    setKinds((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  function toggleEvent(id) {
    setEventIds((prev) => {
      const base = prev ?? events.map((e) => e.id)
      const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id]
      return next.length === events.length && events.every((e) => next.includes(e.id)) ? null : next
    })
  }

  async function createLink() {
    if (readOnly) {
      setError('Preview版では、開発・テスト専用チーム以外のリンクは作成できません')
      return
    }
    setBusy(true)
    setError('')
    const { data, error: err } = await supabase.rpc('create_schedule_share', {
      p_team_id: teamId,
      p_kinds: kinds,
      p_start: settings.start,
      p_end: settings.end,
      p_event_ids: settings.eventIds,
      p_title: period.title,
      p_deadline: settings.deadline,
    })
    setBusy(false)
    const row = Array.isArray(data) ? data[0] : data
    if (err || !row?.token) {
      setError(err?.message && /[ぁ-んァ-ン一-龥]/.test(err.message) ? err.message : 'リンクを作成できませんでした。通信状況を確認してください')
      return
    }
    const url = shareUrl(row.token)
    rememberLink(row.id, url, row.expires_at, teamId)
    setLink({ key: settingsKey, id: row.id, url, expiresAt: row.expires_at })
    setIssuedVersion((v) => v + 1)
  }

  async function share() {
    const text = finalText()
    if (navigator.share) {
      try {
        await navigator.share({ text })
        return
      } catch (err) {
        if (err?.name === 'AbortError') return
        // 共有メニューを使えなかった場合はコピーにする
      }
    }
    flash((await copyText(text)) ? 'メッセージをコピーしました' : 'コピーできませんでした')
  }

  return (
    <GameSetupSheet open={open} onOpenChange={onOpenChange} eyebrow="SHARE" title="スケジュールを共有" onSubmit={(e) => e.preventDefault()}>
      <SetupSection icon={CalendarRange} title="PERIOD" sub={`${dateWithDay(period.start)}〜${dateWithDay(period.end)}`}>
        <div className="grid grid-cols-3 gap-1.5">
          {PERIODS.map((p) => (
            <Chip key={p.key} active={periodKey === p.key} onClick={() => setPeriodKey(p.key)}>
              {p.label}
            </Chip>
          ))}
        </div>
        {periodKey === 'custom' && (
          <div className="grid grid-cols-2 gap-2">
            <Input aria-label="開始日" type="date" value={custom.start} onChange={(e) => setCustom((c) => ({ start: e.target.value, end: c.end < e.target.value ? e.target.value : c.end }))} className="h-11 rounded-xl text-base" />
            <Input aria-label="終了日" type="date" value={custom.end} min={custom.start} onChange={(e) => setCustom((c) => ({ ...c, end: e.target.value }))} className="h-11 rounded-xl text-base" />
          </div>
        )}
      </SetupSection>

      <SetupSection icon={ListChecks} title="CONTENT">
        <div className="grid grid-cols-1 gap-1.5">
          {SHARE_KINDS.map((k) => (
            <Chip key={k.key} active={kinds.includes(k.key)} onClick={() => toggleKind(k.key)} className="justify-start px-3">
              {k.label}
            </Chip>
          ))}
        </div>
        {!usesEvents && (
          <p className="text-xs text-muted-foreground" data-testid="share-no-events-hint">
            参加可能時間だけのリンクには、練習・公式戦・大会の予定は表示されません。予定も表示するには「出欠回答」も選んでください。
          </p>
        )}
        {usesEvents && (
          <ul className="flex flex-col gap-1 rounded-2xl border p-1" aria-label="共有する予定">
            {events.length === 0 && <li className="p-2 text-xs text-muted-foreground">この期間の練習・公式戦・大会はありません</li>}
            {events.map((e) => {
              const checked = !eventIds || eventIds.includes(e.id)
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => toggleEvent(e.id)}
                    className="press flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-muted"
                  >
                    <span className={cn('flex size-5 shrink-0 items-center justify-center rounded border', checked ? 'border-secondary bg-secondary text-secondary-foreground' : 'bg-background')}>
                      {checked && <Check className="size-3.5" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-bold tabular-nums">
                      {dateWithDay(e.game_date)} {formatEventTime(e)}
                    </span>
                    <span className={cn('shrink-0 rounded px-1 text-[10px] font-bold', e.kind === 'official' || e.kind === 'tournament' ? 'bg-secondary text-secondary-foreground' : 'bg-primary/10 text-primary')}>
                      {e.kind === 'tournament' ? '大会' : e.kind === 'official' ? '公式戦' : '練習'}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </SetupSection>

      <SetupSection icon={Timer} title="DEADLINE">
        <div className="grid grid-cols-2 gap-1.5">
          <Chip active={!deadline} onClick={() => setDeadline('')}>
            なし
          </Chip>
          <Input aria-label="回答期限" type="date" value={deadline} min={today} max={maxDeadline(today)} onChange={(e) => setDeadline(e.target.value)} className={cn('h-10 rounded-xl text-sm', deadline && 'border-secondary')} />
        </div>
      </SetupSection>

      <SetupSection icon={MessageSquareText} title="MESSAGE" sub={current ? `リンクの有効期限 ${dateWithDay(current.expiresAt.slice(0, 10))}まで` : `リンクの有効期限 ${dateWithDay(expiryDate(period.end, deadline || null))}まで`}>
        <textarea
          aria-label="共有メッセージ"
          value={message}
          onChange={(e) => setEdited(e.target.value)}
          rows={Math.min(14, message.split('\n').length + 1)}
          className="w-full resize-y rounded-xl border bg-background px-3 py-2 text-sm leading-relaxed"
        />
        {edited != null && edited !== auto && (
          <button type="button" onClick={() => setEdited(null)} className="self-start text-xs font-bold text-primary">
            自動作成の文面に戻す
          </button>
        )}
        {(invalid || error) && <p className="rounded-lg bg-destructive/10 px-2 py-1.5 text-xs font-bold text-destructive">{error || invalid}</p>}
        {current ? (
          <div className="flex flex-col gap-2">
            <Button type="button" className="h-12 rounded-xl font-bold" onClick={share}>
              <Send className="size-4" />
              共有
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={async () => flash((await copyText(finalText())) ? 'メッセージをコピーしました' : 'コピーできませんでした')}>
                <Copy className="size-4" />
                全文をコピー
              </Button>
              <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={async () => flash((await copyText(current.url)) ? 'URLをコピーしました' : 'コピーできませんでした')}>
                <Link2 className="size-4" />
                URLだけコピー
              </Button>
            </div>
          </div>
        ) : (
          <Button type="button" className="h-12 rounded-xl font-bold" disabled={!!invalid || busy} onClick={createLink}>
            <Link2 className="size-4" />
            {busy ? '作成中...' : 'リンクを作成'}
          </Button>
        )}
        {notice && (
          <p role="status" className="rounded-lg bg-emerald-500/10 px-2 py-1.5 text-center text-xs font-bold text-emerald-700 dark:text-emerald-400">
            {notice}
          </p>
        )}
      </SetupSection>

      <IssuedLinks teamId={teamId} refreshKey={issuedVersion} onNotice={flash} />
    </GameSetupSheet>
  )
}
