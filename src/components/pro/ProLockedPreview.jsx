import { Link } from 'react-router-dom'
import { Crown, Lock } from 'lucide-react'
import { AttendanceOverview } from '@/components/schedule/AttendanceOverview'

// プロ版を利用できないチーム向けの参加状況のプレビュー。表示するのは固定のダミーデータだけ
// (実際の選手名・出欠・人数は取得しない)。ダミーにグラデーションのぼかしをかけ、下に「プロ版にアップグレードする」を置く
const DUMMY_ROSTER = ['選手A', '選手B', '選手C', '選手D', '選手E', '選手F', '選手G', '選手H'].map((name, i) => ({ id: `dummy-${i}`, name, number: null, position: null }))
const DUMMY_EVENT = { id: 'dummy', game_date: '2000-01-01', start_time: null, end_time: null, location: null }
const DUMMY_KEY = '2000-01-01|||'
const DUMMY_RESPONSES = new Map(
  [
    ['dummy-0', 'yes'],
    ['dummy-1', 'yes'],
    ['dummy-2', 'yes'],
    ['dummy-3', 'maybe'],
    ['dummy-4', 'no'],
  ].map(([id, response]) => [id, { response, schedule_key: DUMMY_KEY }])
)

export function ProLockedPreview({ title = '参加状況' }) {
  return (
    <div className="flex flex-col gap-3" data-testid="pro-locked-preview">
      <div className="relative overflow-hidden rounded-xl" aria-hidden="true">
        <div className="pointer-events-none select-none">
          <AttendanceOverview event={DUMMY_EVENT} roster={DUMMY_ROSTER} responses={DUMMY_RESPONSES} />
        </div>
        {/* 上から下へ強くなるぼかし(グラデーションブラー)と、背景色へのフェード */}
        <div className="absolute inset-0 backdrop-blur-[3px] [mask-image:linear-gradient(to_bottom,rgba(0,0,0,0.55),black_55%)]" />
        <div className="absolute inset-0 bg-gradient-to-b from-card/10 via-card/50 to-card/90" />
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
          <span className="flex size-9 items-center justify-center rounded-full bg-secondary text-secondary-foreground shadow-md">
            <Lock className="size-4" />
          </span>
          <p className="text-xs font-bold">{title}はプロ版の機能です</p>
          <p className="text-[11px] text-muted-foreground">表示中の内容はサンプルです</p>
        </div>
      </div>
      <Link to="/pro" className="press flex h-11 items-center justify-center gap-1.5 rounded-xl bg-secondary text-sm font-bold text-secondary-foreground shadow-sm">
        <Crown className="size-4" />
        プロ版にアップグレードする
      </Link>
    </div>
  )
}
