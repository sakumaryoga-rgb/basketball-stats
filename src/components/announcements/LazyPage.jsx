import { Suspense } from 'react'
import { Loader2 } from 'lucide-react'

// 分割して読み込む情報ページ(お知らせ・改定後の利用規約など)の表示。読み込み中は画面内にスピナーを出す。
// App.jsx 側の import(Loader2 など)に依存しないよう、この部品の中で完結させている
// (feature/practice-schedule など App.jsx の import が異なるブランチに取り込んでもそのまま動くようにするため)
export function LazyPage({ component: Component }) {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-16">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <Component />
    </Suspense>
  )
}
