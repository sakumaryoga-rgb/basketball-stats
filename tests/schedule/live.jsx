// 実際のSCHEDULE画面(PracticeSchedule)を、ローカルのPostgREST(本番ではない)に向けたSupabaseクライアントで表示する検証用ページ。
// tests/schedule/live.mjs が、通信の遅延・失敗・応答の順番を操作しながら開く
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Navigate, Route, Routes } from 'react-router-dom'
import '@/index.css'
import { PracticeSchedule } from '@/routes/PracticeSchedule'

const q = new URLSearchParams(location.search)
function BackToSchedule({ date }) {
  window.__practiceVisits = (window.__practiceVisits ?? 0) + 1
  return <Navigate to={`/practice/schedule?date=${date}`} replace />
}
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <MemoryRouter initialEntries={[`/practice/schedule?date=${q.get('date')}${q.get('mode') ? `&mode=${q.get('mode')}` : ''}`]}>
      <div className="mx-auto max-w-lg p-4">
        <Routes>
          <Route path="/practice/schedule" element={<PracticeSchedule teamId={q.get('team')} teamName="TEAM A" />} />
          {/* 提出完了後の移動先(PRACTICE)。移動したことを記録して、検証を続けるためにSCHEDULEへ戻す */}
          <Route path="/practice" element={<BackToSchedule date={q.get('date')} />} />
        </Routes>
      </div>
    </MemoryRouter>
  </StrictMode>
)
