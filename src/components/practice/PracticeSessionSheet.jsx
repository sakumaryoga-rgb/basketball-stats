import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { GameSetupSheet, SetupField, SetupSection } from '@/components/fun/GameSetupSheet'
import { Input } from '@/components/ui/input'
import { todayStr, trimTime, validateTimes } from '@/lib/schedule'

function initialForm(session, defaults) {
  if (session) {
    return { date: session.session_date, location: session.location ?? '', start: trimTime(session.start_time), end: trimTime(session.end_time) }
  }
  return { date: defaults?.date ?? todayStr(), location: '', start: defaults?.start ?? '', end: defaults?.end ?? '' }
}

// 練習の作成・変更(開催日・場所・開始/終了時刻)。入力するのはこれだけで、スクリメージ・シューティングは作成後に練習の画面から追加する。
// session を渡すと変更、渡さないと作成。onSave(form) は作成・保存の処理(失敗したら例外)
export function PracticeSessionSheet({ open, onOpenChange, session, defaults, onSave }) {
  const [form, setForm] = useState(() => initialForm(session, defaults))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [lastOpen, setLastOpen] = useState(open)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open) {
      setForm(initialForm(session, defaults))
      setError('')
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const timeError = validateTimes(form.start, form.end)
    if (timeError) {
      setError(timeError)
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave(form)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message ?? '保存できませんでした')
    } finally {
      setSaving(false)
    }
  }

  return (
    <GameSetupSheet
      open={open}
      onOpenChange={onOpenChange}
      eyebrow={session ? 'EDIT PRACTICE' : 'NEW PRACTICE'}
      title={session ? '練習を編集' : '練習を作成'}
      onSubmit={handleSubmit}
      submitLabel={session ? '保存する' : '練習を作成'}
      savingLabel="保存中..."
      saving={saving}
      error={error}
    >
      <SetupSection icon={CalendarDays} title="DATE & PLACE">
        <div className="flex flex-col gap-3">
          <SetupField id="practice-date" label="日付">
            <Input id="practice-date" type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="h-11 rounded-xl text-base" />
          </SetupField>
          <SetupField id="practice-location" label="場所">
            <Input id="practice-location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="任意" className="h-11 rounded-xl text-base" />
          </SetupField>
          <div className="grid grid-cols-2 gap-2">
            <SetupField id="practice-start" label="開始 (任意)">
              <Input id="practice-start" type="time" step={900} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} className="h-11 rounded-xl text-base" />
            </SetupField>
            <SetupField id="practice-end" label="終了 (任意)">
              <Input id="practice-end" type="time" step={900} value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} className="h-11 rounded-xl text-base" />
            </SetupField>
          </div>
        </div>
      </SetupSection>
    </GameSetupSheet>
  )
}
