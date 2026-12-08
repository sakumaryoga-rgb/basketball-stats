import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { PAID_LEGAL_DOCS_PUBLIC } from '@/lib/featureFlags'

// 有料機能利用規約・特定商取引法に基づく表記は、公開している場合だけ(lib/featureFlags.js の PAID_LEGAL_DOCS_PUBLIC)
export const LEGAL_LINKS = [
  { to: '/terms', label: '利用規約' },
  { to: '/legal/paid-terms', label: '有料機能利用規約', paid: true },
  { to: '/privacy-policy', label: 'プライバシーポリシー' },
  { to: '/legal/tokushoho', label: '特定商取引法に基づく表記', paid: true },
].filter((l) => !l.paid || PAID_LEGAL_DOCS_PUBLIC)

// 法務ページ(有料機能利用規約・特定商取引法に基づく表記)の共通の枠。
// ログインやチームへの参加をしていなくても表示できるよう、アプリの認証・チーム情報を使わずに単独で表示する
export function LegalShell({ title, updated, notice, children }) {
  const navigate = useNavigate()
  return (
    <div className="min-h-svh bg-background text-foreground">
      <header className="border-b pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-lg items-center gap-2 px-4 py-3">
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
            className="flex items-center gap-1 text-sm text-muted-foreground"
          >
            <ChevronLeft className="size-4" />
            戻る
          </button>
          <span className="ml-auto font-heading text-sm tracking-wider">BASKETBALL STATS</span>
        </div>
      </header>
      <main className="mx-auto flex max-w-lg flex-col gap-5 px-4 pt-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
        <div>
          <h1 className="font-heading text-2xl tracking-wide">{title}</h1>
          {updated && <p className="mt-1 text-xs text-muted-foreground">{updated}</p>}
        </div>
        {notice}
        {children}
        <nav aria-label="規約・ポリシー" className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t pt-4 text-xs text-muted-foreground">
          {LEGAL_LINKS.map((l) => (
            <Link key={l.to} to={l.to} className="underline">
              {l.label}
            </Link>
          ))}
        </nav>
      </main>
    </div>
  )
}

export function LegalSection({ title, children }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="font-medium">{title}</h2>
      <div className="flex flex-col gap-2 text-sm leading-relaxed text-muted-foreground">{children}</div>
    </section>
  )
}

export function DraftNotice({ children }) {
  return <p className="rounded-xl border border-dashed border-amber-500 bg-amber-400/10 px-3 py-2 text-xs font-bold text-amber-800 dark:text-amber-300">{children}</p>
}
