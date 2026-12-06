import { EmptyState } from '@/components/fun/EmptyState'

// 全ページ共通のローディング表示(ボールのアニメーション)。データの読み込み中に、空状態(「まだ〜がありません」)や
// 白い画面の代わりに出す。新しいページ・画面でも、独自のローディングを作らずにこれを使う(CLAUDE.md の開発ルール)。
//   ・ページ内の読み込み: <LoadingState />
//   ・画面全体(ルートの遅延読み込み・アプリの起動時・共有リンクなどの独立した画面): <FullScreenLoading />
// セルの選択などの軽い操作では表示しない(初回の取得・画面の切り替え時だけ)
export function LoadingState({ description }) {
  return <EmptyState title="読み込み中..." description={description} />
}

export function FullScreenLoading({ description }) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-background text-foreground" role="status" aria-live="polite">
      <LoadingState description={description} />
    </div>
  )
}
