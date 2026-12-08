// 機能の有効・無効の設定(ビルド時に決まる)。
//
// お知らせのいいね(Migration 046): 既定は無効。本番・Preview のビルド(Vercel)では環境変数を設定しないため無効になる。
//   無効のとき: ハートボタンを表示せず、いいねの取得・保存の RPC を一切呼ばない(046 が無い本番DBへの不要な 404 も出さない)。
//   有効にするのは、ローカルのテスト(VITE_ANNOUNCEMENT_LIKES=enabled を指定したビルド)と、後続のリリースで
//   046 の本番適用・プライバシーポリシーの改定を終えた後だけ(docs/announcements.md「いいね」)
export const ANNOUNCEMENT_LIKES_ENABLED = import.meta.env.VITE_ANNOUNCEMENT_LIKES === 'enabled'

// 有料機能利用規約(/legal/paid-terms)・特定商取引法に基づく表記(/legal/tokushoho)の一般公開: 既定は非公開。
//   どちらも決済の提供開始に向けた「確定前」の文書のため、決済・有料契約を開始するまでは公開しない(メニュー・画面のリンクも出さない)。
//   非公開のとき、URL を直接開くと「現在公開していません」の画面になり、文書の本文はビルドにも含めない(App.jsx で読み込まない)。
//   文書の原本(src/routes/legal/)は、決済の実装時に使う開発資料として残す。ローカルの確認だけ VITE_PAID_LEGAL_DOCS=public でビルドする。
//   ※ App.jsx の読み込みの判定は、ビルドで不要なコードを除くため、同じ条件を import.meta.env で直接書いている(この値と一致させる)
export const PAID_LEGAL_DOCS_PUBLIC = import.meta.env.VITE_PAID_LEGAL_DOCS === 'public'
