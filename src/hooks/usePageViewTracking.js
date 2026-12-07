import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { supabase } from '@/supabaseClient'
import { normalizeLogPath } from '@/lib/logPath'
import { isPreviewDeployment } from '@/lib/deployEnv'

// pathnameが変わった時だけ1PVとして記録する(query string等は含めない)。
// visibility/focus/滞在時間/スクロール等は計測しない。
export function usePageViewTracking(userId, teamId) {
  const location = useLocation()
  const pathname = location.pathname

  useEffect(() => {
    if (!userId) return
    // 画面の種別だけを記録する(招待URLのトークン・IDは伏せる。lib/logPath.js)
    const path = normalizeLogPath(pathname)
    // Preview は本番DBにつながるため記録しない(確認はブラウザのコンソールで行う)
    if (isPreviewDeployment()) {
      console.debug('[preview] page_views は記録しません', path)
      return
    }
    supabase
      .from('page_views')
      .insert({ user_id: userId, team_id: teamId ?? null, path })
      .then(({ error }) => {
        if (error) console.error('PVの記録に失敗しました', error)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, userId])
}
