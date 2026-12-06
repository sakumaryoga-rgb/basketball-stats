import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

// 通常のSCHEDULEでの提出完了。閉じた後も、保存したスケジュールをそのまま確認できる
export function SubmittedDialog({ open, onOpenChange }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xs">
        <div className="flex flex-col items-center gap-2 pt-2 text-center">
          <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white">
            <Check className="size-8" strokeWidth={3} />
          </span>
          <DialogHeader className="items-center">
            <DialogTitle>スケジュールを提出しました</DialogTitle>
            <DialogDescription>入力した内容を保存しました。</DialogDescription>
          </DialogHeader>
        </div>
        <DialogFooter>
          <Button className="w-full" onClick={() => onOpenChange(false)}>
            閉じる
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
