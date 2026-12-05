import { Link } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { PAID_TERMS_VERSION } from '@/lib/legal'

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="font-medium">{title}</h2>
      <div className="flex flex-col gap-2 text-sm leading-relaxed text-muted-foreground">{children}</div>
    </section>
  )
}

// 有料機能利用規約(無料機能の利用規約とは別文書。有料機能の申し込み時にだけ同意を求める)。
// 文面は案であり、公開前に運営者が内容を確定する
export function PaidTerms() {
  return (
    <div className="flex flex-col gap-5">
      <Link to="/practice/schedule" className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        戻る
      </Link>
      <div>
        <h1 className="text-2xl font-heading tracking-wide">有料機能利用規約</h1>
        <p className="mt-1 text-xs text-muted-foreground">版: {PAID_TERMS_VERSION}(公開前に運営者が内容を確定します)</p>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">
        本規約は、BASKETBALL STATS(以下「本サービス」)の有料拡張機能(以下「有料機能」)の利用条件を定めるものです。有料機能以外の利用には
        <Link to="/terms" className="underline">利用規約</Link>が適用され、有料機能の利用には同規約と本規約の両方が適用されます。
      </p>
      <Section title="第1条(契約の単位)">
        <p>有料機能はチーム単位で契約します。契約したチームに所属するメンバーは、契約期間中、有料機能を利用できます。</p>
        <p>契約の申し込み、解約、支払い方法の変更は、申し込みを行った方(以下「契約者」)だけが行えます。</p>
      </Section>
      <Section title="第2条(料金と支払い)">
        <p>料金は申し込み画面に表示する月額(税込)とし、クレジットカードで支払います。決済は決済代行サービス(Stripe)を通じて行い、本サービスはカード番号を保持しません。</p>
        <p>料金を変更する場合でも、既存の契約の金額は、事前の告知と契約者の同意なく変更しません。</p>
      </Section>
      <Section title="第3条(契約期間と自動更新)">
        <p>契約期間は1か月単位で、契約者が解約するまで自動で更新されます。</p>
      </Section>
      <Section title="第4条(解約)">
        <p>契約者はいつでも解約できます。解約した場合も、支払い済みの期間の終わりまで有料機能を利用できます。日割りでの返金は行いません。</p>
      </Section>
      <Section title="第5条(支払いが確認できない場合)">
        <p>更新時の支払いが確認できない場合、決済サービスが一定期間支払いを再試行します。この間は有料機能を引き続き利用できますが、最終的に支払いが確認できない場合は契約を終了します。</p>
      </Section>
      <Section title="第6条(返金)">
        <p>誤請求・二重請求があった場合は、確認のうえ返金します。それ以外の返金は原則として行いません。</p>
      </Section>
      <Section title="第7条(契約終了後のデータ)">
        <p>契約が終了した後は、有料機能で登録したデータを閲覧・編集できなくなりますが、ただちには削除しません。再契約すると続きから利用できます。データの保持期間を定める場合は、事前に本サービス内で告知します。</p>
      </Section>
      <Section title="第8条(未成年の方の申し込み)">
        <p>未成年の方は、保護者の同意を得たうえで申し込んでください。</p>
      </Section>
      <Section title="第9条(提供の停止・変更)">
        <p>保守や障害対応のため、有料機能の全部または一部を一時的に停止することがあります。長期間にわたり提供できない場合の取扱いは、本サービス内で告知します。</p>
      </Section>
      <Section title="第10条(個人情報の取扱い)">
        <p>契約者のメールアドレス等の決済に必要な情報は、決済代行サービス(Stripe)が取得・管理します。本サービスは、契約の管理に必要な範囲で、決済サービスの顧客ID・契約IDと契約状態を保存します。詳しくは<Link to="/privacy-policy" className="underline">プライバシーポリシー</Link>をご確認ください。</p>
      </Section>
      <Section title="第11条(お問い合わせ)">
        <p>有料機能に関するお問い合わせは、メニューの「お問い合わせ」からご連絡ください。</p>
      </Section>
    </div>
  )
}
