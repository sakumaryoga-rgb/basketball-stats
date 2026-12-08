import { LEGAL_EFFECTIVE_LABEL } from './legal.js'

// 版ごとのURLで公開する利用規約・プライバシーポリシー(版 2026-12-07・2026-12-07-2)の全文の表示用の設定。
// 正式リリース(このブランチの本番反映)の後の状態: この版は施行済みで、/terms・/privacy-policy と同じ内容。
// (以下は事前周知の時点の説明)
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

// 施行日(正式アップデートの実施日。lib/legal.js の LEGAL_EFFECTIVE_LABEL と同じ)。
// 正式リリース後は、版ごとのページに「適用前」の案内を出さず、施行済みの版であることを示す
export const REVISED_EFFECTIVE_LABEL = LEGAL_EFFECTIVE_LABEL
export const REVISED_EFFECTIVE_NOTE = `この版は、${LEGAL_EFFECTIVE_LABEL}のアップデートから施行されています。`

// プライバシーポリシーのうち、有料機能の契約者に関する記載が確定しているか(改定後の版と同じ。現在は確定前の案)
export const REVISED_PRIVACY_PAID_SECTION_FINAL = false
