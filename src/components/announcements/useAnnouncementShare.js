import { useCallback, useEffect, useRef, useState } from 'react'
import { shareAnnouncement } from '@/lib/announcementShare'

// お知らせの記事の共有と、操作の結果の案内(記事の右上の共有アイコンと、記事の下の「共有」ボタンで共通)。
//   共有の処理は lib/announcementShare.js の shareAnnouncement(OS の共有メニュー → 非対応ならURLのコピー。URLは本番の正規のURL)
//   案内は、操作した場所(source: 'header' | 'actions')の近くに表示する
export const ANNOUNCEMENT_MESSAGES = {
  copied: 'リンクをコピーしました',
  copyFailed: 'リンクをコピーできませんでした。下のURLを長押し(右クリック)してコピーしてください',
  likeFailed: 'いいねを保存できませんでした。通信状況をご確認ください',
  likeConsent: 'いいねするには、最新の利用規約・プライバシーポリシーへの同意が必要です。アプリを開き直して同意の画面をご確認ください',
  likeRateLimited: '短い時間に多くの操作がありました。しばらくしてからお試しください',
  likeStopped: '現在、いいねの受付を停止しています',
  preview: 'Preview では、いいねは保存しません(表示のみ)',
  noSession: 'いいねは、チームに参加または作成すると利用できます',
}

export function useAnnouncementShare(announcement) {
  const [message, setMessage] = useState(null) // { key, source }
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const notify = useCallback((key, source) => {
    setMessage({ key, source })
    clearTimeout(timer.current)
    if (key !== 'copyFailed') timer.current = setTimeout(() => setMessage(null), 3000)
  }, [])

  const { id, title, description } = announcement
  const share = useCallback(
    async (source) => {
      const r = await shareAnnouncement({ id, title, description })
      if (r === 'copied') notify('copied', source)
      else if (r === 'failed') notify('copyFailed', source)
    },
    [id, title, description, notify],
  )

  return { id, message, notify, share }
}
