import { Link } from 'react-router-dom'
import { CalendarClock } from 'lucide-react'
import { REVISED_EFFECTIVE_LABEL, REVISED_EFFECTIVE_NOTE } from '@/lib/legalRevised'

// 版ごとのURLの文書のページの先頭に出す案内(正式リリース後)。施行済みの版であることと、最新の版の確認先を示す。
// 事前周知の時点の「アップデート実施後から適用」の案内は、正式リリース後は出さない
export function RevisedLegalNotice({ currentPath, currentLabel }) {
  return (
    <div role="note" className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm leading-relaxed">
      <p className="flex items-center gap-2 font-bold text-primary">
        <CalendarClock className="size-4 shrink-0" />
        {REVISED_EFFECTIVE_LABEL}施行の{currentLabel}
      </p>
      <p className="text-foreground/90">{REVISED_EFFECTIVE_NOTE}</p>
      <p className="text-foreground/90">
        このページを開いても、内容に同意したことにはなりません。最新の内容は
        <Link to={currentPath} className="font-medium text-primary underline underline-offset-4">
          {currentLabel}
        </Link>
        のページをご確認ください。
      </p>
    </div>
  )
}
