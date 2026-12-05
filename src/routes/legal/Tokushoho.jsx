import { Link } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { BUSINESS_INFO } from '@/lib/businessInfo'

function Row({ label, children }) {
  return (
    <div className="grid gap-1 border-b py-3 text-sm sm:grid-cols-[10rem_1fr] sm:gap-4">
      <dt className="font-medium">{label}</dt>
      <dd className="text-muted-foreground leading-relaxed">{children}</dd>
    </div>
  )
}

const pending = <span className="font-bold text-destructive">(公開前に運営者が記入)</span>

export function Tokushoho() {
  return (
    <div className="flex flex-col gap-4">
      <Link to="/practice/schedule" className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        戻る
      </Link>
      <h1 className="text-2xl font-heading tracking-wide">特定商取引法に基づく表記</h1>
      <dl>
        <Row label="販売事業者">{BUSINESS_INFO.sellerName ?? pending}</Row>
        <Row label="運営責任者">{BUSINESS_INFO.representative ?? pending}</Row>
        <Row label="所在地">{BUSINESS_INFO.address ?? pending}</Row>
        <Row label="電話番号">{BUSINESS_INFO.phone ?? pending}</Row>
        <Row label="メールアドレス">{BUSINESS_INFO.email ?? pending}</Row>
        <Row label="販売価格">スケジュール調整・出欠管理: 1チームあたり月額200円(税込)。お申し込み画面に表示する金額が適用されます。</Row>
        <Row label="商品代金以外の必要料金">インターネット接続にかかる通信料はお客様のご負担となります。</Row>
        <Row label="支払方法">クレジットカード(決済代行: Stripe)</Row>
        <Row label="支払時期">お申し込み時に初月分をお支払いいただき、以後は1か月ごとに自動で更新され、更新日に次の1か月分をお支払いいただきます。</Row>
        <Row label="提供時期">決済の完了後、ただちにご利用いただけます。</Row>
        <Row label="契約期間・自動更新">1か月単位の契約で、解約されるまで自動で更新されます。</Row>
        <Row label="解約方法">契約者(お申し込みいただいた方)が、アプリの「TEAM → 契約の管理」から、いつでも解約できます。解約後も、支払い済みの期間の終わりまでご利用いただけます。</Row>
        <Row label="返品・返金">サービスの性質上、お申し込み後の返品はできません。日割りでの返金は行いません。誤請求・二重請求があった場合は、確認のうえ個別に返金します。</Row>
        <Row label="動作環境">最新版のSafari・Google Chromeなど、主要なブラウザでご利用ください。</Row>
      </dl>
    </div>
  )
}
