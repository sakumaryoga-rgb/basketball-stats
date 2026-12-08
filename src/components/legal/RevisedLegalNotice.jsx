import { Link } from 'react-router-dom'
import { CalendarClock } from 'lucide-react'
import { REVISED_EFFECTIVE_NOTE } from '@/lib/legalRevised'

// 改定後の文書のページの先頭に出す案内。アップデートの実施後から適用され、それまでは現行の文書が適用されることを明記する
export function RevisedLegalNotice({ currentPath, currentLabel }) {
  return (
    <div role="note" className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm leading-relaxed">
      <p className="flex items-center gap-2 font-bold text-primary">
        <CalendarClock className="size-4 shrink-0" />
        改定後の{currentLabel}(アップデート実施後から適用)
      </p>
      <p className="text-foreground/90">{REVISED_EFFECTIVE_NOTE}</p>
      <p className="text-foreground/90">
        アップデートの実施後、アプリを開いたときに、改定後の利用規約およびプライバシーポリシーへの同意をお願いします。このページを開いても、改定後の内容に同意したことにはなりません。
      </p>
      <p className="text-foreground/90">
        現在適用されている内容は
        <Link to={currentPath} className="font-medium text-primary underline underline-offset-4">
          現行の{currentLabel}
        </Link>
        をご確認ください。
      </p>
    </div>
  )
}
