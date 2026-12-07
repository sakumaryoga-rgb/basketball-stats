import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { hasCurrentConsent, recordConsent, saveConsent, viewedCurrentDocs } from '@/lib/consent'
import { ConsentDialog } from '@/components/legal/ConsentDialog'

// 利用規約・プライバシーポリシーの改定時に、チームに参加済みの利用者へ再同意を求める。
// (初回の同意はオンボーディングで求める。チームに参加済みの利用者はオンボーディングを通らないため、ここで求める)
// 文書を確認できるよう、利用規約・プライバシーポリシー・お問い合わせ・運用元情報の画面とオンボーディングでは出さない。
// 同意の記録は端末内とサーバーの追記専用ログ(user_consents)。チームの所属・匿名アカウント・登録データ・利用権限には触れない。
// この同意は本サービス全体の利用条件への同意で、プロ版の申し込み・有料の契約・料金への同意ではない
const EXEMPT = ['/terms', '/privacy-policy', '/contact', '/operator', '/onboarding']

export function ReconsentGate({ userId }) {
  const { pathname } = useLocation()
  const [agreed, setAgreed] = useState(hasCurrentConsent)
  if (agreed || EXEMPT.includes(pathname) || pathname.startsWith('/t/')) return null
  const viewed = viewedCurrentDocs()
  return (
    <ConsentDialog
      key={pathname}
      open
      revised
      viewedTerms={viewed.terms}
      viewedPrivacy={viewed.privacy}
      onAgree={async () => {
        saveConsent()
        setAgreed(true)
        await recordConsent(userId)
      }}
    />
  )
}
