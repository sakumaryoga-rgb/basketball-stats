// 実行中のデプロイがVercelのPreviewか(Previewも本番のデータベースにつながっている)
export function isPreviewDeployment() {
  if (import.meta.env.VITE_DEPLOY_ENV === 'preview') return true
  if (import.meta.env.VITE_DEPLOY_ENV === 'production') return false
  const host = typeof window !== 'undefined' ? window.location.hostname : ''
  return /^basketball-stats-(?!git-main-)[a-z0-9-]+-sakumaryoga-rgbs-projects\.vercel\.app$/.test(host)
}

// Previewでの書き込み制限(Previewも本番DBにつながっているため、開発・テスト専用チーム以外のデータは変更しない)。
// スケジュール・出欠・練習予定・共有リンク・プロ版の開放リクエストで共通に使う。
// backend: スケジュールのデータ取得先(useScheduleBackend)。feature: get_team_entitlements の有料機能の行(is_test_team を含む)。
// 有料機能の行が取得できない(非公開で未契約など)ときは、テスト専用チームと確認できないため制限する
export function isPreviewReadOnly(backend, feature) {
  return backend === 'supabase' && isPreviewDeployment() && !feature?.is_test_team
}
