import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { PRIVACY_PAID_SECTION_STATUS, PRIVACY_UPDATED_LABEL, PRIVACY_VERSION } from '@/lib/legal'

const CONTACT_EMAIL = 'basketballstats.help@gmail.com'

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="font-medium">{title}</h2>
      <div className="text-sm text-muted-foreground leading-relaxed flex flex-col gap-2">{children}</div>
    </section>
  )
}

export function PrivacyPolicy() {
  const navigate = useNavigate()

  // オンボーディングの同意ポップアップで「確認済み」と判定するための既読マーク
  useEffect(() => {
    sessionStorage.setItem('viewedPrivacyVersion', PRIVACY_VERSION)
  }, [])

  return (
    <div className="flex flex-col gap-5">
      <button onClick={() => navigate('/games')} className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        戻る
      </button>

      <div>
        <h1 className="text-2xl font-heading tracking-wide">プライバシーポリシー</h1>
        <p className="text-xs text-muted-foreground mt-1">最終更新日: {PRIVACY_UPDATED_LABEL}</p>
        {!PRIVACY_PAID_SECTION_STATUS.final && (
          <p className="mt-2 rounded-xl border border-dashed border-amber-500 bg-amber-400/10 px-3 py-2 text-xs font-bold text-amber-800 dark:text-amber-300">
            有料機能の契約者に関する記載((8)、Stripeへの提供など)は確定前の案です。確定時に最終更新日を改めます。
          </p>
        )}
      </div>

      <Section title="1. はじめに">
        <p>
          本プライバシーポリシー(以下「本ポリシー」といいます)は、BASKETBALL STATS(以下「本サービス」といいます)における利用者情報および本サービスに登録される情報の取扱いについて定めるものです。
        </p>
      </Section>

      <Section title="2. 取得・保存する情報">
        <p>本サービスでは、サービスの提供に必要な範囲で、以下の情報を取得または保存します。</p>
        <p className="text-foreground font-medium">(1) チームに関する情報</p>
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li>チーム名</li>
          <li>
            共有URLのハッシュ値(チームへのアクセスに用いる共有URL自体は発行・再発行の直後にのみ表示され、その平文はデータベースに保存されません。第三者が推測・復元できない形式に変換したうえで、一致確認のためだけに保存します)
          </li>
          <li>チームアイコン画像</li>
          <li>その他、利用者が任意に登録するチーム情報</li>
        </ul>
        <p className="text-foreground font-medium">(2) 選手に関する情報</p>
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li>氏名または表示名</li>
          <li>背番号・ポジション</li>
          <li>写真</li>
          <li>その他、利用者が任意に入力するプロフィール情報</li>
        </ul>
        <p className="text-xs">
          ※身長・体重については、プライバシー保護の観点から2026年9月8日以降、本サービスでの取得・保存を廃止しました。
        </p>
        <p className="text-foreground font-medium">(3) バスケットボールの記録に関する情報</p>
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li>試合、スクリメージ、シューティング練習等の記録</li>
          <li>得点、シュート、リバウンド、アシストその他のスタッツ</li>
        </ul>
        <p className="text-foreground font-medium">(4) アカウント・端末識別に関する情報</p>
        <p>
          本サービスでは、メールアドレスおよびパスワードによる通常の会員登録を必須とせず、端末等に対して自動的に発行される匿名アカウント(Supabase
          Authによる匿名認証)により、チームへの参加や利用状態を管理します。
        </p>
        <p className="text-foreground font-medium">(5) 技術情報</p>
        <p>
          本サービスのホスティングを行うVercelおよびデータベース・認証基盤を提供するSupabaseにおいて、サービスの提供、セキュリティ確保、障害調査等のため、IPアドレス、端末・OS・ブラウザに関する情報、アクセス日時、エラー情報その他のアクセスログが、これらの提供事業者により自動的に取得される場合があります。
        </p>
        <p className="text-foreground font-medium">(6) お問い合わせ内容</p>
        <p>
          アプリ内の「お問い合わせ」フォームからご連絡いただいた場合、その本文および任意でご記入いただいた返信用メールアドレスを取得します。また、不正な大量送信を防止する目的で、送信元IPアドレスおよび問い合わせ本文を、他の情報と照合できない形式(ハッシュ化)に変換したうえで一時的に保存します。
        </p>
        <p className="text-foreground font-medium">(7) スケジュール調整・出欠管理(有料機能)に関する情報</p>
        <p>
          スケジュール調整・出欠管理の機能を利用するチームでは、選手ごとの参加できる日時(日付と時間帯、終日参加できる・参加できないの別)、練習予定(開催日、開始・終了時刻、場所)、練習予定への出欠の回答と、その登録・更新の日時を保存します。参加できる日時と出欠の回答の保存期間は1年間です(第6項)。
        </p>
        <p className="text-foreground font-medium">(8) 有料機能の契約者に関する情報</p>
        <p>有料機能を申し込む方(契約者)についてのみ、次の情報を取得・保存します。チームのメンバーや無料で利用する方からは取得しません。</p>
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li>メールアドレス(契約者本人の確認のため登録・認証いただいたもの。Supabase Authで管理します)</li>
          <li>ユーザーID(本サービスで利用者を識別するための情報)</li>
          <li>決済サービス(Stripe)の顧客IDと契約ID</li>
          <li>契約の状態、契約期間、料金</li>
          <li>決済の履歴(支払額、支払日、返金額、決済手数料など)</li>
          <li>有料機能利用規約に同意した版と日時</li>
        </ul>
        <p>クレジットカード番号などのカード情報はStripeが取得・管理し、本サービスは保持しません。</p>
        <p>
          本サービスでは、選手の実名登録を必須としていません。利用者は、必要に応じてニックネーム、イニシャルその他本人を直接特定しにくい表示名を利用できます。
        </p>
      </Section>

      <Section title="3. 情報の利用目的">
        <p>取得した情報は、以下の目的で利用します。</p>
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li>チームの作成、参加および管理機能を提供するため</li>
          <li>選手情報、試合記録、練習記録およびスタッツの登録、集計、表示、共有機能を提供するため</li>
          <li>同一チームのメンバー間で必要な情報を共有するため</li>
          <li>本サービスの利用状態を維持するため</li>
          <li>不正利用の防止、セキュリティの確保および障害・不具合の調査、対応を行うため</li>
          <li>利用者からのお問い合わせに対応し、内容を分類して対応の優先順位を検討するため</li>
          <li>本サービスの機能改善および品質向上を行うため</li>
          <li>スケジュール調整・出欠管理の機能(参加できる日時の集計、出欠の集計など)を提供するため</li>
          <li>有料機能の契約者の本人確認、契約の管理、決済の処理、アカウントの復旧、お問い合わせへの対応および不正利用の防止のため</li>
        </ul>
        <p>現時点では、取得した情報を第三者広告の配信や、広告目的のプロファイリングのために利用していません。</p>
      </Section>

      <Section title="4. データの保存・安全管理・外部サービス">
        <p>本サービスでは、サービス提供のため、主に以下の外部サービスを利用しています。</p>
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li>Supabase(用途: 匿名認証、データベース、画像等のストレージその他バックエンド機能。サーバーはシンガポールに所在)</li>
          <li>Vercel(用途: 本サービスのホスティング、配信その他インフラ機能)</li>
          <li>Notion(用途: お問い合わせ内容の課題管理・保存)</li>
          <li>Anthropic API(用途: お問い合わせ内容の自動分類[種別・重要度・修正難易度の判定])</li>
          <li>Stripe(用途: 有料機能のクレジットカード決済、契約・請求の管理。米国のStripe, Inc.およびそのグループ会社が提供)</li>
        </ul>
        <p>
          これらのサービス提供者は、本サービスの提供に必要な範囲で情報を処理する場合があります。上記のとおり本サービスのデータベースは日本国外(シンガポール)で運用されており、本サービスをご利用いただくことにより、情報が日本国外で処理・保存されることに同意いただいたものとします。各サービス提供者による情報の取扱いについては、それぞれの利用規約、プライバシーポリシーその他の定めが適用されます。
        </p>
        <p>
          有料機能を申し込む場合、決済のため、契約者のメールアドレスおよび契約・決済に関する情報がStripeに提供されます。この取扱いについては、有料機能の申し込み時に、本ポリシーへの同意をいただきます。
        </p>
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li>提供先: Stripe(Stripe, Inc.およびそのグループ会社。日本の利用者の情報について責任を負う事業体は、Stripeのプライバシーポリシーの定めによります)</li>
          <li>
            情報が取り扱われる外国: Stripeのプライバシーポリシーによれば、米国およびインド
          </li>
          <li>
            当該外国の個人情報の保護に関する制度: 個人情報保護委員会が公表している「外国制度(アメリカ合衆国)」(https://www.ppc.go.jp/enforcement/infoprovision/laws/offshore_report_america/)および「外国制度(インド)」(https://www.ppc.go.jp/enforcement/infoprovision/laws/offshore_report_india/)をご確認ください。
          </li>
          <li>
            Stripeが講じる措置: Stripeのプライバシーポリシーによれば、Stripeは、個人情報保護委員会が適切と認めていない国へ日本の個人データを移転する場合、日本の個人情報保護法と同等の保護を定めた書面による契約を外国の第三者と締結するとしており、また、APECの越境プライバシールール(CBPR)および処理者向けプライバシールール(PRP)の認証を受けているとしています。詳しくはStripeのプライバシーポリシー(https://stripe.com/jp/privacy)をご確認ください。
          </li>
        </ul>
        <p>
          本サービスのデータベース等を提供するSupabaseのサーバーが所在するシンガポールの個人情報の保護に関する制度については、個人情報保護委員会が公表している「外国制度(シンガポール)」(https://www.ppc.go.jp/enforcement/infoprovision/laws/offshore_report_singapore/)をご確認ください。</p>
        <p>
          運営者は、取得・保存する情報について、不正アクセス、漏えい、滅失または毀損等の防止その他適切な管理に努めます。ただし、インターネット上の通信または電子的な保存方法について、完全な安全性を保証するものではありません。
        </p>
      </Section>

      <Section title="5. 情報の共有・第三者への提供">
        <ol className="list-decimal pl-5 flex flex-col gap-1">
          <li>チームに登録された選手情報、写真、試合記録、スタッツ、参加できる日時、出欠の回答その他のチームデータは、そのチームの共有URLを知っている全ての者の間で共有されます。共有URLを知る者は、原則としてチーム内のすべての登録データを閲覧・編集できます。</li>
          <li>有料機能の契約者のメールアドレス、決済に関する情報はチームの他のメンバーには表示しません。チームのメンバーには、有料機能を利用できるかどうか、利用期限などの契約の状態のみを表示します。</li>
          <li>運営者は、利用者情報を第三者へ販売しません。</li>
          <li>
            運営者は、次の場合を除き、取得した情報を本サービスの提供に必要な範囲を超えて第三者へ提供しません。
            <ul className="list-disc pl-5 flex flex-col gap-1 mt-1">
              <li>本サービスの運営に必要な業務を外部サービス提供者等へ委託する場合</li>
              <li>利用者本人の同意がある場合</li>
              <li>法令に基づく場合</li>
              <li>人の生命、身体または財産の保護のために必要であり、本人の同意を得ることが困難である場合</li>
            </ul>
          </li>
        </ol>
      </Section>

      <Section title="6. データ・チームの削除">
        <ol className="list-decimal pl-5 flex flex-col gap-1">
          <li>
            利用者は、チーム設定画面の「このチームを退出する」機能により、当該端末の匿名アカウントとチームとの紐付けをいつでも解除できます。この操作はチームからの離脱を意味するのみであり、匿名アカウント自体やチームに残る他のデータは削除されません。
          </li>
          <li>
            チーム設定画面の「このチームを削除する」機能により、チームおよびそのチームに属する選手情報・試合記録・スタッツ等はデータベースから完全に削除されます。ただし、アップロードされた画像ファイル(選手の写真・チームアイコン)については、システムの都合上、削除後もストレージ上に残存する場合があります。画像の完全な削除をご希望の場合は、第10項のお問い合わせ先までご連絡ください。
          </li>
          <li>
            現時点では、匿名アカウント自体をアプリ内から削除する機能は提供していません。匿名アカウントおよびそれに関連する情報の削除をご希望の場合は、第10項のお問い合わせ先までご連絡ください。
          </li>
          <li>削除のご依頼をいただいた場合、合理的な期間内(目安として30日以内)に対応いたします。法令上保持が必要な情報については、必要な期間保存する場合があります。</li>
          <li>参加できる日時と練習予定への出欠の回答は、対象日(参加できる日時はその日付、出欠の回答は練習予定の開催日)から1年を経過したものを、日本時間の日付を基準に毎日自動で削除します。この保存期間はこの2種類の情報に限ったもので、練習・試合の記録(開催日・時刻・場所を含みます)、スタッツ、選手情報、チーム情報その他の情報は対象ではありません。</li>
          <li>有料機能の契約が終了しても、参加できる日時と出欠の回答は上記の保存期間内は削除せず、再契約した場合に引き続き利用できるよう保持します。チームを削除した場合は、これらの情報も削除されます。</li>
          <li>有料機能の契約・決済の記録は、契約の終了後やチームの削除後も、会計・税務その他の法令上必要な期間、および問い合わせへの対応に必要な期間保存します。</li>
        </ol>
      </Section>

      <Section title="7. localStorage、Cookieおよびトラッキング">
        <ol className="list-decimal pl-5 flex flex-col gap-1">
          <li>
            本サービスでは、ログイン状態、表示中のチームその他利用状態を維持するため、ブラウザのlocalStorageその他端末内の保存機能を利用しています。この端末でチームを作成または共有URLで参加した際は、チーム設定画面で再確認できるよう、そのURLもあわせてこの端末内にのみ保存します(サーバーには保存されません)。
          </li>
          <li>現時点では、第三者広告の配信を目的としたトラッキングを行っていません。</li>
          <li>将来、広告機能、アクセス解析機能その他新たなデータ利用を開始する場合には、必要に応じて本ポリシーを改定し、法令上必要な場合には、適切な表示または同意取得を行います。</li>
        </ol>
      </Section>

      <Section title="8. 第三者・未成年者に関する情報">
        <ol className="list-decimal pl-5 flex flex-col gap-1">
          <li>利用者が他の選手、チームメンバーその他第三者に関する氏名、写真、身体情報その他の情報を本サービスへ登録する場合、必要な権利、権限または同意を確認したうえで登録してください。</li>
          <li>未成年者に関する氏名、写真、身体情報その他の情報を登録する場合は、年齢、情報の内容および利用状況に応じて、本人または保護者等から必要な同意を得たうえで登録してください。</li>
          <li>本サービスへの第三者に関する情報の登録は、登録を行う利用者の責任において行うものとします。</li>
        </ol>
      </Section>

      <Section title="9. 本ポリシーの変更">
        <ol className="list-decimal pl-5 flex flex-col gap-1">
          <li>運営者は、法令の変更、本サービスの機能変更、取得する情報または利用目的の変更その他必要に応じて、本ポリシーを変更することがあります。</li>
          <li>利用者への影響が大きい重要な変更を行う場合、本サービス内への表示その他適切な方法により、変更内容および効力発生日を事前にお知らせします。</li>
          <li>法令上利用者の同意が必要となる変更については、適切な方法により同意を取得します。</li>
        </ol>
      </Section>

      <Section title="10. お問い合わせ">
        <p>
          本ポリシー、利用者情報(有料機能の契約者に関する情報を含みます)の開示・訂正・利用停止・削除等に関するお問い合わせは、メニューの「お問い合わせ」フォームまたは下記メールアドレスよりご連絡ください。
        </p>
        <p>
          メニューの「お問い合わせ」フォームからご連絡いただいた内容(本文および任意でご記入いただいた返信用メールアドレス)は、課題管理のためNotion上のデータベースに保存されるとともに、内容の分類(種別・重要度・修正難易度の判定)のためClaude(Anthropic
          API)による自動処理が行われます。これらの情報は、お問い合わせへの対応以外の目的には利用しません。返信用に任意でご記入いただいたメールアドレスは、対応完了から90日以内に自動的に削除されます。
        </p>
        <p>
          下記メールアドレスへ直接ご連絡いただいた場合は、通常の電子メールとして運営者に届きます。
        </p>
        <p>
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary hover:underline">
            {CONTACT_EMAIL}
          </a>
        </p>
      </Section>

      <p className="text-xs text-muted-foreground pt-2 border-t">
        ※本ポリシーは一般的な公開用文案であり、個別の法的助言を目的とするものではありません。
      </p>
    </div>
  )
}
