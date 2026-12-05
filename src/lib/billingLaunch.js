// 新規の有料契約の受付を始める前に、運営者が実際に確認する項目(コードで管理する。確認したら true にして承認・リリースする)
export const BILLING_LAUNCH_CHECKS = {
  // 独自SMTPを設定し、契約者のメール確認(確認メールの送信・リンクによる確認・別端末からのログイン)が
  // 本番で正常に動作することを確認した
  contractorEmailVerified: false,
}
