// プライバシーポリシーの新版(案): お知らせの「いいね」(Migration 046)に関する記載を加えた版。
// 運営者の承認・施行日の決定までは公開も施行もしない。既存の版 2026-12-07-3(routes/PrivacyPolicy.jsx・PrivacyPolicyRevised.jsx)は変更しない。
//
// 施行の手順(運営者の承認後):
//   1. NEXT_PRIVACY_VERSION・NEXT_PRIVACY_UPDATED_LABEL・NEXT_PRIVACY_EFFECTIVE_LABEL を確定した値にする(版は施行後に変えない)
//   2. 本番のビルドの環境変数に VITE_PRIVACY_NEXT=enabled を設定して公開する
//      → lib/legal.js の PRIVACY_VERSION が新版になり、既存の再同意の仕組み(ReconsentGate・オンボーディングの同意)で新版への同意を求める。
//        同意は端末と user_consents に記録する(通信の失敗時は端末に未記録として残し、次の起動・通信の復旧で記録し直す: lib/consent.js)
//      → /privacy-policy が新版の本文になり、版ごとのURL /privacy-policy/<NEXT_PRIVACY_VERSION> でも公開する
//   3. supabase/ops/046_set_required_consent.sql で、いいねに必要な版を新版にする
//   4. supabase/ops/046_resume_like_writes.sql で、いいねの受付を始める
// VITE_PRIVACY_NEXT が未設定のビルドには、新版の本文を含めない(App.jsx で読み込まない)。
export const NEXT_PRIVACY_VERSION = '2026-12-10-1' // 仮の版(承認時に確定する)
export const NEXT_PRIVACY_UPDATED_LABEL = '2026年12月10日' // 文書を更新した日(案の作成日。承認時に確定する)
export const NEXT_PRIVACY_EFFECTIVE_LABEL = '' // 施行日(運営者の承認後に決める。空の間は「未定」と表示する)
export const NEXT_PRIVACY_PATH = `/privacy-policy/${NEXT_PRIVACY_VERSION}`

// ブラウザ(Vite のビルド時の値)と、サーバー(Vercel の関数・テストの Node.js。process.env)の両方で同じ判定をする
const viteEnv = typeof import.meta !== 'undefined' ? import.meta.env : undefined
const nodeEnv = typeof process !== 'undefined' ? process.env : undefined
export const PRIVACY_NEXT_ENABLED = (viteEnv?.VITE_PRIVACY_NEXT ?? nodeEnv?.VITE_PRIVACY_NEXT) === 'enabled'
