import { Heart } from 'lucide-react'
import { cn } from '@/lib/utils'
import { toggleAnnouncementLike, useAnnouncementLike } from '@/lib/announcementLikeStore'
import { ANNOUNCEMENT_LIKES_ENABLED } from '@/lib/featureFlags'

// いいねのボタン(ハートと合計数)。未選択はグレーのアウトライン、選択中は赤の塗りつぶし。
//   variant 'outlined': 記事の下(枠付き) / 'plain': 一覧のカードの右下(枠・背景なし。タップできる範囲は 44px 以上)
//   機能が無効・046 が未適用・記事が未登録・取得の失敗のときは何も表示しない
export function AnnouncementLikeButton({ id, variant = 'outlined', onMessage, testId = 'announcement-like', className }) {
  const like = useAnnouncementLike(id)
  if (!ANNOUNCEMENT_LIKES_ENABLED || (like.status !== 'ok' && like.status !== 'loading')) return null

  async function handleClick(e) {
    e.preventDefault()
    e.stopPropagation()
    const key = await toggleAnnouncementLike(id)
    if (key) onMessage?.(key)
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={like.busy || like.status !== 'ok'}
      aria-pressed={like.liked}
      aria-busy={like.busy}
      aria-label={like.liked ? `いいねを取り消す(現在 ${like.count} 件)` : `いいねする(現在 ${like.count} 件)`}
      data-testid={testId}
      data-announcement-id={id}
      className={cn(
        'press inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full text-sm font-medium text-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        variant === 'outlined' ? 'border bg-card px-4 hover:bg-muted/40' : 'px-3 hover:bg-muted/40',
        className,
      )}
    >
      <Heart aria-hidden="true" className={cn('size-5 shrink-0', like.liked ? 'fill-red-500 text-red-500' : 'text-muted-foreground')} />
      <span className="min-w-[1ch] tabular-nums" data-testid={`${testId}-count`}>
        {like.status === 'ok' ? like.count : ''}
      </span>
    </button>
  )
}
