import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarClock, CheckCircle2, Lock, Mail, Repeat, ShieldCheck, Users, Vote, Flame } from 'lucide-react'
import { GameSetupSheet, SetupSection } from '@/components/fun/GameSetupSheet'
import { CourtLines } from '@/components/fun/CourtLines'
import { Glow } from '@/components/fun/Glow'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { startCheckout } from '@/lib/billingApi'
import { Input } from '@/components/ui/input'
import { useContractorEmail } from '@/hooks/useContractorEmail'
import { cn } from '@/lib/utils'
import { PAID_LEGAL_DOCS_PUBLIC } from '@/lib/featureFlags'

const FEATURES = [
  { icon: Flame, title: '参加できる人数が一目で分かる', body: 'PRACTICEカレンダーに、同じ時間帯に集まれる最大人数を表示' },
  { icon: CalendarClock, title: '週間スケジュールを長押しでまとめて入力', body: '1時間単位。終日OK・参加不可もワンタップ' },
  { icon: Users, title: 'チーム全体の参加状況', body: '時間帯ごとの人数のヒートマップと、参加できるメンバーの一覧' },
  { icon: Vote, title: '練習予定への出欠回答', body: '○△×で回答し、予定ごとの集計をすぐ確認' },
]

function formatYen(n) {
  return `${Number(n).toLocaleString('ja-JP')}円`
}

