import { lazy, Suspense } from 'react'
import { FullScreenLoading } from '@/components/fun/LoadingState'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useSession } from '@/hooks/useSession'
import { useTeams } from '@/hooks/useTeams'
import { useActiveShareToken } from '@/hooks/useActiveShareToken'
import { usePageViewTracking } from '@/hooks/usePageViewTracking'
import { useErrorTracking } from '@/hooks/useErrorTracking'
import { Onboarding } from '@/routes/Onboarding'
import { Tournaments } from '@/routes/Tournaments'
import { TournamentGames } from '@/routes/TournamentGames'
import { GameDetail } from '@/routes/GameDetail'
import { Practice } from '@/routes/Practice'
import { PracticeSchedule } from '@/routes/PracticeSchedule'
import { PracticeSessionDetail } from '@/routes/PracticeSessionDetail'
import { Billing } from '@/routes/Billing'
import { ProUpgrade } from '@/routes/ProUpgrade'
import { UnpublishedLegalPage } from '@/components/legal/UnpublishedLegalPage'
import { ShootingDetail } from '@/routes/ShootingDetail'
import { Players } from '@/routes/Players'
import { PlayerDetail } from '@/routes/PlayerDetail'
import { Leaders } from '@/routes/Leaders'
import { TeamSettings } from '@/routes/TeamSettings'
import { ContactForm } from '@/routes/ContactForm'
import { ReconsentGate } from '@/components/legal/ReconsentGate'
import { useConsentSync } from '@/hooks/useConsentSync'
import { PrivacyPolicy } from '@/routes/PrivacyPolicy'
import { Terms } from '@/routes/Terms'
import { OperatorInfo } from '@/routes/OperatorInfo'
import { Layout } from '@/components/Layout'
import { InAppBrowserBanner } from '@/components/InAppBrowserBanner'
import { ExternalBrowserGate } from '@/components/ExternalBrowserGate'
import { UpdatePrompt } from '@/components/UpdatePrompt'
import { ANNOUNCED_PRIVACY_PATH, REVISED_PRIVACY_PATH, REVISED_TERMS_PATH } from '@/lib/legalRevised'
import { NEXT_PRIVACY_PATH } from '@/lib/legalNext'
import { LazyPage } from '@/components/announcements/LazyPage'

// ルートの遅延読み込み・アプリの起動時の読み込み表示(全ページ共通のローディング)
function FullScreenLoader() {
  return <FullScreenLoading />
}

// AdminDashboardはRecharts等、一般ユーザー向け画面では使わない依存を含むため、
// 通常のバンドルには含めずlazyで分割する(/adminを開いた時だけ読み込む)。
const AdminDashboard = lazy(() => import('@/routes/AdminDashboard').then((m) => ({ default: m.AdminDashboard })))

// ScoreSheetは印刷専用CSS(@media print)を含み、スコアシートを開いた時だけ
// 必要な機能のため、通常バンドルには含めずlazyで分割する。
// スケジュール共有リンク(/s#トークン)の画面。ログイン・チーム参加をしない独立した画面のため、
// アプリ本体(MainApp: 匿名サインイン・チーム参加)とLINE内ブラウザのゲートの外に置き、別のファイルに分けて読み込む
const SharedSchedule = lazy(() => import('@/routes/SharedSchedule').then((m) => ({ default: m.SharedSchedule })))

const ScoreSheet = lazy(() => import('@/routes/ScoreSheet').then((m) => ({ default: m.ScoreSheet })))

// お知らせ(記事の本文の表示に使う Markdown のライブラリを含む)と、改定後の利用規約・プライバシーポリシー(版ごとのURLで公開する全文)は、
// 開いた時だけ読み込む(通常の画面の読み込み量を増やさないため)
const Announcements = lazy(() => import('@/routes/Announcements').then((m) => ({ default: m.Announcements })))
const AnnouncementDetail = lazy(() => import('@/routes/AnnouncementDetail').then((m) => ({ default: m.AnnouncementDetail })))
const TermsRevised = lazy(() => import('@/routes/TermsRevised').then((m) => ({ default: m.TermsRevised })))
const PrivacyPolicyRevised = lazy(() => import('@/routes/PrivacyPolicyRevised').then((m) => ({ default: m.PrivacyPolicyRevised })))
const PrivacyPolicyAnnounced = lazy(() => import('@/routes/PrivacyPolicyAnnounced').then((m) => ({ default: m.PrivacyPolicyAnnounced })))

