import { cn } from '@/lib/utils'
import { categoryLabel, formatAnnouncementDate, isoString } from '@/lib/announcements'

// 未読の印(赤いドット)。色だけに頼らないよう、読み上げ用の文字も付ける
export function UnreadDot({ className, label = '未読' }) {
  return (
    <span className={cn('inline-flex size-2 shrink-0 rounded-full bg-primary', className)}>
      <span className="sr-only">{label}</span>
    </span>
  )
}

// カテゴリと公開日の行。カテゴリは英字の見出し用フォントで、色は「重要なお知らせ」だけをアクセントにする
export function AnnouncementMetaLine({ announcement, showUpdated = false, className }) {
  const a = announcement
  return (
    <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground', className)}>
      <span
        title={categoryLabel(a.category)}
        className={cn('font-heading text-[13px] leading-none tracking-[0.08em]', a.category === 'IMPORTANT' ? 'text-primary' : 'text-secondary dark:text-foreground')}
      >
        {a.category}
      </span>
      <span aria-hidden="true" className="text-border">|</span>
      <time dateTime={isoString(a.publishedTime)} className="tabular-nums">
        {formatAnnouncementDate(a.publishedTime)}
      </time>
      {showUpdated && a.updatedTime != null && a.updatedTime > a.publishedTime && (
        <span className="tabular-nums">
          (更新: <time dateTime={isoString(a.updatedTime)}>{formatAnnouncementDate(a.updatedTime)}</time>)
        </span>
      )}
    </div>
  )
}
