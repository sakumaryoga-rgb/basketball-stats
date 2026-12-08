// 改定後の利用規約・プライバシーポリシー(版ごとのURLで公開する全文)の表示用の設定。
// 改定後の文書は、アプリのアップデート(正式リリース)の実施後から適用される。それまでは閲覧専用で、効力はない。
//   - 現行の版数(lib/legal.js の TERMS_VERSION・PRIVACY_VERSION)・現行の同意処理・同意の記録には一切関係しない
//   - 改定後の文書のページを開いても、同意の記録(user_consents)・同意ポップアップの「確認済み」の印(sessionStorage)は作らない
// アップデートの日時が変わった(延期した)場合は、REVISED_EFFECTIVE_* を実際の予定に合わせて変更する。
// 正式リリース後の扱い(/terms・/privacy-policy が改定後の版になった後の、版ごとのURLの扱い)は docs/announcements.md を参照。

// 改定後の版(feature/practice-schedule の利用規約・プライバシーポリシーの版。レビュー済みの文面)
export const REVISED_TERMS_VERSION = '2026-12-07'
export const REVISED_PRIVACY_VERSION = '2026-12-07-2'

// 版ごとのURL(版数をそのままパスにする。現行の /terms・/privacy-policy は変更しない)
export const REVISED_TERMS_PATH = `/terms/${REVISED_TERMS_VERSION}`
export const REVISED_PRIVACY_PATH = `/privacy-policy/${REVISED_PRIVACY_VERSION}`

// 適用開始の予定(日本時間)
export const REVISED_EFFECTIVE_LABEL = '2026年12月9日0:00'
export const REVISED_EFFECTIVE_NOTE =
  '改定後の利用規約およびプライバシーポリシーは、2026年12月9日0:00に予定しているアップデートの実施後から適用されます。アップデート実施前までは、現行の利用規約およびプライバシーポリシーが適用されます。'

// プライバシーポリシーのうち、有料機能の契約者に関する記載が確定しているか(改定後の版と同じ。現在は確定前の案)
export const REVISED_PRIVACY_PAID_SECTION_FINAL = false
