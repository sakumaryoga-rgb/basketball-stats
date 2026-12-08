import { Link } from 'react-router-dom'
import { CalendarClock } from 'lucide-react'
import { UPCOMING_EFFECTIVE_LABEL, UPCOMING_EFFECTIVE_NOTE } from '@/lib/legalUpcoming'

// 予告版のページの先頭に出す案内。まだ効力がなく、現在は現行の文書が適用されることを明記する
export function UpcomingLegalNotice({ currentPath, currentLabel }) {
  return (
    <div role="note" className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm leading-relaxed">
      <p className="flex items-center gap-2 font-bold text-primary">
        <CalendarClock className="size-4 shrink-0" />
        予告版(まだ効力は発生していません)
      </p>
      <p className="text-foreground/90">
        このページは、改定を予定している{currentLabel}を事前にご確認いただくための予告版です。施行予定日: {UPCOMING_EFFECTIVE_LABEL}。{UPCOMING_EFFECTIVE_NOTE}
      </p>
      <p className="text-foreground/90">
        改定の効力が発生するまでは、
        <Link to={currentPath} className="font-medium text-primary underline underline-offset-4">
          現行の{currentLabel}
        </Link>
        が適用されます。このページを開いても、改定後の内容に同意したことにはなりません。
      </p>
    </div>
  )
}
