// 機能の有効・無効の設定(ビルド時に決まる)。
//
// お知らせのいいね(Migration 046): 既定は無効。本番・Preview のビルド(Vercel)では環境変数を設定しないため無効になる。
//   無効のとき: ハートボタンを表示せず、いいねの取得・保存の RPC を一切呼ばない(046 が無い本番DBへの不要な 404 も出さない)。
//   有効にするのは、ローカルのテスト(VITE_ANNOUNCEMENT_LIKES=enabled を指定したビルド)と、後続のリリースで
//   046 の本番適用・プライバシーポリシーの改定を終えた後だけ(docs/announcements.md「いいね」)
export const ANNOUNCEMENT_LIKES_ENABLED = import.meta.env.VITE_ANNOUNCEMENT_LIKES === 'enabled'
