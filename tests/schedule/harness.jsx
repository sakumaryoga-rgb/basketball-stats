// スケジュール画面の部品(WeekGrid・EventSheet・DayAvailabilitySheet)を、アプリと同じスクロール構造
// (Layoutのヘッダー + PullToRefreshのスクロール領域)の中に、ダミーのデータで表示する検証用ページ。
// tests/schedule/ui.mjs がViteの開発サーバー経由で開いて操作する(本番のDB・APIには接続しない)
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import '@/index.css'
import { PullToRefresh } from '@/components/PullToRefresh'
import { WeekGrid } from '@/components/schedule/WeekGrid'
import { EventSheet } from '@/components/schedule/EventSheet'
import { DayAvailabilitySheet } from '@/components/schedule/DayAvailabilitySheet'
import { FULL_MASK, cycleAllDay, hourCounts, setBlock, toggleBlock, weekDates } from '@/lib/schedule'

const params = new URLSearchParams(location.search)
const mode = params.get('mode') === 'team' ? 'team' : 'me'
const dates = weekDates('2026-12-06') // 12/6(日)〜12/12(土)
const bits = (...hours) => hours.reduce((m, h) => m | (1 << h), 0)
const roster = [
  { id: 'p1', name: '山田', number: 4, position: 'PG' },
  { id: 'p2', name: '佐藤', number: 7, position: 'SF' },
  { id: 'p3', name: '鈴木', number: 11, position: 'C' },
]
// チーム表示の人数上限の確認用: 12/12(土)は120人が終日参加可能
const crowd = Array.from({ length: 120 }, (_, i) => `c${i}`)
const events = [
  { id: 'e1', game_date: '2026-12-09', game_type: 'practice', start_time: '18:00:00', end_time: '20:00:00', location: '区民体育館', opponent_name: '紅白戦' },
  { id: 'e2', game_date: '2026-12-09', game_type: 'practice', start_time: '19:00:00', end_time: '21:00:00', location: '第二体育館', opponent_name: null },
  { id: 'e3', game_date: '2026-12-10', game_type: 'practice', start_time: null, end_time: null, location: null, opponent_name: '時間未定の練習' },
]

function Harness() {
  // p1(入力中のメンバー)の参加可能日時。12/7は以前の1時間単位の入力(18時だけ)、12/8は終日OK、12/11は終日NG
  const [masks, setMasks] = useState(() => new Map([['2026-12-07', bits(18)], ['2026-12-08', FULL_MASK], ['2026-12-11', 0]]))
  const [responses, setResponses] = useState(() => new Map([['e1', new Map([['p2', { response: 'no', schedule_key: '2026-12-09|18:00|20:00|区民体育館' }]])]]))
  const [openEvent, setOpenEvent] = useState(null)
  const [daySheet, setDaySheet] = useState(null)
  const [memberId, setMemberId] = useState('p1') // 出欠を入力する選手(出欠の画面の「切替」で変える)
  window.__state = { masks: Object.fromEntries(masks), responses: Object.fromEntries([...responses].map(([k, v]) => [k, Object.fromEntries([...v].map(([p, r]) => [p, r.response]))])) }

  const setMask = (date, mask) => editMask(date, () => mask)
  // 直前の操作の結果から計算する(アプリの useScheduleDraft と同じく関数形式で更新する)
  const editMask = (date, fn) => setMasks((prev) => {
    const next = new Map(prev)
    const mask = fn(prev.get(date) ?? null)
    if (mask == null) next.delete(date)
    else next.set(date, mask)
    return next
  })
  const countsByDate = new Map(dates.map((d) => {
    const m = new Map(roster.map((p) => [p.id, p.id === 'p1' ? masks.get(d) : d === '2026-12-12' ? FULL_MASK : null]))
    if (d === '2026-12-12') crowd.forEach((id) => m.set(id, FULL_MASK))
    return [d, hourCounts(m, [...roster.map((p) => p.id), ...crowd])]
  }))
  const allDayCountByDate = new Map(dates.map((d) => [d, d === '2026-12-12' ? 123 : masks.get(d) === FULL_MASK ? 1 : 0]))
  const event = events.find((e) => e.id === openEvent) ?? null

  return (
    <div className="app-shell flex flex-col overflow-hidden bg-background" style={{ height: '100svh' }}>
      <header className="h-14 shrink-0 border-b">HEADER</header>
      <main className="mx-auto flex w-full max-w-lg min-h-0 flex-1 flex-col px-4">
        <PullToRefresh onRefresh={async () => {}}>
          <div className="flex flex-col gap-3 py-4">
            <p className="h-40 rounded-xl bg-muted">上部のコンテンツ</p>
            <WeekGrid
              dates={dates}
              mode={mode}
              today="2026-12-08"
              focusDate={null}
              memberMasks={masks}
              countsByDate={countsByDate}
              allDayCountByDate={allDayCountByDate}
              rosterSize={roster.length + crowd.length}
              events={events}
              selected={null}
              onToggleBlock={(date, block) => editMask(date, (cur) => toggleBlock(cur, block))}
              onPaintBlock={(date, block, on) => editMask(date, (cur) => setBlock(cur, block, on))}
              onSelectCell={() => {}}
              onDayAllDay={(date) => editMask(date, cycleAllDay)}
              onDayHeader={(date) => setDaySheet(date)}
              onEventClick={(id) => setOpenEvent(id)}
            />
            <p className="h-[60rem] rounded-xl bg-muted">下部のコンテンツ</p>
          </div>
        </PullToRefresh>
      </main>
      <EventSheet
        key={openEvent ?? 'none'}
        event={event}
        onOpenChange={(next) => !next && setOpenEvent(null)}
        roster={roster}
        masksByPlayer={new Map()}
        responses={responses.get(openEvent) ?? new Map()}
        member={roster.find((p) => p.id === memberId)}
        onSwitchMember={setMemberId}
        onRespond={(ev, playerId, response) => setResponses((prev) => {
          const next = new Map(prev)
          const m = new Map(next.get(ev.id) ?? [])
          if (response) m.set(playerId, { response, schedule_key: `${ev.game_date}|${(ev.start_time ?? '').slice(0, 5)}|${(ev.end_time ?? '').slice(0, 5)}|${ev.location ?? ''}` })
          else m.delete(playerId)
          next.set(ev.id, m)
          return next
        })}
        onUpdate={async () => {}}
      />
      <DayAvailabilitySheet
        date={daySheet}
        member={roster[0]}
        mask={daySheet ? (masks.get(daySheet) ?? null) : null}
        onOpenChange={(next) => !next && setDaySheet(null)}
        onConfirm={(mask) => {
          setMask(daySheet, mask)
          setDaySheet(null)
        }}
        onPickMember={() => {}}
      />
    </div>
  )
}

createRoot(document.getElementById('root')).render(<StrictMode><MemoryRouter><Harness /></MemoryRouter></StrictMode>)