// 有料機能利用規約・特定商取引法に基づく表記(確定前の文書)は、決済の提供開始まで一般公開しない(lib/featureFlags.js の PAID_LEGAL_DOCS_PUBLIC)。
// 非公開のビルドでは読み込まず(本文をビルドに含めない)、URL を直接開くと「現在公開していません」の画面にする
const PAID_LEGAL_DOCS_PUBLIC_BUILD = import.meta.env.VITE_PAID_LEGAL_DOCS === 'public'
const PaidTerms = PAID_LEGAL_DOCS_PUBLIC_BUILD ? lazy(() => import('@/routes/legal/PaidTerms').then((m) => ({ default: m.PaidTerms }))) : null
const Tokushoho = PAID_LEGAL_DOCS_PUBLIC_BUILD ? lazy(() => import('@/routes/legal/Tokushoho').then((m) => ({ default: m.Tokushoho }))) : null
// プライバシーポリシーの新版(いいねの記載を加えた版。lib/legalNext.js)は、運営者の承認後に VITE_PRIVACY_NEXT=enabled を設定したビルドだけで公開する。
// 判定はビルド時の値を直接比べる(未設定のビルドでは、新版の本文のファイルを出力しない)
const PRIVACY_NEXT_BUILD = import.meta.env.VITE_PRIVACY_NEXT === 'enabled'
const PrivacyPolicyNext = PRIVACY_NEXT_BUILD ? lazy(() => import('@/routes/PrivacyPolicyNext').then((m) => ({ default: m.PrivacyPolicyNext }))) : null
const legalDocElement = (Doc) => (Doc ? <Suspense fallback={<FullScreenLoader />}><Doc /></Suspense> : <UnpublishedLegalPage />)

// 運営者専用の/adminは、匿名認証・チームセッション(useSession/useTeams)を一切使わない
// 完全に独立した画面のため、それらのフックを呼び出すMainAppとはRoutesの段階で分離する
// (Reactのフック呼び出し順を一定に保つため、コンポーネント内で条件分岐はしない)。
export default function App() {
  return (
    <Routes>
      {/* 有料機能利用規約・特定商取引法に基づく表記は、ログインやチーム参加をしていなくても表示できるよう、アプリ本体(MainApp)の外に置く。
          決済の提供開始までは非公開(公開していない旨の画面) */}
      <Route path="/legal/paid-terms" element={legalDocElement(PaidTerms)} />
      <Route path="/legal/tokushoho" element={legalDocElement(Tokushoho)} />
      {/* 共有リンクの画面から開く利用規約・プライバシーポリシー(ログイン・チーム参加をせずに表示する) */}
      <Route
        path="/legal/terms"
        element={
          <div className="min-h-svh bg-background px-4 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))] text-foreground">
            <div className="mx-auto max-w-lg">
              <Terms standalone />
            </div>
          </div>
        }
      />
      <Route
        path="/legal/privacy"
        element={
          <div className="min-h-svh bg-background px-4 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))] text-foreground">
            <div className="mx-auto max-w-lg">
              {PrivacyPolicyNext ? (
                <Suspense fallback={<FullScreenLoader />}>
                  <PrivacyPolicyNext standalone />
                </Suspense>
              ) : (
                <PrivacyPolicy standalone />
              )}
            </div>
          </div>
        }
      />
      {/* スケジュール共有リンク: 匿名ユーザーを作らず、チームにも参加しない(MainAppとExternalBrowserGateの外) */}
      <Route
        path="/s"
        element={
          <Suspense fallback={<FullScreenLoader />}>
            <SharedSchedule />
          </Suspense>
        }
      />
      <Route
        path="/admin"
        element={
          <Suspense fallback={<FullScreenLoader />}>
            <AdminDashboard />
          </Suspense>
        }
      />
      <Route
        path="/*"
        element={
          <ExternalBrowserGate>
            <MainApp />
          </ExternalBrowserGate>
        }
      />
    </Routes>
  )
}

