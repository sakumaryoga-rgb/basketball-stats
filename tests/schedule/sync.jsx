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
import { useScheduleDraft } from '@/hooks/useScheduleDraft'
import { attendanceSummary, scheduleKey } from '@/lib/schedule'
import { teamRoster } from '@/lib/roster'
import { sessionAsEvent } from '@/lib/practiceSessions'

const TEAM = new URLSearchParams(location.search).get('team')

// 練習(親)ごとの予定。テストで押すボタンの名前は、練習の中のスクリメージ・シューティングの名前(なければ練習の場所)
function Harness() {
  const [sessions, setSessions] = useState([])
  const [players, setPlayers] = useState([])
  const [openId, setOpenId] = useState(null)
  const [memberId, setMemberId] = useState(null)
  const [submits, setSubmits] = useState(0)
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
  // SCHEDULE画面と同じく、回答は画面の中だけに持ち、提出で保存する
  const draft = useScheduleDraft({ backend: 'supabase', teamId: TEAM })
  const member = roster.find((p) => p.id === memberId) ?? roster[0] ?? null
  const savedResponse = (ev, playerId) => {
    const row = attendance.byEvent.get(ev.id)?.get(playerId)
    return row && row.schedule_key === scheduleKey(ev) ? row.response : null
  }
  const responsesFor = (ev) => {
    const map = new Map(attendance.byEvent.get(ev.id) ?? new Map())
    for (const p of roster) {
      if (!draft.hasResponseDraft(ev.id, p.id)) continue
      const v = draft.responseOf(ev.id, p.id, null)
      if (v) map.set(p.id, { response: v, schedule_key: scheduleKey(ev) })
      else map.delete(p.id)
    }
    return map
  }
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
      <button
        type="button"
        onClick={async () => {
          await draft.submit(() => attendance.refresh())
          setSubmits((n) => n + 1)
        }}
      >
        submit
      </button>
      <span data-testid="submit-count">{submits}</span>
      {/* SCHEDULE画面と同じく、出欠入力画面の回答は提出で保存する(カレンダーとは別の useAttendance) */}
      <EventSheet
        key={openId ?? 'none'}
        event={open}
        onOpenChange={(next) => !next && setOpenId(null)}
        roster={roster}
        masksByPlayer={new Map()}
        responses={open ? responsesFor(open) : new Map()}
        member={member}
        onSwitchMember={setMemberId}
        onRespond={(ev, playerId, response) => draft.setResponse(ev, playerId, savedResponse(ev, playerId), response)}
        onUpdate={async () => {}}
      />
    </div>
  )
}

createRoot(document.getElementById('root')).render(<StrictMode><MemoryRouter><Harness /></MemoryRouter></StrictMode>)
