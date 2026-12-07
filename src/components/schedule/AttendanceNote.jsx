import { NotebookPen } from 'lucide-react'
import { NOTE_MAX, scheduleKey } from '@/lib/schedule'
import { cn } from '@/lib/utils'

// 出欠の回答に付けるメモ(任意。練習・大会ごと、選手ごと)。通常のSCHEDULE(EventSheet)・共有リンク・練習/大会の画面からの回答で共通に使う。
// 入力中は画面の中だけに持ち(useScheduleDraft)、「スケジュールを提出する」(「出欠状況を回答する」)で保存する。
// 文字はテキストとして表示する(HTMLとして解釈しない)
// メモの入力欄の注意書き(チーム内で共有されること・出欠連絡に不要な情報を書かないこと)。
// 共有リンクの画面(shared)では、リンクを知っている方も選手を選んで閲覧・変更できる場合があることを加える
export const NOTE_CAUTION = 'メモはチーム内で共有されます。健康状態や連絡先など、出欠連絡に不要な個人情報や、他の人に知られたくない情報の入力はお控えください。'
export const NOTE_CAUTION_SHARED = 'メモはチーム内で共有され、このリンクを知っている方も、この選手を選ぶと閲覧・変更できます。健康状態や連絡先など、出欠連絡に不要な個人情報や、他の人に知られたくない情報の入力はお控えください。'

export function AttendanceNoteField({ value, onChange, stale = false, disabled = false, shared = false }) {
  const text = value ?? ''
  return (
    <label className="flex flex-col gap-1" data-testid="attendance-note">
      <span className="flex items-center justify-between text-[11px] font-bold text-muted-foreground">
        <span className="flex items-center gap-1">
          <NotebookPen className="size-3.5" />
          メモ(任意)
        </span>
        <span className={cn('tabular-nums font-normal', text.length > NOTE_MAX && 'text-destructive')}>
          {text.length}/{NOTE_MAX}
        </span>
      </span>
      <textarea
        value={text}
        maxLength={NOTE_MAX}
        rows={2}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder="例: 30分遅れて到着します"
        className="min-h-14 w-full resize-y rounded-xl border bg-background px-3 py-2 text-base leading-snug placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60"
      />
      {stale && text.trim() && <span className="text-[10px] text-amber-700 dark:text-amber-400">このメモは日時・場所の変更前の回答に付いています</span>}
      <span className="text-[10px] leading-snug text-muted-foreground" data-testid="attendance-note-caution">
        {shared ? NOTE_CAUTION_SHARED : NOTE_CAUTION}
      </span>
    </label>
  )
}

// メモの保存の停止中に、選んだ選手の保存済みのメモを読み取り専用で表示する(入力欄は出さない)。
// 保存済みのメモがないときは呼び出し側で何も表示しない
export function AttendanceNoteReadOnly({ value, stale = false }) {
  return (
    <div className="flex flex-col gap-1" data-testid="attendance-note-readonly">
      <span className="flex items-center gap-1 text-[11px] font-bold text-muted-foreground">
        <NotebookPen className="size-3.5" />
        メモ
      </span>
      <p className="whitespace-pre-wrap break-words rounded-xl border bg-muted/40 px-3 py-2 text-sm leading-snug">{value}</p>
      <span className="text-[10px] text-muted-foreground">現在、メモの受付を停止しています(出欠の回答はできます)</span>
      {stale && <span className="text-[10px] text-amber-700 dark:text-amber-400">このメモは日時・場所の変更前の回答に付いています</span>}
    </div>
  )
}

// メモの欄(入力欄、またはメモの保存の停止中の読み取り専用の表示)。note: usePersonalSchedule の noteField の値
export function AttendanceNoteSlot({ note, stale = false }) {
  if (!note) return null
  if (note.readOnly) return <AttendanceNoteReadOnly value={note.value} stale={stale} />
  return <AttendanceNoteField value={note.value} onChange={note.onChange} stale={stale} shared={!!note.shared} />
}

// 予定のメモの一覧(練習・大会の画面の参加状況の下)。メモがある選手だけを並べ、メモが1件もなければ何も表示しない。
// 末尾に選手の登録名を括弧付きで付ける。日時・場所の変更前の回答に付いたメモは「再確認待ち」と分かるようにする
export function AttendanceNoteList({ event, roster, responses }) {
  const key = scheduleKey(event)
  const items = roster
    .map((p) => ({ player: p, row: responses?.get(p.id) }))
    .filter(({ row }) => row?.note && row.note.trim())
  if (items.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5 border-t pt-3" data-testid="attendance-notes">
      <p className="font-heading text-xs tracking-[0.2em] text-muted-foreground">MEMO</p>
      <ul className="flex flex-col gap-1.5">
        {items.map(({ player, row }) => {
          const stale = !!row.response && row.schedule_key !== key
          return (
            <li key={player.id} className="rounded-lg bg-muted/60 px-2.5 py-1.5 text-xs leading-relaxed" data-testid="attendance-note-item">
              {stale && <span className="mr-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-900">再確認待ちの回答</span>}
              <span className="whitespace-pre-wrap break-words">{row.note}</span>
              <span className="text-muted-foreground">（{player.name}）</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
