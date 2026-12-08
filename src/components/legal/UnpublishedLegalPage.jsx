import { Link } from 'react-router-dom'

// 公開していない文書(有料機能利用規約・特定商取引法に基づく表記)の URL を直接開いたときの画面。
// ログイン・チームへの参加・匿名ユーザーの作成をしない(アプリ本体の外で表示する)
export function UnpublishedLegalPage() {
  return (
    <div className="min-h-svh bg-background px-4 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))] text-foreground">
      <main className="mx-auto flex max-w-lg flex-col gap-4">
        <span className="font-heading text-sm tracking-wider">BASKETBALL STATS</span>
        <h1 className="text-xl font-bold">このページは現在公開していません</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          有料機能のお申し込み・お支払いは受け付けていません。現在の利用条件は、利用規約とプライバシーポリシーをご確認ください。
        </p>
        <nav className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <Link to="/terms" className="text-primary underline underline-offset-4">利用規約</Link>
          <Link to="/privacy-policy" className="text-primary underline underline-offset-4">プライバシーポリシー</Link>
          <Link to="/" className="text-primary underline underline-offset-4">アプリへ戻る</Link>
        </nav>
      </main>
    </div>
  )
}
