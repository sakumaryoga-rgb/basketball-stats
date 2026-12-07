// 利用規約・プライバシーポリシーの版数。内容を実質的に変更した際はこの値を更新することで、
// 既に同意済みの利用者にも同意ポップアップを再表示できる。
// 2026-12-07: スケジュール調整・出欠管理(利用条件のある機能)・共有リンク・出欠のメモ・ページの表示の記録の記載を追加し、
// 既存の利用者にも再同意を求める(チームに参加済みの利用者は ReconsentGate、未参加はオンボーディング)。
// 版数は改定を識別するためのIDで、公開日(下の *_UPDATED_LABEL)とは別に管理する(公開日がずれても版数は変えない)
// 2026-12-07-2(プライバシーポリシーのみ): 同意の記録の保存・利用目的、エラーの記録の表現を追記(公開前の文面の変更のため、版を分ける)
export const TERMS_VERSION = '2026-12-07'
export const PRIVACY_VERSION = '2026-12-07-2'

// 利用規約・プライバシーポリシーの最終更新日の表示。本番への公開(main へのマージ・本番リリース)の日に、運営者が実際の公開日へ更新する
// (版数は変えないため、Previewで同意済みの利用者に重ねて同意を求めることはない)
export const TERMS_UPDATED_LABEL = '2026年12月7日'

// 有料機能利用規約の版数(有料機能の申し込み時にだけ同意を求める。無料機能の利用者には再同意を求めない)。
// api/_lib/billing-shared.js の PAID_TERMS_VERSION と同じ値にする
// 2026-12-07: 確定前の案の表示(月額制を仮定した検討段階の案)・第10条(保存期間はプライバシーポリシーを参照)を変更
export const PAID_TERMS_VERSION = '2026-12-07'
// 有料機能利用規約の文面が運営者によって確定したら final を true にする。
// false の間は、サーバー側で新規契約の受付・申し込みを拒否する(api/_lib/billing-readiness.js)
export const PAID_TERMS_STATUS = { final: false }

// プライバシーポリシーの有料機能(契約者情報・Stripeでの決済)に関する記載が運営者によって確定したら true にする。
// false の間は、新規契約の受付・申し込みを拒否する
export const PRIVACY_PAID_SECTION_STATUS = { final: false }

export const PRIVACY_UPDATED_LABEL = '2026年12月7日'
