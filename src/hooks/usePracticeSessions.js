import { useCallback, useEffect, useMemo, useState } from 'react'
import { useGames } from '@/hooks/useGames'
import { fetchPracticeSessions, practiceSessionsAvailable } from '@/lib/practiceSessions'

// チームの練習(親)と、その中のスクリメージ・シューティング。公式戦(officialGames)もあわせて返す(カレンダー用)。
// 試合(games)はこれまでどおり useGames で取得し(Realtimeの購読は1つだけ)、練習はその変更・画面復帰・自分の操作の後に取り直す。
// available: migration 040 が適用されているか(false のときは仮の練習を表示し、練習の作成・変更はできない)
export function usePracticeSessions(teamId) {
  const { games, loading: gamesLoading, refresh: refreshGames, createGame, deleteGame } = useGames(teamId)
  const [state, setState] = useState({ key: null, sessions: [], error: null })
  const [available, setAvailable] = useState(null)
  const [version, setVersion] = useState(0)
  const gamesKey = games.map((g) => `${g.id}:${g.practice_session_id ?? ''}:${g.game_date}:${g.status}`).join(',')

  useEffect(() => {
    let cancelled = false
    practiceSessionsAvailable().then(
      (ok) => !cancelled && setAvailable(ok),
      () => !cancelled && setAvailable(null)
    )
    return () => {
      cancelled = true
    }
  }, [version])

  useEffect(() => {
    if (!teamId || gamesLoading) return
    let cancelled = false
    fetchPracticeSessions(teamId, games).then(
      (sessions) => !cancelled && setState({ key: teamId, sessions, error: null }),
      (error) => {
        console.error('練習の取得に失敗しました', error)
        if (!cancelled) setState((prev) => ({ ...prev, error }))
      }
    )
    return () => {
      cancelled = true
    }
    // gamesの中身はgamesKeyで比較する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, gamesLoading, gamesKey, version])

  // アプリに戻ってきたときに取り直す(他の端末で作成・変更された練習を反映する)
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && setVersion((v) => v + 1)
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const refresh = useCallback(async () => {
    await refreshGames()
    setVersion((v) => v + 1)
  }, [refreshGames])

  const officialGames = useMemo(() => games.filter((g) => g.game_type === 'official'), [games])
  const loaded = state.key === teamId && !gamesLoading
  return {
    sessions: loaded ? state.sessions : [],
    games,
    officialGames,
    loading: !loaded,
    error: state.error,
    available,
    refresh,
    createGame,
    deleteGame,
  }
}
