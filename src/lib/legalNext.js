// プライバシーポリシーの新版(確定版。運営者の決定 2026-12-10): お知らせの「いいね」(Migration 046)、日付を選んだ共有リンク(047)、
// 未定の回答・回答画面の表示形式(048)に関する記載を加えた版。版 2026-12-10-1・施行日 2026年12月10日。
// v23.4.1 の正式リリース(VITE_PRIVACY_NEXT=enabled のデプロイ)で公開する。それまでは公開しない。
// 既存の版 2026-12-07-3(routes/PrivacyPolicy.jsx・PrivacyPolicyRevised.jsx)は変更しない。
//
// 施行の手順(正式リリースの日。詳細は docs/release/release-23.4.1.md の「6. 正式リリースの手順」):
//   1. 版・更新日・施行日は確定済み(2026-12-10)。正式リリースが 2026年12月10日 より後になる場合は、施行日を実際のリリース日に直す(版は変えない)
//   2. 本番のビルドの環境変数に VITE_PRIVACY_NEXT=enabled を設定して公開する(デプロイ1)
//      → lib/legal.js の PRIVACY_VERSION が新版になり、既存の再同意の仕組み(ReconsentGate・オンボーディングの同意)で新版への同意を求める。
//        同意は端末と user_consents に記録する(通信の失敗時は端末に未記録として残し、次の起動・通信の復旧で記録し直す: lib/consent.js)
//      → /privacy-policy が新版の本文になり、版ごとのURL /privacy-policy/<NEXT_PRIVACY_VERSION> でも公開する
//   3. 新版に同意できることを確かめてから、supabase/ops/046_set_required_consent.sql → 046_resume_like_writes.sql(新版への同意の記録がなければ中断する)
//   4. 記事 2026-12-08-update の追記を公開し、VITE_ANNOUNCEMENT_LIKES=enabled を加えてデプロイする(デプロイ2)
// VITE_PRIVACY_NEXT が未設定のビルドには、新版の本文を含めない(App.jsx で読み込まない)。
export const NEXT_PRIVACY_VERSION = '2026-12-10-1' // 版(確定。施行後に変えない)
export const NEXT_PRIVACY_UPDATED_LABEL = '2026年12月10日' // 文書を更新した日(確定)
export const NEXT_PRIVACY_EFFECTIVE_LABEL = '2026年12月10日' // 施行日(確定。v23.4.1 の正式リリース日)
export const NEXT_PRIVACY_PATH = `/privacy-policy/${NEXT_PRIVACY_VERSION}`

// ブラウザ(Vite のビルド時の値)と、サーバー(Vercel の関数・テストの Node.js。process.env)の両方で同じ判定をする
const viteEnv = typeof import.meta !== 'undefined' ? import.meta.env : undefined
const nodeEnv = typeof process !== 'undefined' ? process.env : undefined
export const PRIVACY_NEXT_ENABLED = (viteEnv?.VITE_PRIVACY_NEXT ?? nodeEnv?.VITE_PRIVACY_NEXT) === 'enabled'