function MainApp() {
  const location = useLocation()
  const navigate = useNavigate()
  const { session, loading: sessionLoading } = useSession()
  const { teams, activeTeam, loading: teamsLoading, refresh: refreshTeams, switchTeam } = useTeams(session, sessionLoading)
  useActiveShareToken(activeTeam?.id)
  usePageViewTracking(session?.user?.id, activeTeam?.id)
  useErrorTracking(session?.user?.id)
  useConsentSync(session?.user?.id)

  // チームの切り替え。表示するチーム(localStorageのactiveTeamId)を変えるだけで、
  // team_members(所属情報)には触れない。URLに残っている切り替え前チームの共有トークン(?t=)は
  // useActiveShareTokenで保存値より優先されてしまうため外し、切り替え先のトークンに付け替えさせる
  function handleSwitchTeam(teamId, to = location.pathname) {
    switchTeam(teamId)
    navigate({ pathname: to, search: '' }, { replace: true })
  }

  // userId: 参加・作成の処理で確かめたuser_id(ensureAuthUser)。匿名ユーザーを作った直後でも、そのユーザーの所属を読み直す
  async function handleTeamJoined(teamId, userId) {
    await refreshTeams(userId)
    switchTeam(teamId)
  }

  // セッションがない(まだ匿名ユーザーを作っていない)場合も、読み込みが終われば画面を表示する(チーム未所属としてオンボーディングへ)
  if (sessionLoading || teamsLoading) {
    return (
      <>
        <UpdatePrompt />
        <InAppBrowserBanner />
        <FullScreenLoader />
      </>
    )
  }

  return (
    <>
      <UpdatePrompt />
      <InAppBrowserBanner />
      {activeTeam && <ReconsentGate userId={session?.user?.id} />}
      <Routes>
        <Route
          path="/onboarding"
          element={
            <Onboarding
              onTeamJoined={handleTeamJoined}
              hasTeam={!!activeTeam}
              teams={teams}
              activeTeamId={activeTeam?.id}
              onSwitchTeam={handleSwitchTeam}
            />
          }
        />
        <Route
          path="/t/:token"
          element={
            <Onboarding
              onTeamJoined={handleTeamJoined}
              hasTeam={!!activeTeam}
              teams={teams}
              activeTeamId={activeTeam?.id}
              onSwitchTeam={handleSwitchTeam}
            />
          }
        />
        {/* 印刷用A4レイアウト(@media print)を持つ専用ページのため、Layoutの
            固定高さ・overflow:hiddenのapp-shellの外側に置く(印刷時に内容が
            クリップされるのを避けるため) */}
        <Route
          path="/scoresheet/:gameId"
          element={
            <Suspense fallback={<FullScreenLoader />}>
              <ScoreSheet />
            </Suspense>
          }
        />
        <Route element={<Layout teamName={activeTeam?.name} teamIconUrl={activeTeam?.icon_url} />}>
          {/* チーム未所属でも(オンボーディング中の同意ポップアップから遷移できるよう)閲覧できる情報ページ */}
          <Route path="/contact" element={<ContactForm />} />
          <Route path="/privacy-policy" element={PrivacyPolicyNext ? <LazyPage component={PrivacyPolicyNext} /> : <PrivacyPolicy />} />
          {PrivacyPolicyNext && <Route path={NEXT_PRIVACY_PATH} element={<LazyPage component={PrivacyPolicyNext} />} />}
          <Route path="/terms" element={<Terms />} />
          <Route path="/operator" element={<OperatorInfo />} />
          <Route path="/billing" element={<Billing />} />
          {/* お知らせ(運営からの公式のお知らせ)。チームへの所属は不要 */}
          <Route path="/announcements" element={<LazyPage component={Announcements} />} />
          <Route path="/announcements/:id" element={<LazyPage component={AnnouncementDetail} />} />
          {/* 改定後の利用規約・プライバシーポリシー(版ごとのURL。アップデート実施後から適用。同意の判定には使わない) */}
          <Route path={REVISED_TERMS_PATH} element={<LazyPage component={TermsRevised} />} />
          <Route path={REVISED_PRIVACY_PATH} element={<LazyPage component={PrivacyPolicyRevised} />} />
          <Route path={ANNOUNCED_PRIVACY_PATH} element={<LazyPage component={PrivacyPolicyAnnounced} />} />

          {activeTeam && (
            <>
              <Route index element={<Navigate to="/games" replace />} />
              <Route path="/games" element={<Tournaments teamId={activeTeam.id} />} />
              <Route
                path="/games/t/:tournamentId"
                element={<TournamentGames teamId={activeTeam.id} />}
              />
              <Route path="/games/:id" element={<GameDetail teamId={activeTeam.id} />} />
              <Route path="/practice" element={<Practice teamId={activeTeam.id} />} />
              <Route path="/practice/schedule" element={<PracticeSchedule teamId={activeTeam.id} teamName={activeTeam.name} />} />
              <Route path="/practice/sessions/:id" element={<PracticeSessionDetail teamId={activeTeam.id} />} />
              <Route path="/shooting/:id" element={<ShootingDetail teamId={activeTeam.id} />} />
              <Route
                path="/players"
                element={<Players teamId={activeTeam.id} teams={teams} />}
              />
              <Route path="/players/:id" element={<PlayerDetail teamId={activeTeam.id} />} />
              <Route path="/leaders" element={<Leaders teamId={activeTeam.id} />} />
              {/* プロ版のアップグレード画面(練習・大会の参加状況・TEAMタブから共通で開く。決済は行わない) */}
              <Route path="/pro" element={<ProUpgrade teamId={activeTeam.id} />} />
              <Route
                path="/team"
                element={<TeamSettings team={activeTeam} teams={teams} onTeamUpdated={refreshTeams} onSwitchTeam={handleSwitchTeam} />}
              />
            </>
          )}
          <Route
            path="*"
            element={
              <Navigate
                to={{ pathname: activeTeam ? '/games' : '/onboarding', search: location.search }}
                replace
              />
            }
          />
        </Route>
      </Routes>
    </>
  )
}
