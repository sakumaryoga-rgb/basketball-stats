import { useEffect, useState } from 'react'

// 未提出の変更があるときに、画面を離れる前に確認する。
//   ・ブラウザの再読み込み・タブを閉じる・別のサイトへの移動: beforeunload(確認の表示はブラウザが行う)
//   ・アプリ内のリンク(戻る・下のタブなど): クリックを先に受け取って止め、確認後に移動する(pendingHref → confirm)
// ブラウザの「戻る」操作・iPhoneのスワイプでの戻るは、現在のルーター(BrowserRouter)では止められない
export function useLeaveGuard(dirty) {
  const [pendingHref, setPendingHref] = useState(null)
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    const onClick = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      e.preventDefault()
      e.stopPropagation()
      setPendingHref(`${url.pathname}${url.search}${url.hash}`)
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [dirty])
  return { pendingHref, clear: () => setPendingHref(null) }
}
