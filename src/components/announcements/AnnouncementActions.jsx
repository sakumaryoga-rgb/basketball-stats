import { Share2 } from 'lucide-react'
import { AnnouncementLikeButton } from '@/components/announcements/AnnouncementLikeButton'
import { AnnouncementShareFeedback } from '@/components/announcements/AnnouncementShareControls'
import { useLoadAnnouncementLikes } from '@/lib/announcementLikeStore'

const buttonClass =
  'press inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted/40 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

// お知らせの記事のいいね・共有。記事の本文の下に表示する。
//   いいね: AnnouncementLikeButton(状態は一覧と共通: lib/announcementLikeStore.js)。機能が無効(本番の既定)のときは表示せず、RPC も呼ばない
//   共有: OS の共有メニュー(非対応ならURLのコピー)。共有するURLは本番の正規のURL。処理と案内は記事の右上の共有アイコンと共通
//         (feedback = useAnnouncementShare の結果。AnnouncementDetail で1つだけ作る)
export function AnnouncementActions({ announcement, feedback }) {
  const id = announcement.id
  useLoadAnnouncementLikes([id])

  return (
    <section aria-label="この記事へのアクション" className="flex flex-col gap-2 border-t pt-5">
      <div className="flex items-center gap-2">
        <AnnouncementLikeButton id={id} onMessage={(key) => feedback.notify(key, 'actions')} />
        <button type="button" onClick={() => feedback.share('actions')} data-testid="announcement-share" className={buttonClass}>
          <Share2 aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <span>共有</span>
        </button>
      </div>
      <AnnouncementShareFeedback feedback={feedback} source="actions" testId="announcement-action-message" reserveSpace />
    </section>
  )
}
