import { Link } from 'react-router-dom'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowUpRight } from 'lucide-react'
import { classifyLink, isSafeImagePath, safeUrlTransform } from '@/lib/announcementSchema'

// お知らせの本文(Markdown)の表示。
// 安全のため:
//   - 本文中の HTML は表示も実行もしない(skipHtml。rehype-raw などの HTML を有効にするプラグインは使わない)
//   - React の要素として組み立てるため、dangerouslySetInnerHTML は使わない
//   - 使える要素を下の ALLOWED_ELEMENTS に限る(それ以外は中身の文字だけを残す)
//   - リンクはアプリ内のパス・https/http・mailto・ページ内の # だけ(javascript: などはリンクにしない)
//   - 画像はアプリ内の静的ファイル(/announcements/…)だけ(外部の画像・data: は表示しない)
//   - 外部リンクは新しいタブで開き、rel="noopener noreferrer" を付ける

const ALLOWED_ELEMENTS = [
  'p', 'br', 'strong', 'em', 'del', 'a', 'img',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'input',
  'blockquote', 'hr', 'code', 'pre',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'section', 'sup',
]

function isImageOnlyParagraph(node) {
  const kids = node?.children ?? []
  const meaningful = kids.filter((c) => !(c.type === 'text' && !c.value.trim()))
  return meaningful.length > 0 && meaningful.every((c) => c.type === 'element' && c.tagName === 'img')
}

function makeComponents(images) {
  return {
    h1: ({ children }) => <h2 className="mt-10 mb-3 text-lg font-bold leading-snug tracking-tight first:mt-0">{children}</h2>,
    h2: ({ children }) => <h2 className="mt-10 mb-3 text-lg font-bold leading-snug tracking-tight first:mt-0">{children}</h2>,
    h3: ({ children }) => <h3 className="mt-7 mb-2 text-base font-bold leading-snug first:mt-0">{children}</h3>,
    h4: ({ children }) => <h4 className="mt-6 mb-2 text-[15px] font-bold leading-snug">{children}</h4>,
    h5: ({ children }) => <h5 className="mt-5 mb-1.5 text-sm font-bold">{children}</h5>,
    h6: ({ children }) => <h6 className="mt-5 mb-1.5 text-sm font-bold text-muted-foreground">{children}</h6>,
    p: ({ node, children }) =>
      isImageOnlyParagraph(node) ? <div className="my-6 flex flex-col gap-6">{children}</div> : <p className="my-4">{children}</p>,
    strong: ({ children }) => <strong className="font-bold text-foreground">{children}</strong>,
    ul: ({ children, className }) => (
      <ul className={className?.includes('contains-task-list') ? 'my-4 flex flex-col gap-1.5 pl-1' : 'my-4 flex list-disc flex-col gap-1.5 pl-5 marker:text-muted-foreground'}>{children}</ul>
    ),
    ol: ({ children, start }) => <ol start={start} className="my-4 flex list-decimal flex-col gap-1.5 pl-5 marker:text-muted-foreground">{children}</ol>,
    li: ({ children }) => <li className="pl-0.5 [&>p]:my-1">{children}</li>,
    input: ({ checked }) => <input type="checkbox" checked={!!checked} disabled readOnly className="mr-2 align-middle" />,
    blockquote: ({ children }) => <blockquote className="my-5 border-l-2 border-primary/40 pl-4 text-muted-foreground [&>p]:my-2">{children}</blockquote>,
    hr: () => <hr className="my-8 border-border" />,
    code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.875em]">{children}</code>,
    pre: ({ children }) => <pre className="my-5 overflow-x-auto overscroll-x-contain rounded-lg bg-muted p-3 text-sm leading-relaxed [&_code]:bg-transparent [&_code]:p-0">{children}</pre>,
    table: ({ children }) => (
      // スマートフォンでもページが横にはみ出さないよう、表の幅は本文の幅に収め、セルの中で折り返す。
      // 3列の表(新旧の比較表など)は列の幅を 1/4・1/4・1/2 に固定し、説明の長い列が細くならないようにする。
      // それ以外の表は内容に合わせた列の幅のままで、列が非常に多い表だけ表の枠の中で横にスクロールする
      <div className="my-5 max-w-full overflow-x-auto overscroll-x-contain rounded-lg border">
        <table className="w-full border-collapse text-[13px] leading-relaxed sm:text-sm [&:has(th:nth-child(3):last-child)]:table-fixed [&:has(th:nth-child(3):last-child)_th:nth-child(-n+2)]:w-1/4">
          {children}
        </table>
      </div>
    ),
    th: ({ children, style }) => <th style={style} className="border-b bg-muted/60 px-2.5 py-2 text-left align-bottom font-bold break-words sm:px-3">{children}</th>,
    td: ({ children, style }) => (
      <td style={style} className="border-b px-2.5 py-2 align-top break-words first:font-medium first:text-foreground [tr:last-child>&]:border-b-0 sm:px-3">
        {children}
      </td>
    ),
    section: ({ children }) => <section className="mt-10 border-t pt-4 text-sm text-muted-foreground [&_h2]:sr-only">{children}</section>,
    a: ({ href, children }) => <SafeLink href={href}>{children}</SafeLink>,
    img: ({ src, alt, title }) => {
      if (!isSafeImagePath(src)) return null
      const size = images?.[src]
      return (
        <figure className="flex flex-col gap-2">
          <img
            src={src}
            alt={alt ?? ''}
            width={size?.[0]}
            height={size?.[1]}
            loading="lazy"
            decoding="async"
            className="h-auto w-full max-w-full rounded-xl border bg-muted/40"
          />
          {title && <figcaption className="text-center text-xs leading-relaxed text-muted-foreground">{title}</figcaption>}
        </figure>
      )
    },
  }
}

function SafeLink({ href, children, className = 'font-medium text-primary underline underline-offset-4 decoration-primary/30 hover:decoration-primary' }) {
  const kind = classifyLink(href)
  if (kind === 'internal') {
    return (
      <Link to={href} className={className}>
        {children}
      </Link>
    )
  }
  if (kind === 'external') {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
        <ArrowUpRight aria-hidden="true" className="ml-0.5 inline size-3.5 align-[-0.1em]" />
        <span className="sr-only">(外部サイトを新しいタブで開きます)</span>
      </a>
    )
  }
  if (kind === 'mailto' || kind === 'anchor') {
    return (
      <a href={href} className={className}>
        {children}
      </a>
    )
  }
  return <span>{children}</span>
}

export function AnnouncementBody({ markdown, images }) {
  return (
    <div className="announcement-body text-[15px] leading-[1.9] text-foreground/90 break-words">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        allowedElements={ALLOWED_ELEMENTS}
        unwrapDisallowed
        urlTransform={safeUrlTransform}
        components={makeComponents(images)}
      >
        {markdown}
      </Markdown>
    </div>
  )
}
