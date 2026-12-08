import { Link } from 'react-router-dom'
import { DraftNotice, LegalShell } from '@/components/legal/LegalShell'
import { PAID_TERMS_STATUS } from '@/lib/legal'
import { BUSINESS_INFO, DISCLOSE_ON_REQUEST, DISCLOSURE_ON_REQUEST_TEXT, isBusinessInfoComplete } from '@/lib/businessInfo'

function Row({ label, children }) {
  return (
    <div className="grid gap-1 border-b py-3 text-sm sm:grid-cols-[11rem_1fr] sm:gap-4">
      <dt className="font-medium">{label}</dt>
      <dd className="flex flex-col gap-1 leading-relaxed text-muted-foreground">{children}</dd>
    </div>
  )
}

const pending = <span className="font-bold text-amber-700 dark:text-amber-300">(確定前)</span>

function value(v) {
  if (v === DISCLOSE_ON_REQUEST) return DISCLOSURE_ON_REQUEST_TEXT
  return v ?? pending
}

export function Tokushoho() {
  const info = BUSINESS_INFO
  return (
    <LegalShell
      title="特定商取引法に基づく表記"
      notice={
        (!isBusinessInfoComplete() || !PAID_TERMS_STATUS.final) && (
          <DraftNotice>有料機能は提供開始前です。料金・課金の単位・提供開始日は未定で、現在はお申し込みを受け付けていません。この表記は確定前の案です。支払時期・提供時期・契約期間・自動更新・解約方法などは、現在の決済の仕組みを前提に月額制を仮定した検討段階の案で、確定した販売条件ではありません。</DraftNotice>
        )
      }
    >
      <dl>
        <Row label="サービス名称">{info.serviceName}</Row>
        <Row label="販売事業者">{value(info.sellerName)}</Row>
        <Row label="運営統括責任者">{value(info.representative)}</Row>
        <Row label="所在地">{value(info.address)}</Row>
        <Row label="電話番号">{value(info.phone)}</Row>
        <Row label="メールアドレス">{value(info.email)}</Row>
        <Row label="お問い合わせ">アプリのメニューの「お問い合わせ」、または上記のメールアドレスまでご連絡ください。</Row>
        <Row label="販売価格">
          <span>未定(有料機能の提供開始時に、申し込み画面および本表記に表示します)</span>
        </Row>
        <Row label="商品代金以外の必要料金">インターネット接続料金、通信料金はお客様のご負担となります。</Row>
        <Row label="支払方法">クレジットカード決済(決済代行: Stripe)</Row>
        <Row label="支払時期">
          <span>初回のお申し込み時に1か月分を決済します。以後は毎月の更新日に、次の1か月分を自動で決済します。</span>
          <span>実際にカードの利用代金が引き落とされる日は、カード会社の規定によります。</span>
        </Row>
        <Row label="提供時期">初回の決済が正常に完了し、本サービスにてお支払いが確認された後、速やかにご利用いただけます。</Row>
        <Row label="契約期間・自動更新">
          <span>1か月単位の契約で、解約されるまで1か月ごとに自動で更新されます。複数か月にわたって契約を続ける義務はありません。</span>
          <span>次回の更新日と契約期間は、「TEAM → 契約の管理」で確認できます。</span>
        </Row>
        <Row label="お申し込みの条件">
          <span>お申し込みには、契約者本人のメールアドレスの登録と認証が必要です。</span>
          <span>18歳未満の方は、親権者その他の法定代理人の同意を得たうえでお申し込みください。</span>
        </Row>
        <Row label="解約方法">
          <span>契約者(お申し込みいただいた方)が、「TEAM → 契約の管理」からいつでも解約できます。次回の請求を希望しない場合は、次回の更新日より前に解約してください。解約後も、支払い済みの契約期間の終わりまでご利用いただけます。</span>
          <span>アプリの削除、端末の変更、チームからの退出だけでは解約されません。</span>
          <span>契約管理の画面を利用できない場合は、認証済みのメールアドレスでログインし直すか、メニューの「お問い合わせ」または上記のメールアドレスまでご連絡ください。</span>
        </Row>
        <Row label="返品・返金">
          <span>サービスの性質上、お申し込み後の返品はできません。お客様の都合による解約の場合の返金と、日割りでの返金は、原則として行いません。</span>
          <span>誤請求、二重請求、運営者の責めに帰すべき事由によりサービスを提供できなかった場合などは、状況に応じて、返金その他の適切な対応を行います。</span>
          <span>法令に基づくお客様の取消権、解除権、返金請求権その他の権利を制限するものではありません。</span>
        </Row>
        <Row label="動作環境">
          <span>推奨環境: iPhone(iOSのSafari)、Android(Google Chrome)、パソコン(Google Chrome)の、それぞれ最新版。</span>
          <span>その他の環境では、一部の機能が正しく動作しない場合があります。</span>
        </Row>
      </dl>
      <p className="text-xs text-muted-foreground">
        有料機能の利用条件の詳細は、<Link to="/legal/paid-terms" className="underline">有料機能利用規約</Link>をご確認ください。
      </p>
    </LegalShell>
  )
}
