import { copyText } from '@/lib/clipboard'

// 共有に使う記事のURLは、常に本番の正規のURL(Preview・開発環境・アプリ内ブラウザで開いていても本番のURLを共有する)。
// 記事IDだけを含め、招待トークン・チームID・認証情報・クエリ(?以降)・# 以降は含めない
export const CANONICAL_ORIGIN = 'https://basketball-stats-mu.vercel.app'

export function canonicalAnnouncementUrl(announcementId) {
  return `${CANONICAL_ORIGIN}/announcements/${encodeURIComponent(announcementId)}`
}

// 'shared' | 'copied' | 'cancelled' | 'failed'
//   対応する環境では OS の共有メニュー(Web Share API)、非対応ならURLをクリップボードにコピーする。
//   共有メニューのキャンセル(AbortError)はエラーにしない
export async function shareAnnouncement({ id, title, description }) {
  const url = canonicalAnnouncementUrl(id)
  const data = { title, text: description || title, url }
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))
  if (canShare) {
    try {
      await navigator.share(data)
      return 'shared'
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled'
      // 共有メニューを開けなかった(権限・アプリ内ブラウザの制限など)場合はコピーへ進む
    }
  }
  return (await copyText(url)) ? 'copied' : 'failed'
}
