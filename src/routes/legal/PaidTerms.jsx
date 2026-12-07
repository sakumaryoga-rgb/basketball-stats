import { Link } from 'react-router-dom'
import { DraftNotice, LegalSection, LegalShell } from '@/components/legal/LegalShell'
import { PAID_TERMS_STATUS, PAID_TERMS_VERSION } from '@/lib/legal'
import { SUPPORT_EMAIL } from '@/lib/contact'

// 有料機能利用規約(利用規約とは別の文書。有料機能の申し込み時にだけ同意を求め、無料の利用者には再同意を求めない)
export function PaidTerms() {
  return (
    <LegalShell
      title="有料機能利用規約"
      updated={`版: ${PAID_TERMS_VERSION}`}
      notice={!PAID_TERMS_STATUS.final && <DraftNotice>この規約は確定前の案で、現時点で成立する契約に適用されるものではありません。有料機能の料金・課金の単位・提供開始日は未定で、現在はお申し込み・お支払いはできません。第2条・第4条・第6条などのチーム単位の契約、1か月単位の契約・月額料金・毎月の自動更新、初回1か月分の決済は、現在の決済の仕組みを前提に月額制を仮定した検討段階の案で、確定した契約条件ではありません。正式な提供開始時に内容を確定して公開します。</DraftNotice>}
    >
      <p className="text-sm leading-relaxed text-muted-foreground">
        この有料機能利用規約(以下「本規約」といいます)は、BASKETBALL STATS(以下「本サービス」といいます)の運営者(以下「運営者」といいます)が提供する有料の拡張機能(以下「有料機能」といいます)の利用条件を定めるものです。
      </p>

      <LegalSection title="第1条(適用)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>有料機能の利用には、本サービスの<Link to="/terms" className="underline">利用規約</Link>(以下「基本規約」といいます)と本規約が適用されます。</li>
          <li>基本規約と本規約の内容が異なる場合、有料機能に関する事項については、本規約が優先して適用されます。</li>
          <li>有料機能の対象となる機能、料金およびその他の提供条件は、有料機能の提供開始時に、それぞれの申し込み画面に表示します。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第2条(契約の単位と契約者)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>有料機能はチーム単位で契約します。契約したチームに所属するメンバーは、契約期間中、有料機能を利用できます。</li>
          <li>申し込みを行った方を「契約者」といいます。契約の確認、支払い方法の変更および解約は、契約者だけが行えます。チームのメンバーであっても、契約者以外の方はこれらの操作を行えません。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第3条(申し込みとメールアドレスの認証)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>有料機能の申し込みには、契約者本人のメールアドレスの登録と認証(確認メールのリンクによる確認)が必要です。チームのメンバーや無料で利用する方には、メールアドレスの登録を求めません。</li>
          <li>契約は、申し込み画面で内容を確認して本規約に同意し、決済画面(Stripe)で手続きを完了した時点で成立します。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第4条(料金と支払い)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>料金は、申し込み画面に表示する料金(税込)です。</li>
          <li>支払い方法は、決済代行サービス「Stripe」を利用したクレジットカード決済です。本サービスはクレジットカード番号を保持しません。</li>
          <li>初回の1か月分は申し込み時に決済します。以後は、1か月ごとの更新日に次の1か月分を自動で決済します。実際にカードの利用代金が引き落とされる日は、カード会社の規定によります。</li>
          <li>料金を変更した場合、変更後の料金は新しい申し込みに適用し、契約中の料金は自動的には変更しません。契約中の料金を変更する必要がある場合は、第14条に従って事前に告知します。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第5条(利用の開始)">
        <p>有料機能は、初回の決済が正常に完了し、本サービスで支払いを確認した後、速やかに利用できるようになります。決済サービスからの通知の状況により、利用できるようになるまで時間がかかる場合があります。</p>
      </LegalSection>

      <LegalSection title="第6条(契約期間と自動更新)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>契約期間は1か月単位です。契約者が解約しない限り、同じ条件で1か月ごとに自動で更新されます。複数か月にわたって契約を続ける義務はありません。</li>
          <li>契約者は、「TEAM → 契約の管理」から、次回の更新日と現在の契約期間を確認できます。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第7条(解約)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>契約者は、「TEAM → 契約の管理」からいつでも解約できます。</li>
          <li>次回の請求を希望しない場合は、次回の更新日より前に解約の手続きをしてください。</li>
          <li>解約した場合も、支払い済みの契約期間の終わりまで有料機能を利用できます。</li>
          <li>チームからの退出、アプリの削除、端末の変更だけでは解約されず、料金の請求は続きます。</li>
          <li>端末を変更した場合など契約管理の画面を利用できないときは、認証済みのメールアドレスで「契約の管理」からログインし直すか、メニューの「お問い合わせ」または {SUPPORT_EMAIL} までご連絡ください。本人であることを確認したうえで、解約の手続きをご案内します。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第8条(支払いが確認できない場合)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>更新時の決済ができなかった場合、決済サービスが一定期間、決済を再試行します。</li>
          <li>更新日から最大14日間は、有料機能を引き続き利用できます。</li>
          <li>この期間内に決済が完了しない場合、有料機能を利用できなくなり、契約は終了します。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第9条(返金)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>契約者の都合による解約の場合の返金と、日割りでの返金は、原則として行いません。</li>
          <li>誤請求、二重請求、運営者の責めに帰すべき事由により有料機能を提供できなかった場合などは、状況に応じて、返金その他の適切な対応を行います。</li>
          <li>本条は、法令に基づき契約者に認められる取消権、解除権、返金請求権その他の権利を制限するものではありません。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第10条(契約終了後のデータ)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>有料機能で保存する情報(参加できる日時、出欠の回答、出欠のメモなど)の保存期間と削除は、契約の有無にかかわらず、<Link to="/privacy-policy" className="underline">プライバシーポリシー</Link>に定めるとおりです。</li>
          <li>契約が終了すると、有料機能で登録したデータは閲覧・編集できなくなりますが、前号の保存期間内は契約の終了を理由として削除しません。再契約した場合は、その時点で保持しているデータを引き続き利用できます。</li>
          <li>データの保存期間を変更する場合は、合理的な期間を設けて、本サービス内でのお知らせその他の適切な方法により事前に告知します。</li>
          <li>有料機能の契約が終了しても、試合・練習の記録やスタッツその他の無料の機能は、これまでどおり利用できます。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第11条(有料機能の停止と終了)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>保守、障害への対応その他やむを得ない理由により、有料機能の全部または一部を一時的に停止することがあります。</li>
          <li>長期間にわたり有料機能を提供できない場合は、その原因や期間に応じて、返金その他の適切な対応を行います。</li>
          <li>有料機能の提供を終了する場合は、合理的な期間を設けて事前に告知し、提供の終了以降の自動更新と継続的な課金を停止します。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第12条(18歳未満の方の申し込み)">
        <p>18歳未満の方は、親権者その他の法定代理人の同意を得たうえで申し込んでください。</p>
      </LegalSection>

      <LegalSection title="第13条(個人情報の取扱い)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>
            運営者は、有料機能の提供にあたり、次の情報を取得・保存します。
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
              <li>契約者のメールアドレス(認証基盤のSupabase Authで管理します)</li>
              <li>本サービスで利用者を識別するための情報(ユーザーID)</li>
              <li>Stripeの顧客IDと契約ID</li>
              <li>契約の状態、契約期間、料金</li>
              <li>決済の履歴(支払額、支払日、返金額、決済手数料など)</li>
              <li>本規約に同意した版と日時</li>
            </ul>
          </li>
          <li>これらの情報は、本人確認、契約の管理、決済の処理、アカウントの復旧、お問い合わせへの対応、不正利用の防止のために利用します。</li>
          <li>決済の処理にはStripe(米国のStripe, Inc.およびそのグループ会社が提供するサービス)を、認証とデータの管理にはSupabaseを利用します。クレジットカード番号などのカード情報はStripeが取得・管理し、本サービスは保持しません。Stripeによる情報の取扱いには、Stripeのプライバシーポリシーが適用されます。</li>
          <li>このほかの情報の取扱いは、本サービスの<Link to="/privacy-policy" className="underline">プライバシーポリシー</Link>に定めるとおりです。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第14条(本規約の変更)">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>運営者は、民法の定型約款の変更に関する規定その他の法令に従い、本規約を変更することがあります。</li>
          <li>本規約を変更する場合は、変更後の内容と適用開始日を、適用開始日より前に、本サービス内でのお知らせその他の適切な方法により告知します。</li>
          <li>契約者に不利益となる重要な変更を行う場合は、法令に従い、必要に応じて契約者の同意を得るなど、適切な手続きを行います。</li>
        </ol>
      </LegalSection>

      <LegalSection title="第15条(お問い合わせ)">
        <p>有料機能に関するお問い合わせは、メニューの「お問い合わせ」または {SUPPORT_EMAIL} までご連絡ください。</p>
      </LegalSection>
    </LegalShell>
  )
}
