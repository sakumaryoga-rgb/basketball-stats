// 実際のSCHEDULE画面(PracticeSchedule)を、ローカルのPostgREST(本番ではない)に向けたSupabaseクライアントで表示する検証用ページ。
// tests/schedule/live.mjs が、通信の遅延・失敗・応答の順番を操作しながら開く
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import '@/index.css'
import { PracticeSchedule } from '@/routes/PracticeSchedule'

const q = new URLSearchParams(location.search)
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <MemoryRouter initialEntries={[`/practice/schedule?date=${q.get('date')}`]}>
      <div className="mx-auto max-w-lg p-4">
        <Routes>
          <Route path="/practice/schedule" element={<PracticeSchedule teamId={q.get('team')} teamName="TEAM A" />} />
        </Routes>
      </div>
    </MemoryRouter>
  </StrictMode>
)
