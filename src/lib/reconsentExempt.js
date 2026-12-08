// 再同意の画面(ReconsentGate)を出さない画面。文書を確認できるよう、利用規約・プライバシーポリシー・お問い合わせ・運用元情報・
// オンボーディング・招待URLでは出さない。お知らせ(共有されたURLから開く場合を含む)と、版ごとの利用規約・プライバシーポリシーのページも
// 同意の前に読めるようにする
const EXEMPT = ['/terms', '/privacy-policy', '/contact', '/operator', '/onboarding']
const EXEMPT_PREFIXES = ['/t/', '/announcements', '/terms/', '/privacy-policy/']

export function isReconsentExempt(pathname) {
  return EXEMPT.includes(pathname) || EXEMPT_PREFIXES.some((p) => pathname === p || pathname.startsWith(p.endsWith('/') ? p : `${p}/`))
}
