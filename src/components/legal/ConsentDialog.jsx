import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, ChevronRight, Circle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from '@/components/ui/alert-dialog'

// 利用規約・プライバシーポリシーへの同意のポップアップ(オンボーディングの初回の同意と、改定時の再同意で共通)。
// 両方の文書をこの版で開いてから、チェックを入れて同意する。
// revised: 改定による再同意(チームに参加済みの利用者)。文言だけを変える
// この同意は本サービス全体の利用条件への同意で、プロ版の申し込み・有料の契約・料金への同意ではない
export function ConsentDialog({ open, viewedTerms, viewedPrivacy, onAgree, revised = false }) {
  const [agreeChecked, setAgreeChecked] = useState(false)
  const canAgree = viewedTerms && viewedPrivacy
  const handleAgree = onAgree
  return (
    <AlertDialog open={open}>
      <AlertDialogContent className="gap-5 p-6 sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-xl">{revised ? '利用規約・プライバシーポリシー改定のお知らせ' : '利用規約・プライバシーポリシーへの同意'}</AlertDialogTitle>
          <AlertDialogDescription className="text-sm leading-relaxed">
            {revised
              ? '利用規約・プライバシーポリシーを改定しました。引き続きご利用いただくには、以下2つの内容をご確認のうえ、同意していただく必要があります。'
              : '本サービスのご利用には、以下2つの内容をご確認のうえ、同意していただく必要があります。'}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="flex flex-col gap-2">
          <Link
            to="/terms"
            className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-3 hover:bg-muted/50 transition-colors"
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              {viewedTerms ? (
                <CheckCircle2 className="size-4 text-primary shrink-0" />
              ) : (
                <Circle className="size-4 text-muted-foreground shrink-0" />
              )}
              利用規約を確認する
            </span>
            <ChevronRight className="size-4 text-muted-foreground shrink-0" />
          </Link>
          <Link
            to="/privacy-policy"
            className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-3 hover:bg-muted/50 transition-colors"
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              {viewedPrivacy ? (
                <CheckCircle2 className="size-4 text-primary shrink-0" />
              ) : (
                <Circle className="size-4 text-muted-foreground shrink-0" />
              )}
              プライバシーポリシーを確認する
            </span>
            <ChevronRight className="size-4 text-muted-foreground shrink-0" />
          </Link>
        </div>

        <label
          className={cn(
            'flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm leading-relaxed transition-opacity',
            !canAgree && 'opacity-50'
          )}
        >
          <Checkbox
            checked={agreeChecked}
            onCheckedChange={(checked) => setAgreeChecked(checked === true)}
            disabled={!canAgree}
            className="mt-0.5"
          />
          私は利用規約およびプライバシーポリシーの内容を確認し、同意します。
        </label>
        {revised && (
          <p className="-mt-2 text-xs leading-relaxed text-muted-foreground">
            この同意は、プロ版のお申し込みや有料の契約・お支払いへの同意ではありません。料金が発生することはありません。
          </p>
        )}

        <AlertDialogFooter>
          <Button onClick={handleAgree} disabled={!agreeChecked} className="w-full">
            {revised ? '同意して利用を続ける' : '同意して利用を開始する'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
