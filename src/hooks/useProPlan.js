import { useScheduleBackend } from '@/hooks/useScheduleBackend'
import { useEntitlements } from '@/hooks/useEntitlements'
import { isPreviewReadOnly } from '@/lib/deployEnv'

// プロ版の利用権限。既存の有料機能の基盤(037: 有料契約・無料開放 team_feature_grants・get_team_entitlements)の
// 「スケジュール調整・出欠管理」(schedule)の利用権限をプロ版の権限として使う(新しい課金判定は作らない)。
// 判定はDB(get_team_entitlements。所属確認つき)。参加状況の出欠(event_attendance)もRLSで同じ権限を確認するため、
// 画面の表示だけが権限の制御ではない。チーム名・IDでの例外は作らない(無料開放はADMINの設定のまま)
export const PRO_FEATURE_KEY = 'schedule'

export function useProPlan(teamId) {
  const { backend } = useScheduleBackend()
  const entitlements = useEntitlements(teamId, backend)
  const feature = entitlements.feature(PRO_FEATURE_KEY)
  const active = !!feature?.active
  return {
    loaded: backend != null && entitlements.loaded,
    active,
    // 出欠の取得先(プロ版を利用できるときだけ。利用できないチームでは実データを取得しない)
    attendanceBackend: active ? backend : null,
    source: feature?.source ?? null, // 'subscription' | 'developer' | 'complimentary' | null
    feature,
    backend,
    // Previewでの書き込み制限(SCHEDULEと同じ判定。開発・テスト専用チーム以外は、開放リクエストなどの書き込みをしない)
    previewReadOnly: isPreviewReadOnly(backend, feature),
    // 出欠のメモを保存できるか(メモの保存の停止中・043 の適用前は false)。停止中は新しいメモの入力欄を出さない
    notesSaving: entitlements.notesSaving,
    refresh: entitlements.refresh,
  }
}
