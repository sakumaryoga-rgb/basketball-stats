// 利用規約・プライバシーポリシーの版数。内容を実質的に変更した際はこの値を更新することで、
// 既に同意済みの利用者にも同意ポップアップを再表示できる。
export const TERMS_VERSION = '2026-09-08-2'
export const PRIVACY_VERSION = '2026-09-08-2'

// 有料機能利用規約の版数(有料機能の申し込み時にだけ同意を求める。無料機能の利用者には再同意を求めない)。
// api/_lib/billing-shared.js の PAID_TERMS_VERSION と同じ値にする
export const PAID_TERMS_VERSION = '2026-12-05'
// 有料機能利用規約の文面が運営者によって確定したら final を true にする。
// false の間は、サーバー側で新規契約の受付・申し込みを拒否する(api/_lib/billing-readiness.js)
export const PAID_TERMS_STATUS = { final: false }

// プライバシーポリシーの有料機能(契約者情報・Stripeでの決済)に関する記載が運営者によって確定したら true にする。
// false の間は、新規契約の受付・申し込みを拒否する
export const PRIVACY_PAID_SECTION_STATUS = { final: false }

// プライバシーポリシーの最終更新日の表示。スケジュール・出欠に関する記載((7)など)を公開する第1段階のリリース時に、
// 運営者がリリース日へ更新する(PRIVACY_VERSIONは変えないため、無料の利用者に再同意は求めない)
export const PRIVACY_UPDATED_LABEL = '2026年9月8日'
