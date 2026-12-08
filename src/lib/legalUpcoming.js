// 改定予定の利用規約・プライバシーポリシー(予告版)の表示用の設定。
// 予告版は事前周知のための閲覧専用のページで、まだ効力はない。
//   - 現行の版数(lib/legal.js の TERMS_VERSION・PRIVACY_VERSION)・現行の同意処理には一切関係しない
//   - 予告版を開いても、同意の記録(user_consents)・同意ポップアップの「確認済み」の印(sessionStorage)は作らない
// 正式リリースの日程が決まったら・延期になったら、EFFECTIVE_LABEL を実際の予定に合わせて変更する。
// 正式リリース時は、予告版のページを正式版(/terms・/privacy-policy)への移動に置き換える(docs/announcements.md)。

// 予告版の内容の基準(feature/practice-schedule の利用規約・プライバシーポリシーの版。レビュー済みの文面)
export const UPCOMING_TERMS_VERSION = '2026-12-07'
export const UPCOMING_PRIVACY_VERSION = '2026-12-07-2'

// 施行(効力の発生)の予定。正式リリースの時刻が未定のため、日付と「予定」だけを表示する
export const UPCOMING_EFFECTIVE_LABEL = '2026年12月8日(予定)'
export const UPCOMING_EFFECTIVE_NOTE = '正式リリース(アプリのアップデート)の実施時に効力が発生します。具体的な時刻は決まり次第お知らせします。'

// プライバシーポリシーのうち、有料機能の契約者に関する記載が確定しているか(予告版の基準と同じ。現在は確定前の案)
export const UPCOMING_PRIVACY_PAID_SECTION_FINAL = false
