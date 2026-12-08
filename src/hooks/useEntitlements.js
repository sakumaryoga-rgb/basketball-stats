import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/supabaseClient'
import { fetchAttendanceNoteStatus } from '@/lib/scheduleApi'

const DEMO_PLAN_KEY = 'scheduleDemoPlan'

// デモモード(Preview・開発環境)で確認する契約状態: 'subscription' | 'developer' | 'free'
export function readDemoPlan() {
  try {
    return localStorage.getItem(DEMO_PLAN_KEY) || 'subscription'
  } catch {
    return 'subscription'
  }
}

export function writeDemoPlan(plan) {
  try {
    localStorage.setItem(DEMO_PLAN_KEY, plan)
  } catch {
    // 保存できない環境では既定値のまま
  }
  window.dispatchEvent(new Event('schedule-demo-plan'))
}

function demoFeature(plan) {
  const now = Date.now()
  return {
    feature_key: 'schedule',
    name: 'スケジュール調整・出欠管理',
    // デモでも料金は表示しない(料金・提供開始の時期は未定。申し込みの受付前の表示)
    price_jpy: null,
    is_public: true,
    accepting_new: false,
    service_enabled: true,
    active: plan !== 'free',
    source: plan === 'free' ? null : plan,
    access_until: plan === 'subscription' ? new Date(now + 20 * 86400000).toISOString() : null,
    cancel_at_period_end: false,
    subscription_status: plan === 'subscription' ? 'active' : null,
    is_owner: plan === 'subscription',
    checkout_pending: false,
    demo: true,
  }
}

// チームの有料機能の利用状況(public.get_team_entitlements)。
// 取得できない場合(通信エラー・未設定)は利用できないものとして扱う(フェイルクローズ)。
// チームを切り替えた直後は前のチームの結果を使わない。
// 出欠のメモを保存できるか(notesSaving。メモの保存の停止中・043 の適用前は false)も、同じタイミング
// (画面を開いたとき・チームの切り替え・アプリに戻ったとき・refresh)で一緒に取得する
export function useEntitlements(teamId, backend) {
  const [state, setState] = useState({ teamId: null, features: [], error: null, loaded: false, notesSaving: false })
  const [demoPlan, setDemoPlan] = useState(readDemoPlan)

  const refresh = useCallback(async () => {
    if (!teamId || !backend) return
    if (backend === 'demo') {
      setState({ teamId, features: [demoFeature(readDemoPlan())], error: null, loaded: true, notesSaving: true })
      return
    }
    if (backend !== 'supabase') {
      setState({ teamId, features: [], error: backend, loaded: true, notesSaving: false })
      return
    }
    const [{ data, error }, notesSaving] = await Promise.all([
      supabase.rpc('get_team_entitlements', { p_team_id: teamId }),
      fetchAttendanceNoteStatus(backend),
    ])
    if (error) {
      console.error('有料機能の利用状況の取得に失敗しました', error)
      setState({ teamId, features: [], error, loaded: true, notesSaving: false })
      return
    }
    setState({ teamId, features: data ?? [], error: null, loaded: true, notesSaving })
  }, [teamId, backend])

  useEffect(() => {
    refresh()
  }, [refresh, demoPlan])

  useEffect(() => {
    const onDemo = () => setDemoPlan(readDemoPlan())
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    window.addEventListener('schedule-demo-plan', onDemo)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('schedule-demo-plan', onDemo)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  const current = state.teamId === teamId ? state : { features: [], error: null, loaded: false, notesSaving: false }
  const feature = (key) => current.features.find((f) => f.feature_key === key) ?? null
  return { loaded: current.loaded, error: current.error, feature, refresh, demoPlan, notesSaving: current.notesSaving }
}
