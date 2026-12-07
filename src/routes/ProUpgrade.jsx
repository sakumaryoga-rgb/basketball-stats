import { Link, useNavigate } from 'react-router-dom'
import { CalendarClock, ChevronLeft, Crown, Link2, Sparkles, Vote } from 'lucide-react'
import { useProPlan } from '@/hooks/useProPlan'
import { CourtLines } from '@/components/fun/CourtLines'
import { Glow } from '@/components/fun/Glow'
import { LoadingState } from '@/components/fun/LoadingState'
import { ProRequestPanel } from '@/components/pro/ProRequestPanel'

// プロ版の機能(提供予定)。実装済みで、プロ版を利用できるチームに提供している機能だけを載せる
const FEATURES = [
  { icon: Vote, title: '練習・大会の参加状況', text: '練習・大会ごとに、参加・未定・不参加・未回答の選手と人数を確認できます' },
  { icon: CalendarClock, title: 'スケジュール調整', text: '選手ごとの参加可能時間と出欠の回答を集め、チーム全体で集まれる日を確認できます' },
  { icon: Link2, title: '回答用の共有リンク', text: 'アプリに参加していない選手からも、リンクから参加可能時間・出欠の回答を集められます' },
]

// プロ版のアップグレード画面(練習・大会の参加状況、TEAMタブから共通で開く)。
// 現在は決済を提供していないため、契約・支払いは行わない(COMING SOON)。開放のリクエストだけを受け付ける
export function ProUpgrade({ teamId }) {
  const navigate = useNavigate()
  const pro = useProPlan(teamId)
  const sourceLabel = pro.source === 'subscription' ? '契約中' : pro.source ? '無料開放中' : ''
  return (
    <div className="flex flex-col gap-4">
      <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/team'))} className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        戻る
      </button>

      <div className="relative overflow-hidden rounded-2xl bg-secondary px-4 py-6 text-secondary-foreground shadow-md animate-rise-in">
        <CourtLines className="text-white/10" />
        <Glow className="-right-16 -top-16 size-52" opacity={0.45} />
        <div className="relative flex flex-col items-start gap-2">
          <span className="flex items-center gap-1.5 font-heading text-[11px] tracking-[0.25em] text-chart-3">
            <Crown className="size-4" />
            BASKETBALL STATS PRO
          </span>
          <h1 className="font-heading text-4xl leading-none tracking-wide">COMING SOON</h1>
          <p className="text-sm leading-relaxed text-secondary-foreground/85">
            チームの出欠・日程調整をもっと便利にするプロ版を、正式な提供開始に向けて準備しています。
          </p>
        </div>
      </div>

      {!pro.loaded ? (
        <LoadingState />
      ) : pro.active ? (
        <p className="flex items-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-3 text-sm font-bold text-emerald-800 dark:text-emerald-300" data-testid="pro-active">
          <Sparkles className="size-4 shrink-0" />
          このチームはプロ版の機能を利用中です{sourceLabel && `(${sourceLabel})`}
        </p>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg tracking-wide">プロ版で提供予定の機能</h2>
        <ul className="flex flex-col gap-2">
          {FEATURES.map((f) => (
            <li key={f.title} className="flex items-start gap-3 rounded-2xl border bg-card p-3 shadow-xs">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <f.icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{f.title}</span>
                <span className="block text-xs leading-relaxed text-muted-foreground">{f.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <p className="rounded-xl bg-muted px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        現在、サービスの提供開始に向けて準備中です。料金や提供開始の時期は決まり次第お知らせします。
        ここでのお申し込み・お支払いはできません。
      </p>

      {pro.loaded && !pro.active && <ProRequestPanel teamId={teamId} backend={pro.backend} readOnly={pro.previewReadOnly} />}

      <Link to="/practice" className="text-center text-xs text-muted-foreground underline">
        PRACTICEに戻る
      </Link>
    </div>
  )
}
