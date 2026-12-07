// 実行中のデプロイがVercelのPreviewか(Previewも本番のデータベースにつながっている)
export function isPreviewDeployment() {
  if (import.meta.env.VITE_DEPLOY_ENV === 'preview') return true
  if (import.meta.env.VITE_DEPLOY_ENV === 'production') return false
  const host = typeof window !== 'undefined' ? window.location.hostname : ''
  return /^basketball-stats-(?!git-main-)[a-z0-9-]+-sakumaryoga-rgbs-projects\.vercel\.app$/.test(host)
}
