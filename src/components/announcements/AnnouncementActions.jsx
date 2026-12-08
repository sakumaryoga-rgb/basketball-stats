import { useEffect, useRef, useState } from 'react'
import { Heart, Share2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { fetchAnnouncementLike, likeWriteAvailability, setAnnouncementLike } from '@/lib/announcementLikes'
import { ANNOUNCEMENT_LIKES_ENABLED } from '@/lib/featureFlags'
import { AnnouncementShareFeedback } from '@/components/announcements/AnnouncementShareControls'

const buttonClass =
  'press inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted/40 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

// お知らせの記事のいいね・共有。記事の本文の下に表示する。
//   いいね: ハート(未選択はアウトライン、選択中は赤の塗りつぶし)と合計数。押した結果をその場で反映し、保存に失敗したら元に戻す。
//           保存中は次の操作を受け付けない(連打・通信中の重複を防ぐ)。機能が無効(本番の既定)・046 が未適用・記事が未登録のときは表示しない
//   共有: OS の共有メニュー(非対応ならURLのコピー)。共有するURLは本番の正規のURL。処理と案内は記事の右上の共有アイコンと共通
//         (feedback = useAnnouncementShare の結果。AnnouncementDetail で1つだけ作る)
export function AnnouncementActions({ announcement, feedback }) {
  const id = announcement.id
  const [like, setLike] = useState({ id: null, status: 'loading', count: 0, liked: false })
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  useEffect(() => {
    // いいねが無効(本番の既定)のときは取得しない(RPC を呼ばない)
    if (!ANNOUNCEMENT_LIKES_ENABLED) return undefined
    let cancelled = false
    fetchAnnouncementLike(id)
      .then((r) => !cancelled && setLike({ id, status: r.status, count: r.count ?? 0, liked: !!r.liked }))
      .catch(() => !cancelled && setLike({ id, status: 'error', count: 0, liked: false }))
    return () => {
      cancelled = true
    }
  }, [id])

  const notify = (key) => feedback.notify(key, 'actions')

  async function handleLike() {
    if (busyRef.current || like.status !== 'ok') return
    busyRef.current = true
    setBusy(true)
    try {
      const availability = await likeWriteAvailability()
      if (availability !== 'ok') {
        notify(availability === 'preview' ? 'preview' : 'noSession')
        return
      }
      const before = like
      const next = !before.liked
      setLike({ ...before, liked: next, count: Math.max(0, before.count + (next ? 1 : -1)) })
      const r = await setAnnouncementLike(id, next).catch(() => ({ status: 'error' }))
      if (r.status === 'ok') setLike({ id, status: 'ok', count: r.count, liked: r.liked })
      else {
        setLike(before)
        notify('likeFailed')
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const current = like.id === id ? like : { status: 'loading', count: 0, liked: false }
  const showLike = ANNOUNCEMENT_LIKES_ENABLED && (current.status === 'ok' || current.status === 'loading')

  return (
    <section aria-label="この記事へのアクション" className="flex flex-col gap-2 border-t pt-5">
      <div className="flex items-center gap-2">
        {showLike && (
          <button
            type="button"
            onClick={handleLike}
            disabled={busy || current.status !== 'ok'}
            aria-pressed={current.liked}
            aria-busy={busy}
            aria-label={current.liked ? `いいねを取り消す(現在 ${current.count} 件)` : `いいねする(現在 ${current.count} 件)`}
            data-testid="announcement-like"
            className={buttonClass}
          >
            <Heart
              aria-hidden="true"
              className={cn('size-5 shrink-0', current.liked ? 'fill-red-500 text-red-500' : 'text-muted-foreground')}
            />
            <span className="min-w-[1ch] tabular-nums" data-testid="announcement-like-count">
              {current.status === 'ok' ? current.count : ''}
            </span>
          </button>
        )}
        <button type="button" onClick={() => feedback.share('actions')} data-testid="announcement-share" className={buttonClass}>
          <Share2 aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <span>共有</span>
        </button>
      </div>
      <AnnouncementShareFeedback feedback={feedback} source="actions" testId="announcement-action-message" reserveSpace />
    </section>
  )
}

