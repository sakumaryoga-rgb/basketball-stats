import { useRef, useState } from 'react'
import { CalendarDays, Dumbbell, Timer, Trophy } from 'lucide-react'
import { GameSetupSheet, PeriodSystemPicker, SetupField, SetupSection } from '@/components/fun/GameSetupSheet'
import { TimeRangeFields } from '@/components/fun/TimeRangeFields'
import { ShareCalendar } from '@/components/schedule/ShareCalendar'
import { Input } from '@/components/ui/input'
import { createPracticeSession } from '@/lib/practiceSessions'
import { insertTournament, useTournamentScheduleAvailable } from '@/hooks/useTournaments'
import { validateTimes } from '@/lib/schedule'
import { dateWithDay, jstToday } from '@/lib/scheduleShare'
import { monthStartOf } from '@/lib/shareCalendar'
import { cn } from '@/lib/utils'

const NO_DATES = new Set()
const KINDS = [
  { key: 'practice', label: '練習', icon: Dumbbell },
  { key: 'tournament', label: '大会', icon: Trophy },
]

// スケジュールの共有(CONTENT)の「予定を作成」。練習・大会を選んで、その場で作成する。
//   ・作成は既存の処理をそのまま使う(練習 = createPracticeSession、大会 = GAMES の「大会を作成」と同じ insertTournament)。別のデータは作らない
//   ・日付は CONTENT で選んだ日から始める。変更できるのは日本時間の今日以降(lastSelectable まで)だけ。過去の日は薄く表示し、選べない・作成しない
//   ・作成中は重ねて作成しない(ボタンを押せない・押しても1回だけ)。失敗したときは入力を残してこの画面のまま
//   ・作成に成功したら onCreated({ id, date, kind }) を呼ぶ(呼び出し側が共有の画面へ戻し、作成した予定を共有の対象に加える)
//   ・閉じる(キャンセル)と、共有の画面の選択はそのまま戻る
export function ShareEventCreateSheet({ open, teamId, date: initialDate, lastSelectable, onCancel, onCreated }) {
  const today = jstToday()
  const timesAvailable = useTournamentScheduleAvailable()
  const [kind, setKind] = useState('practice')
  const [date, setDate] = useState(initialDate >= today ? initialDate : today)
  const [month, setMonth] = useState(() => monthStartOf(initialDate >= today ? initialDate : today))
  const [name, setName] = useState('')
  const [location, setLocation] = useState('')
  const [times, setTimes] = useState({ start: '', end: '' })
  const [periodSystem, setPeriodSystem] = useState('2q') // GAMES の「大会を作成」と同じ既定値
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [error, setError] = useState('')
  const selectable = (d) => d >= today && d <= lastSelectable

  async function handleSubmit(e) {
    e.preventDefault()
    if (savingRef.current) return
    if (!selectable(date)) {
      setError('日付は今日以降を選んでください')
      return
    }
    if (kind === 'tournament' && !name.trim()) {
      setError('大会名を入力してください')
      return
    }
    const withTimes = kind === 'practice' || timesAvailable
    const timeError = withTimes ? validateTimes(times.start, times.end) : ''
    if (timeError) {
      setError(timeError)
      return
    }
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      const row =
        kind === 'practice'
          ? await createPracticeSession(teamId, { date, location, start: times.start, end: times.end })
          : await insertTournament(teamId, {
              name: name.trim(),
              gameDate: date,
              location: location.trim(),
              periodSystem,
              ...(timesAvailable ? { startTime: times.start, endTime: times.end } : {}),
            })
      await onCreated({ id: row.id, date, kind })
    } catch (err) {
      setError(err?.message && /[ぁ-んァ-ン一-龥]/.test(err.message) ? err.message : '作成できませんでした。通信状況を確認してください')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <GameSetupSheet
      open={open}
      onOpenChange={(next) => !next && !savingRef.current && onCancel()}
      eyebrow="NEW EVENT"
      title="予定を作成"
      description="作成した予定は、そのまま共有する内容(出欠の確認)に加わります"
      onSubmit={handleSubmit}
      submitLabel={kind === 'tournament' ? '大会を作成' : '練習を作成'}
      savingLabel="作成中..."
      saving={saving}
      error={error}
    >
      <SetupSection icon={CalendarDays} title="TYPE">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="予定の種類">
          {KINDS.map((k) => (
            <button
              key={k.key}
              type="button"
              role="radio"
              aria-checked={kind === k.key}
              onClick={() => {
                setKind(k.key)
                setError('')
              }}
              className={cn(
                'press flex h-12 items-center justify-center gap-2 rounded-xl border-2 font-bold',
                kind === k.key ? 'border-secondary bg-secondary text-secondary-foreground shadow-sm' : 'bg-background'
              )}
              data-testid={`create-kind-${k.key}`}
            >
              <k.icon className="size-4" />
              {k.label}
            </button>
          ))}
        </div>
      </SetupSection>

      {kind === 'tournament' && (
        <SetupSection icon={Trophy} title="TOURNAMENT">
          <SetupField id="create-tournament-name" label="大会名">
            <Input id="create-tournament-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="例: 〇〇カップ" className="h-11 rounded-xl text-base" />
          </SetupField>
        </SetupSection>
      )}

      <SetupSection icon={CalendarDays} title="DATE & PLACE" sub={dateWithDay(date)}>
        <div className="flex flex-col gap-3">
          <ShareCalendar
            month={month}
            onMonthChange={setMonth}
            minMonth={monthStartOf(today)}
            maxMonth={monthStartOf(lastSelectable)}
            selected={new Set([date])}
            onChange={(next) => {
              // 1日だけ選ぶ(選び直した日に切り替える。選択中の日をもう一度押しても外さない)
              const added = [...next].find((d) => d !== date && selectable(d))
              if (added) setDate(added)
            }}
            eventDates={NO_DATES}
            isSelectable={selectable}
            testId="create-event-calendar"
          />
          <SetupField id="create-event-location" label={kind === 'tournament' ? '会場' : '場所'}>
            <Input id="create-event-location" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="任意" className="h-11 rounded-xl text-base" />
          </SetupField>
          {(kind === 'practice' || timesAvailable) && <TimeRangeFields idPrefix="create-event" value={times} onChange={setTimes} />}
        </div>
      </SetupSection>

      {kind === 'tournament' && (
        <SetupSection icon={Timer} title="QUARTERS" sub="作成後は変更できません">
          <PeriodSystemPicker value={periodSystem} onChange={setPeriodSystem} />
        </SetupSection>
      )}
    </GameSetupSheet>
  )
}
