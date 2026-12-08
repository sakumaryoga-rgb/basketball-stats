import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { LoadingState } from '@/components/fun/LoadingState'
import { getAnnouncement, loadAnnouncementBody } from '@/lib/announcements'
import { markAnnouncementRead, useNow } from '@/lib/announcementReadState'
import { AnnouncementBody } from '@/components/announcements/AnnouncementBody'
import { AnnouncementMetaLine } from '@/components/announcements/AnnouncementMeta'
import { AnnouncementActions } from '@/components/announcements/AnnouncementActions'

function BackToList() {
  return (
    <Link to="/announcements" className="flex items-center gap-1 self-start text-sm text-muted-foreground">
      <ChevronLeft className="size-4" />
      お知らせ一覧
    </Link>
  )
}

// お知らせの記事の詳細。本文の表示に使う Markdown のライブラリはこの画面だけで使うため、App.jsx で分割して読み込む。
// 本文を表示できた時点で、この端末でその記事を既読にする
export function AnnouncementDetail() {
  const { id } = useParams()
  const now = useNow()
  const announcement = getAnnouncement(id, now)
  const [state, setState] = useState({ id: null, body: null, error: false })
  const [attempt, setAttempt] = useState(0)

  const aid = announcement?.id ?? null

  useEffect(() => {
    if (!aid) return
    let cancelled = false
    loadAnnouncementBody(aid)
      .then((body) => !cancelled && setState({ id: aid, body, error: body == null }))
      .catch(() => !cancelled && setState({ id: aid, body: null, error: true }))
    return () => {
      cancelled = true
    }
  }, [aid, attempt])

  const loaded = aid != null && state.id === aid && state.body != null
  useEffect(() => {
    if (loaded) markAnnouncementRead(aid)
  }, [loaded, aid])

  if (!announcement) {
    return (
      <div className="flex flex-col gap-5">
        <BackToList />
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-12 text-center">
          <p className="font-medium">お知らせが見つかりません</p>
          <p className="text-sm leading-relaxed text-muted-foreground">URL が正しくないか、掲載が終了した可能性があります。</p>
          <Link to="/announcements" className="mt-1 text-sm font-medium text-primary">
            お知らせ一覧へ
          </Link>
        </div>
      </div>
    )
  }

  const failed = state.id === announcement.id && state.error

  return (
    <article className="flex flex-col gap-5 pb-6">
      <BackToList />

      <header className="flex flex-col gap-3">
        <AnnouncementMetaLine announcement={announcement} showUpdated />
        <h1 className="text-[1.5rem] font-bold leading-[1.45] tracking-tight text-balance">{announcement.title}</h1>
      </header>

      {announcement.coverImage && (
        <img
          src={announcement.coverImage}
          alt={announcement.coverAlt ?? ''}
          width={announcement.images?.[announcement.coverImage]?.[0]}
          height={announcement.images?.[announcement.coverImage]?.[1]}
          decoding="async"
          className="h-auto w-full max-w-full rounded-xl border bg-muted/40"
        />
      )}

      <div className="border-t pt-1">
        {loaded ? (
          <AnnouncementBody markdown={state.body} images={announcement.images} />
        ) : failed ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center text-sm text-muted-foreground">
            <p>本文を読み込めませんでした。通信状況をご確認ください。</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="font-medium text-primary">
              再読み込み
            </button>
          </div>
        ) : (
          <LoadingState />
        )}
      </div>

      {/* いいね・共有(本文を表示できてから) */}
      {loaded && <AnnouncementActions announcement={announcement} />}

      {loaded && announcement.links.length > 0 && (
        <section className="flex flex-col gap-2 border-t pt-5">
          <h2 className="text-sm font-bold">関連リンク</h2>
          <ul className="flex flex-col gap-2">
            {announcement.links.map((l) => (
              <li key={`${l.label}-${l.url}`}>
                <RelatedLink link={l} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}

function RelatedLink({ link }) {
  const className = 'press flex items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm hover:bg-muted/40'
  if (link.kind === 'internal') {
    return (
      <Link to={link.url} className={className}>
        <span className="flex-1">{link.label}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    )
  }
  return (
    <a href={link.url} target="_blank" rel="noopener noreferrer" className={className}>
      <span className="flex-1">{link.label}</span>
      <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
      <span className="sr-only">(外部サイトを新しいタブで開きます)</span>
    </a>
  )
}
