import { Share2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { canonicalAnnouncementUrl } from '@/lib/announcementShare'
import { ANNOUNCEMENT_MESSAGES } from '@/components/announcements/useAnnouncementShare'

// 操作の結果の案内(読み上げ対象)。コピーできなかったときは、URLを選択できる欄を出す。
//   reserveSpace: 案内がないときも1行分の高さを確保する(記事の下のボタンの欄。表示のたびに下の要素が動かないように)
export function AnnouncementShareFeedback({ feedback, source, testId, reserveSpace = false }) {
  const m = feedback.message?.source === source ? feedback.message.key : null
  return (
    <>
      <p
        aria-live="polite"
        role="status"
        className={cn('text-xs text-muted-foreground', reserveSpace ? 'min-h-5' : !m && 'sr-only')}
        data-testid={testId}
      >
        {m ? ANNOUNCEMENT_MESSAGES[m] : ''}
      </p>
      {m === 'copyFailed' && (
        <input
          readOnly
          value={canonicalAnnouncementUrl(feedback.id)}
          onFocus={(e) => e.target.select()}
          aria-label="記事のURL"
          className="w-full min-w-0 rounded-xl border bg-muted/60 px-3 py-2.5 font-latin text-sm"
        />
      )}
    </>
  )
}

// 記事の右上の共有アイコン(文字・背景の塗りつぶしなし。タップできる範囲は 44×44px)。
//   右に負の余白を付けない(画面の幅からはみ出し、記事を左右にスワイプしたときにページが横に動く原因になる)
export function AnnouncementShareIconButton({ feedback, className }) {
  return (
    <button
      type="button"
      onClick={() => feedback.share('header')}
      aria-label="この記事を共有"
      title="この記事を共有"
      data-testid="announcement-share-header"
      className={cn(
        'press inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        className,
      )}
    >
      <Share2 aria-hidden="true" className="size-5" />
    </button>
  )
}