// 有料機能(スケジュール調整)の紹介と申し込み。無料チームがSCHEDULEを開いたときに表示する。
// 申し込みは「最終確認」で料金・自動更新・解約・返金の条件を確認し、規約に同意してからStripeの申し込み画面へ進む
export function PaidFeatureIntro({ teamId, teamName, feature, demo }) {
  // メールの確認リンクから戻ってきたときは、最終確認の画面を開いた状態にする
  const [confirmOpen, setConfirmOpen] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('email') === 'confirmed')
  const [agreed, setAgreed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const contractor = useContractorEmail()
  const [emailInput, setEmailInput] = useState('')
  const [emailSending, setEmailSending] = useState(false)
  const [emailNotice, setEmailNotice] = useState('')
  // 料金は運営者が申し込みの受付を始めるときに設定する(未定の間は表示しない。既定の料金は持たない)
  const price = feature?.price_jpy ?? null
  const accepting = !!feature?.accepting_new && feature?.service_enabled !== false && price != null
  const pending = !!feature?.checkout_pending
  const today = new Date()
  // 次回の更新日: 申し込み日の1か月後の同じ日(その日がない月は月末日。Stripeの請求周期と同じ考え方)
  const nextRenewal = (() => {
    const d = new Date(today.getFullYear(), today.getMonth() + 1, 1)
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    d.setDate(Math.min(today.getDate(), last))
    return d
  })()
  const nextRenewalLabel = `${nextRenewal.getFullYear()}年${nextRenewal.getMonth() + 1}月${nextRenewal.getDate()}日`

  async function handleCheckout(e) {
    e.preventDefault()
    if (!demo && !contractor.verified) {
      setError('契約者のメールアドレスを確認してから進んでください')
      return
    }
    if (!agreed) {
      setError('有料機能利用規約・プライバシーポリシー・特定商取引法に基づく表記を確認し、同意してください')
      return
    }
    if (demo) {
      setError('デモ表示のため、申し込み画面には進みません')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      await startCheckout(teamId, feature?.feature_key ?? 'schedule', price)
    } catch (err) {
      setError(err.message)
      setSubmitting(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="relative overflow-hidden rounded-3xl bg-secondary px-5 pt-5 pb-6 text-secondary-foreground shadow-md">
        <CourtLines className="text-white/10" />
        <Glow className="-right-20 -top-24 size-60" opacity={0.4} />
        <div className="relative flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-full bg-chart-3 text-secondary">
            <Lock className="size-4" />
          </span>
          <span className="font-heading text-xs tracking-[0.25em] text-chart-3">{accepting ? 'PAID EXTENSION' : 'BASKETBALL STATS PRO'}</span>
        </div>
        <h2 className="relative mt-2 font-heading text-3xl leading-tight tracking-wide">スケジュール調整・出欠管理</h2>
        <p className="relative mt-1 text-sm text-white/75">練習日程の調整と出欠を、チームのみんなでまとめて管理できます</p>
        {accepting ? (
          <>
            <div className="relative mt-4 flex items-end gap-2">
              <span className="font-heading text-5xl leading-none tabular-nums">{formatYen(price)}</span>
              <span className="pb-1 text-sm text-white/80">/ 月(税込)・1チームあたり</span>
            </div>
            <p className="relative mt-2 flex items-center gap-1.5 text-xs font-bold text-white/90">
              <Users className="size-3.5" />
              1チームが契約すれば、メンバー全員が使えます
            </p>
          </>
        ) : (
          // 申し込みの受付前(料金・提供開始の時期は未定): 料金は表示しない
          <div className="relative mt-4 flex flex-col gap-1" data-testid="paid-intro-coming-soon">
            <span className="font-heading text-4xl leading-none tracking-wide">COMING SOON</span>
            <span className="text-xs text-white/80">提供予定の機能です。料金や提供開始の時期は決まり次第お知らせします。</span>
          </div>
        )}
      </section>

      <ul className="grid gap-2 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <li key={f.title} className="flex gap-3 rounded-2xl border bg-card p-3 shadow-xs">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <f.icon className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold">{f.title}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{f.body}</span>
            </span>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-2">
        <Button className="h-12 rounded-xl font-heading text-base tracking-wider" disabled={!accepting || pending} onClick={() => setConfirmOpen(true)}>
          {pending ? '申し込み手続き中です' : accepting ? `月額${formatYen(price)}で申し込む` : '現在お申し込みを受け付けていません'}
        </Button>
        <p className="text-center text-[11px] text-muted-foreground">
          {pending
            ? 'このチームの申し込み手続きが進行中です(最大35分)。完了するとこの画面が切り替わります'
            : '試合・練習・シューティングの記録、PLAYERS・TEAM・LEADERSなどの機能はこれまでどおり無料です'}
        </p>
        <p className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {accepting && PAID_LEGAL_DOCS_PUBLIC && <Link to="/legal/paid-terms" className="underline">有料機能利用規約</Link>}
          <Link to="/privacy-policy" className="underline">プライバシーポリシー</Link>
          {accepting && PAID_LEGAL_DOCS_PUBLIC && <Link to="/legal/tokushoho" className="underline">特定商取引法に基づく表記</Link>}
        </p>
      </div>

      <GameSetupSheet
        open={confirmOpen}
        onOpenChange={(next) => {
          setConfirmOpen(next)
          if (!next) setError('')
        }}
        eyebrow="CONFIRM"
        title="お申し込み内容の確認"
        description="この画面ではまだお支払いは発生しません。次の決済画面(Stripe)でカード情報を入力し「申し込む」ボタンを押した時点で契約が成立し、初回の料金が決済されます"
        onSubmit={handleCheckout}
        submitLabel={!demo && !contractor.verified ? 'メールアドレスの確認が必要です' : '同意して決済画面へ進む'}
        submitDisabled={!demo && !contractor.verified}
        savingLabel="決済画面を準備中..."
        saving={submitting}
        error={error}
      >
        <SetupSection icon={Mail} title="CONTRACTOR" sub="契約者のメールアドレス(必須)。チームの他のメンバーは登録不要です">
          {contractor.verified ? (
            <p className="flex items-center gap-1.5 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm font-bold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="size-4 shrink-0" />
              {contractor.email}(確認済み)
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-muted-foreground">
                領収書・お支払いに関するお知らせの宛先になり、端末を変えたときも、このメールアドレスでログインし直すと契約を管理できます。
              </p>
              <div className="flex gap-2">
                <Input
                  id="contractor-email"
                  type="email"
                  autoComplete="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder={contractor.pendingEmail ?? 'you@example.com'}
                  className="h-11 rounded-xl text-base"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 shrink-0 rounded-xl"
                  disabled={emailSending || !/^\S+@\S+\.\S+$/.test(emailInput.trim())}
                  onClick={async () => {
                    if (demo) {
                      setEmailNotice('デモ表示のため、確認メールは送信しません')
                      return
                    }
                    setEmailSending(true)
                    setEmailNotice('')
                    try {
                      await contractor.sendVerification(emailInput, '/practice/schedule?email=confirmed')
                      setEmailNotice(`${emailInput.trim()} に確認メールを送りました。メールのリンクを開くと確認が完了します。完了したらこの画面に戻ってください`)
                    } catch (err) {
                      setEmailNotice(`送信できませんでした: ${err.message}`)
                    } finally {
                      setEmailSending(false)
                    }
                  }}
                >
                  確認メールを送る
                </Button>
              </div>
              {contractor.pendingEmail && !emailNotice && (
                <p className="text-xs text-muted-foreground">{contractor.pendingEmail} の確認を待っています。メールのリンクを開いてから、この画面に戻ってください</p>
              )}
              {emailNotice && <p className="text-xs font-medium text-foreground">{emailNotice}</p>}
              <Button type="button" variant="ghost" size="sm" className="self-start" onClick={contractor.refresh}>
                確認状況を更新
              </Button>
            </div>
          )}
        </SetupSection>
        <SetupSection icon={ShieldCheck} title="CONTRACT" sub="スケジュール調整・出欠管理(チーム単位の契約)">
          <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="text-muted-foreground">対象チーム</dt>
            <dd className="font-bold">{teamName || 'このチーム'}</dd>
            <dt className="text-muted-foreground">有料機能</dt>
            <dd>{feature?.name ?? 'スケジュール調整・出欠管理'}</dd>
            <dt className="text-muted-foreground">料金</dt>
            <dd className="font-bold">月額{formatYen(price)}(税込)</dd>
            <dt className="text-muted-foreground">初回のお支払い</dt>
            <dd>{formatYen(price)}(お申し込み時に決済)</dd>
            <dt className="text-muted-foreground">2回目以降</dt>
            <dd>毎月{formatYen(price)}(毎月の更新日に自動で決済)</dd>
            <dt className="text-muted-foreground">1年間の支払額の目安</dt>
            <dd>{formatYen(price * 12)}(月額{formatYen(price)}で12か月継続した場合の目安です。年額契約の料金ではありません)</dd>
            <dt className="text-muted-foreground">無料期間</dt>
            <dd>ありません(お申し込み時から有料です)</dd>
            <dt className="text-muted-foreground">支払方法</dt>
            <dd>クレジットカード(決済代行: Stripe)。実際の引き落とし日はカード会社の規定によります</dd>
            <dt className="text-muted-foreground">契約期間</dt>
            <dd className="flex items-start gap-1">
              <Repeat className="mt-0.5 size-3.5 shrink-0" />
              1か月単位。解約するまで1か月ごとに自動で更新されます(複数か月の継続義務はありません)
            </dd>
            <dt className="text-muted-foreground">次回の更新日(予定)</dt>
            <dd>今日申し込んだ場合は{nextRenewalLabel}。契約が成立した日の1か月後の同じ日で、以後も毎月同じ日に更新されます(その日がない月は月末日)。確定した日付は、申し込み後に「TEAM → 契約の管理」で確認できます</dd>
            <dt className="text-muted-foreground">利用開始</dt>
            <dd>決済が完了し、お支払いを確認した後、速やかに使えるようになります</dd>
            <dt className="text-muted-foreground">利用できる人</dt>
            <dd>このチームのメンバー全員</dd>
            <dt className="text-muted-foreground">解約</dt>
            <dd>契約者(申し込んだ方)が「TEAM → 契約の管理」からいつでも解約できます。次回の請求を希望しない場合は、更新日より前に解約してください。解約後も、支払い済みの期間の終わりまで使えます。アプリの削除、端末の変更、チームからの退出だけでは解約されません</dd>
            <dt className="text-muted-foreground">支払いの失敗</dt>
            <dd>更新時の決済ができなかった場合、更新日から最大14日間は使えます。その間に決済が完了しないと契約は終了します</dd>
            <dt className="text-muted-foreground">返金</dt>
            <dd>お客様の都合による返金と、日割りでの返金は原則として行いません。誤請求・二重請求などは状況に応じて返金します。法令上の権利を制限するものではありません</dd>
            <dt className="text-muted-foreground">データ</dt>
            <dd>契約が終わってもスケジュール・出欠のデータは直ちには削除せず、再契約すると続きから使えます。無料の機能はこれまでどおり使えます</dd>
          </dl>
          <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
            契約の管理(解約・支払い方法の変更)ができるのは、申し込んだ方だけです。18歳未満の方は、親権者その他の法定代理人の同意を得てからお申し込みください。
          </p>
          <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
            内容を変更する場合: 契約者のメールアドレスはこの画面で変更できます。対象チームを変える場合は、この画面を閉じて、申し込むチームに切り替えてください。決済画面(Stripe)からも、左上の戻るボタンでこの画面に戻れます(料金は発生しません)。
          </p>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox id="paid-terms-agree" checked={agreed} onCheckedChange={setAgreed} className="mt-0.5" />
            <span>
              <Link to="/legal/paid-terms" className="font-bold text-primary underline">有料機能利用規約</Link>、
              <Link to="/privacy-policy" className="font-bold text-primary underline">プライバシーポリシー</Link>、
              <Link to="/legal/tokushoho" className="font-bold text-primary underline">特定商取引法に基づく表記</Link>
              の内容を確認し、同意します
            </span>
          </label>
        </SetupSection>
      </GameSetupSheet>
    </div>
  )
}

// 契約中・無料開放中のチームに出す、利用状況の一行表示
export function EntitlementNote({ feature }) {
  if (!feature?.active) return null
  const until = feature.access_until ? new Date(feature.access_until) : null
  const date = until ? `${until.getMonth() + 1}月${until.getDate()}日` : null
  let text
  if (feature.source === 'developer') text = '開発者チームとして無料で利用中'
  else if (feature.source === 'complimentary') text = date ? `特別無料開放中(${date}まで)` : '特別無料開放中'
  else if (feature.cancel_at_period_end) text = `解約済み・${date}まで利用できます`
  else if (feature.subscription_status === 'past_due') text = 'お支払いを確認できていません。契約者の方はお支払い方法をご確認ください'
  else text = '有料拡張(月額)を契約中'
  return (
    <p
      className={cn(
        'flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold',
        feature.subscription_status === 'past_due' ? 'bg-destructive/10 text-destructive' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
      )}
    >
      <CheckCircle2 className="size-4 shrink-0" />
      {text}
      {feature.source === 'subscription' && feature.is_owner && (
        <Link to="/billing" className="ml-auto shrink-0 underline">
          契約の管理
        </Link>
      )}
    </p>
  )
}
