import { Check, Loader2, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// 「スケジュールを提出する」ボタン(画面の下に固定)。通常のSCHEDULEと共有リンクの画面で共通に使う。
// 入力内容は提出するまで保存されないため、未提出の変更があることを件数で示す。提出中は二重送信できず、ボタンにだけ読み込み中を表示する。
// safeArea: 画面の一番下に置く場合(共有リンク)にiPhoneのホームバーの分の余白を取る(通常の画面は下のタブがその分を取る)
// 幅はページの本文と同じ(左右に負の余白ではみ出させない)。はみ出すと、スクロールする領域の幅を超えて画面全体が横にスクロールする
// label / submittingLabel: ボタンの文言(練習・大会の画面からの出欠の回答では「出欠状況を回答する」)。
// showStatus = false: 未提出の件数の行を出さない(入力画面を開くだけのボタンとして使う場合)
export function SubmitBar({ dirtyCount, submitting, error, onSubmit, safeArea = false, label = 'スケジュールを提出する', submittingLabel = '提出しています...', showStatus = true, testId = 'submit-bar' }) {
  const dirty = dirtyCount > 0
  return (
    <div
      className={cn(
        'sticky bottom-0 z-20 mt-1 flex w-full min-w-0 flex-col gap-1.5 border-t bg-background/95 pt-2 backdrop-blur',
        safeArea ? 'pb-[calc(0.75rem+env(safe-area-inset-bottom))]' : 'pb-2'
      )}
      data-testid={testId}
    >
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-1.5 text-xs font-bold text-destructive">
          {error}
        </p>
      )}
      {showStatus && (
      <p className={cn('flex items-center justify-center gap-1 text-[11px] font-bold', dirty ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')} aria-live="polite" data-testid="submit-status">
        {dirty ? (
          <>
            <span className="size-1.5 rounded-full bg-amber-500" />
            未提出の変更が{dirtyCount}件あります(提出するまで保存されません)
          </>
        ) : (
          <>
            <Check className="size-3.5" />
            提出済みの内容を表示しています
          </>
        )}
      </p>
      )}
      <Button className={cn('h-12 rounded-xl text-base font-bold shadow-md', dirty && 'ring-2 ring-primary/30')} disabled={submitting} onClick={onSubmit}>
        {submitting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        {submitting ? submittingLabel : label}
      </Button>
    </div>
  )
}
