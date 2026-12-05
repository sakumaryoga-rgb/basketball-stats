// 特定商取引法に基づく表記に載せる事業者情報。
// 運営者が確定した内容だけを記入する(未確定の項目は null のままにし、画面には「公開前に記入」と表示する)。
// すべて記入されるまでは、管理ダッシュボードで新規契約の受付を開始しないこと。
export const BUSINESS_INFO = {
  sellerName: null, // 販売事業者(氏名または名称)
  representative: null, // 運営責任者
  address: null, // 所在地(個人の場合、請求があれば遅滞なく開示する旨の記載で省略できるかは運営者が判断する)
  phone: null, // 電話番号(同上)
  email: null, // 問い合わせ先メールアドレス
}

export function isBusinessInfoComplete() {
  return Object.values(BUSINESS_INFO).every((v) => typeof v === 'string' && v.trim() !== '')
}
