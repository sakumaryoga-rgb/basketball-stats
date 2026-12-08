import { Suspense } from 'react'
import { FullScreenLoading } from '@/components/fun/LoadingState'

// 分割して読み込む情報ページ(お知らせ・改定後の利用規約など)の表示。
// 読み込み中は全ページ共通のローディング(CLAUDE.md: ルートの遅延読み込みの fallback は FullScreenLoading)を出す
export function LazyPage({ component: Component }) {
  return (
    <Suspense fallback={<FullScreenLoading />}>
      <Component />
    </Suspense>
  )
}
