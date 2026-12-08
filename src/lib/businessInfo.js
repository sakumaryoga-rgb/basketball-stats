// 特定商取引法に基づく表記に載せる事業者情報。運営者が確定した内容だけを記入する。
//
// ・未確定の項目は null のままにする(画面には「確定前」と表示し、新規契約の受付もサーバー側で拒否される)。
// ・所在地・電話番号は、消費者庁の特定商取引法ガイド(通信販売広告Q&A Q17)とStripeの案内に基づき、
//   「請求があれば遅滞なく開示する」旨の表示で省略する(DISCLOSE_ON_REQUEST)。この方式は、実際に請求へ
//   遅滞なく対応できる体制を整えたことを運営者が確認して disclosureProcessReady を true にするまで、有効な設定として扱わない。
// ・公開しない住所・電話番号は、このファイルを含むソースコード・GitHub・環境変数・JavaScriptのバンドルに書かない。
export const DISCLOSE_ON_REQUEST = 'disclose_on_request'

export const DISCLOSURE_ON_REQUEST_TEXT =
  'ご請求いただいた場合、遅滞なく書面または電子メールにて開示いたします。記載のメールアドレスまでお問い合わせください。'

export const BUSINESS_INFO = {
  serviceName: 'BASKETBALL STATS',
  sellerName: null, // 販売事業者(運営者の戸籍上の氏名)。運営者の確認後に記入
  representative: null, // 運営統括責任者(運営者の氏名)。運営者の確認後に記入
  address: DISCLOSE_ON_REQUEST, // 所在地(請求があれば開示)
  phone: DISCLOSE_ON_REQUEST, // 電話番号(請求があれば開示)
  email: null, // 問い合わせ先メールアドレス(既存のサポート用アドレスを予定。運営者の確認後に記入)
  disclosureProcessReady: false, // 所在地・電話番号の開示請求に遅滞なく対応できる体制が整ったら true
}

function filled(value) {
  return typeof value === 'string' && value.trim() !== '' && value !== DISCLOSE_ON_REQUEST
}

function filledOrOnRequest(value, info) {
  if (value === DISCLOSE_ON_REQUEST) return info.disclosureProcessReady === true
  return filled(value)
}

// 項目ごとの状態(管理画面の準備状況・画面表示用)
export function businessInfoIssues(info = BUSINESS_INFO) {
  const issues = []
  if (!filled(info.sellerName)) issues.push('販売事業者')
  if (!filled(info.representative)) issues.push('運営統括責任者')
  if (!filled(info.email)) issues.push('メールアドレス')
  if (!filledOrOnRequest(info.address, info)) issues.push(info.address === DISCLOSE_ON_REQUEST ? '所在地(開示請求への対応体制)' : '所在地')
  if (!filledOrOnRequest(info.phone, info)) issues.push(info.phone === DISCLOSE_ON_REQUEST ? '電話番号(開示請求への対応体制)' : '電話番号')
  return issues
}

export function isBusinessInfoComplete(info = BUSINESS_INFO) {
  return businessInfoIssues(info).length === 0
}
