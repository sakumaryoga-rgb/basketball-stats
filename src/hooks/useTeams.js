import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/supabaseClient'

const ACTIVE_TEAM_KEY = 'activeTeamId'

// ログイン中のユーザーが所属している「すべて」のチームを取得し、
// そのうち今画面に表示する「アクティブなチーム」を管理する。
// 1端末が複数チームに所属できるため、単一チームではなく一覧+選択方式にしている。
// sessionLoading: 端末のログイン状態を読み込み中か。読み込み後にセッションがない(まだ匿名ユーザーを
// 作っていない)場合は、所属チーム0件として読み込みを終える(オンボーディングを表示できるようにする)。
export function useTeams(session, sessionLoading = false) {
  const [teams, setTeams] = useState([])
  // 初回の読み込みが終わるまでだけtrue。2回目以降の再取得(参加直後・Realtime等)では、取得中も直前の一覧を表示し続ける
  // (再取得のたびに全画面ローディングへ切り替わり、表示中の画面がアンマウントされるのを防ぐ)
  const [loading, setLoading] = useState(true)
  const [activeTeamId, setActiveTeamId] = useState(() =>
    typeof window !== 'undefined' ? localStorage.getItem(ACTIVE_TEAM_KEY) : null
  )
  // 最後に開始した取得の番号。古い取得の結果が後から届いても、新しい結果を上書きしない
  const requestSeq = useRef(0)

  // 依存はsession全体ではなくuser.idにする。Supabaseは約1時間おきにアクセストークンを
  // 自動更新し、そのたびにonAuthStateChangeで別オブジェクトのsessionが渡ってくる
  // (ユーザー自体は変わっていない)。session全体を依存にしていると、そのたびにここが
  // 再実行され、試合画面(GameDetail)ごとアンマウントされ、試合中のタイマー等がリセットされる不具合があった。
  // userIdOverride: チームへの参加・作成の直後に呼ぶ場合、その処理で確かめたuser_id
  // (匿名ユーザーを作った直後は、Reactのstateのsessionがまだ更新されていないため)
  const refresh = useCallback(async (userIdOverride) => {
    const userId = (typeof userIdOverride === 'string' && userIdOverride) || session?.user?.id
    const seq = ++requestSeq.current
    if (!userId) {
      setTeams([])
      // セッションの読み込み中は、ロード中のまま(loading=true)にしておく。ここでloadingをfalseにすると、
      // セッションが確立した直後の再レンダリングで一瞬「チーム0件」と誤認され、
      // App側の判定が意図せず/onboardingや/gamesへ飛んでしまうバグになるため。
      if (!sessionLoading) setLoading(false)
      return
    }

    const { data, error } = await supabase
      .from('team_members')
      .select('id, joined_at, teams(id, name, icon_url)')
      .eq('user_id', userId)
      .order('joined_at')
    if (seq !== requestSeq.current) return

    if (error) {
      console.error('チーム一覧の取得に失敗しました', error)
      setTeams([])
    } else {
      setTeams(
        (data ?? [])
          .filter((row) => row.teams)
          .map((row) => ({
            ...row.teams,
            myMembershipId: row.id,
          }))
      )
    }
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, sessionLoading])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    if (!session?.user) return
    const channel = supabase
      .channel(`team-members-${session.user.id}-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'team_members', filter: `user_id=eq.${session.user.id}` },
        () => refresh()
      )
      .subscribe()
    return () => supabase.removeChannel(channel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, refresh])

  const activeTeam = useMemo(() => {
    if (teams.length === 0) return null
    return teams.find((t) => t.id === activeTeamId) ?? teams[0]
  }, [teams, activeTeamId])

  function switchTeam(teamId) {
    localStorage.setItem(ACTIVE_TEAM_KEY, teamId)
    setActiveTeamId(teamId)
  }

  return { teams, activeTeam, loading, refresh, switchTeam }
}
