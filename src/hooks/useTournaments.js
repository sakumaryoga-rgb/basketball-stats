import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/supabaseClient'
import { tournamentScheduleAvailable } from '@/lib/scheduleApi'

// 大会の開始・終了時刻(migration 041)を使えるか。null = 確認中
export function useTournamentScheduleAvailable() {
  const [available, setAvailable] = useState(null)
  useEffect(() => {
    let cancelled = false
    tournamentScheduleAvailable().then((ok) => !cancelled && setAvailable(ok))
    return () => {
      cancelled = true
    }
  }, [])
  return available
}

// 大会の作成(GAMES の「大会を作成」と、スケジュールの共有の「予定を作成」で共通)。
// startTime / endTime: 開始・終了時刻('HH:MM' | '')。041 の適用後だけ渡す(未入力は null = 未設定で保存する)
export async function insertTournament(teamId, { name, gameDate, location, periodSystem, startTime, endTime }) {
  const { data, error } = await supabase
    .from('tournaments')
    .insert({
      team_id: teamId,
      name,
      game_date: gameDate,
      location: location || null,
      period_system: periodSystem,
      ...(startTime !== undefined ? { start_time: startTime || null, end_time: endTime || null } : {}),
    })
    .select()
    .single()
  if (error) throw error
  return data
}

// チームの大会(tournament)一覧。GAMEタブは大会単位の一覧になり、各大会の中に
// 複数の公式試合(games.tournament_id経由)をぶら下げる(スクリメージ/シューティングは対象外)
export function useTournaments(teamId) {
  const [tournaments, setTournaments] = useState([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (!teamId) {
      setTournaments([])
      setLoading(false)
      return
    }
    setLoading(true)
    const { data, error } = await supabase
      .from('tournaments')
      .select('*')
      .eq('team_id', teamId)
      .order('created_at', { ascending: false })

    if (error) console.error('大会一覧の取得に失敗しました', error)
    setTournaments(data ?? [])
    setLoading(false)
  }, [teamId])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    if (!teamId) return
    const channel = supabase
      .channel(`tournaments-${teamId}-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tournaments', filter: `team_id=eq.${teamId}` }, () => refresh())
      .subscribe()
    return () => supabase.removeChannel(channel)
  }, [teamId, refresh])

  async function createTournament(fields) {
    const data = await insertTournament(teamId, fields)
    // realtimeの反映を待たず即座に一覧へ反映する(created_at降順なので先頭に追加)
    setTournaments((prev) => [data, ...prev])
    return data
  }

  async function updateTournament(id, patch) {
    setTournaments((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
    const { error } = await supabase.from('tournaments').update(patch).eq('id', id)
    if (error) {
      console.error('大会の更新に失敗しました', error)
      refresh()
      throw error
    }
  }

  async function deleteTournament(id) {
    setTournaments((prev) => prev.filter((t) => t.id !== id))
    const { error } = await supabase.from('tournaments').delete().eq('id', id)
    if (error) {
      console.error('大会の削除に失敗しました', error)
      refresh()
      throw error
    }
  }

  return { tournaments, loading, refresh, createTournament, updateTournament, deleteTournament }
}
