// 新規の有料契約の受付を始める前に、運営者が実際に確認する項目(コードで管理する。確認したら true にして承認・リリースする)
export const BILLING_LAUNCH_CHECKS = {
  // 独自SMTPを設定し、契約者のメール確認(確認メールの送信・リンクによる確認・別端末からのログイン)が
  // 本番で正常に動作することを確認した
  contractorEmailVerified: false,
  // 特定商取引法に基づく表記の「動作環境」(iPhoneのSafari・AndroidのChrome・パソコンのChrome)で、
  // 申し込み〜スケジュール・出欠の利用〜契約の管理までの動作を実機で確認した
  supportedEnvironmentsVerified: false,
}
