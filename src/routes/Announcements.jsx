import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useAnnouncements } from '@/lib/announcementReadState'
import { AnnouncementMetaLine, UnreadDot } from '@/components/announcements/AnnouncementMeta'

// お知らせの一覧(新しい順)。チームへの所属・ログインは不要(利用規約などと同じ情報ページ)
export function Announcements() {
  const navigate = useNavigate()
  const { list, readIds, unreadCount } = useAnnouncements()

  return (
    <div className="flex flex-col gap-5">
      <button onClick={() => navigate('/games')} className="flex items-center gap-1 self-start text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        戻る
      </button>

      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-heading tracking-wide">お知らせ</h1>
          <p className="mt-1 text-xs text-muted-foreground">BASKETBALL STATS の運営からのお知らせです</p>
        </div>
        {unreadCount > 0 && (
          <span className="mb-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <UnreadDot label="" />
            未読 {unreadCount}件
          </span>
        )}
      </div>

      {list.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">現在、お知らせはありません</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((a) => {
            const unread = !readIds.has(a.id)
            return (
              <li key={a.id}>
                <Link
                  to={`/announcements/${a.id}`}
                  className="press group flex flex-col overflow-hidden rounded-xl border bg-card transition-colors hover:bg-muted/40"
                >
                  {a.coverImage && (
                    // 記事のメインビジュアル。文字やロゴが切れないよう、切り抜かずに元の縦横比のまま表示する
                    <img
                      src={a.coverImage}
                      alt=""
                      width={a.images?.[a.coverImage]?.[0]}
                      height={a.images?.[a.coverImage]?.[1]}
                      loading="lazy"
                      decoding="async"
                      className="h-auto w-full border-b bg-muted/40"
                    />
                  )}
                  <div className="flex items-stretch gap-3 p-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <AnnouncementMetaLine announcement={a} />
                      <h2 className="flex items-start gap-2 text-[15px] font-bold leading-snug">
                        {unread && <UnreadDot className="mt-[0.45em]" />}
                        <span className="line-clamp-2">{a.title}</span>
                      </h2>
                      <p className="line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">{a.description}</p>
                    </div>
                    <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
