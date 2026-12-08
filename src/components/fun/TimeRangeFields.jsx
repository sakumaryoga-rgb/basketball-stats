import { X } from 'lucide-react'
import { SetupField } from '@/components/fun/GameSetupSheet'
import { Input } from '@/components/ui/input'

// 開始・終了時刻(任意)の入力欄。練習・大会・試合・予定の変更で共通に使う(時刻の入力欄を個別に作らない)。
// 縦に「開始時刻(任意)」「終了時刻(任意)」の順に並べ、入力済みの欄には「解除」ボタンを出す
// (iPhoneのSafari・PWAの時刻の入力欄には、入力した値を空に戻す操作がないため)。
// 解除した欄は空文字になり、保存時は呼び出し側で null(未設定)として保存する(0:00 などで代用しない)。
// value: { start: 'HH:MM' | '', end: 'HH:MM' | '' }、onChange(次の value)
export function TimeRangeFields({ idPrefix, value, onChange }) {
  const fields = [
    { key: 'start', label: '開始時刻(任意)' },
    { key: 'end', label: '終了時刻(任意)' },
  ]
  return (
    <div className="flex flex-col gap-3">
      {fields.map((f) => (
        <SetupField key={f.key} id={`${idPrefix}-${f.key}`} label={f.label}>
          <div className="flex min-w-0 items-center gap-2">
            <Input
              id={`${idPrefix}-${f.key}`}
              type="time"
              step={900}
              value={value[f.key] ?? ''}
              onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}
              className="h-11 min-w-0 flex-1 rounded-xl text-base"
            />
            {value[f.key] ? (
              <button
                type="button"
                onClick={() => onChange({ ...value, [f.key]: '' })}
                aria-label={`${f.label.replace('(任意)', '')}を解除`}
                className="press flex h-11 shrink-0 items-center gap-1 rounded-xl border bg-background px-3 text-xs font-bold text-muted-foreground"
              >
                <X className="size-3.5" />
                解除
              </button>
            ) : (
              <span className="flex h-11 shrink-0 items-center px-1 text-xs text-muted-foreground">未設定</span>
            )}
          </div>
        </SetupField>
      ))}
    </div>
  )
}
