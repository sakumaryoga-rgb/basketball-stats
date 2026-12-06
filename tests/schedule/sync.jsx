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
import { sessionAsEvent } from '@/lib/practiceSessions'

const TEAM = new URLSearchParams(location.search).get('team')

// 練習(親)ごとの予定。テストで押すボタンの名前は、練習の中のスクリメージ・シューティングの名前(なければ練習の場所)
function Harness() {
  const [sessions, setSessions] = useState([])
  const [players, setPlayers] = useState([])
  const [openId, setOpenId] = useState(null)
  useEffect(() => {
    Promise.all([
      supabase.from('practice_sessions').select('*').eq('team_id', TEAM),
      supabase.from('games').select('*').eq('team_id', TEAM).in('game_type', ['practice', 'shooting']),
    ]).then(([s, g]) => {
      const games = g.data ?? []
      setSessions(
        (s.data ?? []).map((x) => {
          const list = games.filter((gm) => gm.practice_session_id === x.id).sort((a, b) => a.opponent_name?.localeCompare(b.opponent_name ?? '') ?? 0)
          return { ...x, games: list, label: list.map((gm) => gm.opponent_name).filter(Boolean).join('+') || x.location || x.id }
        })
      )
    })
    supabase.from('players').select('*').eq('team_id', TEAM).then(({ data }) => setPlayers(data ?? []))
  }, [])
  const roster = useMemo(() => teamRoster(players), [players])
  const events = useMemo(() => sessions.map((x) => ({ ...sessionAsEvent(x), label: x.label })), [sessions])
  const attendance = useAttendance(events.length ? 'supabase' : null, TEAM, events, roster)
  const open = events.find((g) => g.id === openId) ?? null
  const held = useMemo(() => new Set(), [])
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-3 p-4">
      <div data-testid="heatmap"><PracticeHeatmap sessions={sessions} heldIds={held} teamId={TEAM} roster={roster} availabilityBackend="supabase" /></div>
      <div data-testid="heatmap-free"><PracticeHeatmap sessions={sessions} heldIds={held} teamId={TEAM} roster={roster} availabilityBackend={null} /></div>
      <ul>
        {events.map((g) => (
          <li key={g.id}>
            <button type="button" onClick={() => setOpenId(g.id)}>open {g.label}</button>
            <span data-testid={`schedule-yes-${g.label}`}>{attendanceSummary(roster, attendance.byEvent.get(g.id) ?? new Map(), g).groups.yes.length}</span>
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
