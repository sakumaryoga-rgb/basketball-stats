// PRACTICEのカレンダー(PracticeHeatmap)と、SCHEDULEの出欠入力画面(EventSheet + useAttendance)を同じ画面に並べる検証用ページ。
// tests/schedule/sync.mjs が、ローカルのPostgREST(本番ではない)に向けたSupabaseクライアントで開いて操作する
import { StrictMode, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import '@/index.css'
import { supabase } from '@/supabaseClient'
import { PracticeHeatmap } from '@/components/fun/PracticeHeatmap'
import { EventSheet } from '@/components/schedule/EventSheet'
import { useAttendance } from '@/hooks/useAttendance'
import { attendanceSummary } from '@/lib/schedule'
import { teamRoster } from '@/lib/roster'

const TEAM = new URLSearchParams(location.search).get('team')

function Harness() {
  const [games, setGames] = useState([])
  const [players, setPlayers] = useState([])
  const [openId, setOpenId] = useState(null)
  useEffect(() => {
    supabase.from('games').select('*').eq('team_id', TEAM).in('game_type', ['practice', 'shooting']).then(({ data }) => setGames(data ?? []))
    supabase.from('players').select('*').eq('team_id', TEAM).then(({ data }) => setPlayers(data ?? []))
  }, [])
  const roster = useMemo(() => teamRoster(players), [players])
  const attendance = useAttendance(games.length ? 'supabase' : null, TEAM, games, roster)
  const open = games.find((g) => g.id === openId) ?? null
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-3 p-4">
      <div data-testid="heatmap"><PracticeHeatmap sessions={games} teamId={TEAM} roster={roster} availabilityBackend="supabase" /></div>
      <div data-testid="heatmap-free"><PracticeHeatmap sessions={games} teamId={TEAM} roster={roster} availabilityBackend={null} /></div>
      <ul>
        {games.map((g) => (
          <li key={g.id}>
            <button type="button" onClick={() => setOpenId(g.id)}>open {g.opponent_name}</button>
            <span data-testid={`schedule-yes-${g.opponent_name}`}>{attendanceSummary(roster, attendance.byEvent.get(g.id) ?? new Map(), g).groups.yes.length}</span>
          </li>
        ))}
      </ul>
      {/* SCHEDULE画面と同じく、出欠入力画面は自分の useAttendance で保存する(カレンダーとは別のインスタンス) */}
      <EventSheet
        key={openId ?? 'none'}
        event={open}
        onOpenChange={(next) => !next && setOpenId(null)}
        roster={roster}
        masksByPlayer={new Map()}
        responses={attendance.byEvent.get(openId) ?? new Map()}
        member={roster[0]}
        onRespond={attendance.respond}
        onUpdate={async () => {}}
      />
    </div>
  )
}

createRoot(document.getElementById('root')).render(<StrictMode><MemoryRouter><Harness /></MemoryRouter></StrictMode>)
