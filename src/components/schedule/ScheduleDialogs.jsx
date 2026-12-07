import { useCallback, useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const COMPLETE_SECONDS = 3

// スケジュールの提出完了(画面中央のポップアップ)。通常のSCHEDULEと共有リンクの画面で共通に使う。
// すべて保存できたときだけ表示する(一部でも保存できなかった場合は表示しない)。3秒のカウントダウンの後、
// または「こちら」をタップしたときに onLeave を1回だけ呼ぶ(移動先は呼び出し側: 通常の画面 = PRACTICE、共有リンク = 所属を確かめてアプリ・オンボーディング、
// 練習・大会の画面からの出欠の回答 = その画面に戻る)。title: 1行目の文言(出欠の回答では「出欠状況を回答しました。」)
export function SubmitCompletePopup({ onLeave, title = 'スケジュールを提出しました。' }) {
  const [left, setLeft] = useState(COMPLETE_SECONDS)
  const leaving = useRef(false)
  const latest = useRef(onLeave)
  useEffect(() => {
    latest.current = onLeave
  })
  const leave = useCallback(() => {
    if (leaving.current) return
    leaving.current = true
    latest.current()
  }, [])
  useEffect(() => {
    if (left <= 0) {
      leave()
      return
    }
    const timer = setTimeout(() => setLeft((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [left, leave])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6" role="dialog" aria-modal="true" aria-labelledby="schedule-complete-title">
      <div className="flex w-full max-w-xs flex-col items-center gap-2 rounded-3xl bg-card px-6 py-7 text-center shadow-xl animate-in fade-in zoom-in-95 duration-200">
        <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white">
          <Check className="size-8" strokeWidth={3} />
        </span>
        <p id="schedule-complete-title" className="mt-1 text-base font-bold leading-snug">
          {title}
          <br />
          ご協力ありがとうございます。
        </p>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          あと<span className="mx-0.5 font-heading text-lg tabular-nums text-foreground" data-testid="complete-countdown">{Math.max(left, 0)}</span>秒で自動的に戻ります。
        </p>
        <button type="button" onClick={leave} className="mt-1 text-sm font-bold text-primary underline underline-offset-4">
          自動的に戻らない場合はこちらをタップ
        </button>
      </div>
    </div>
  )
}

// 未提出の変更があるときの確認(別の選手への切り替え・別の画面への移動)。破棄した変更はDBに反映しない
// what: 「別の選手に切り替える」など。confirmLabel: 破棄して進むボタンの文言
export function DiscardDialog({ open, what, confirmLabel, onCancel, onDiscard }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle>未提出の変更があります</DialogTitle>
          <DialogDescription>「スケジュールを提出する」を押していない変更は保存されません。{what}と、変更は破棄されます。</DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button variant="outline" className="w-full" onClick={onCancel}>
            戻って提出する
          </Button>
          <Button variant="destructive" className="w-full" onClick={onDiscard}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
