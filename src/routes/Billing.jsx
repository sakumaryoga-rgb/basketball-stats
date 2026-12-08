import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, CreditCard, Loader2, Mail } from 'lucide-react'
import { supabase } from '@/supabaseClient'
import { openBillingPortal } from '@/lib/billingApi'
import { useContractorEmail } from '@/hooks/useContractorEmail'
import { PageHeader } from '@/components/fun/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { PAID_LEGAL_DOCS_PUBLIC } from '@/lib/featureFlags'

const STATUS_LABEL = {
  active: '契約中',
  trialing: '契約中',
  past_due: '支払い確認中',
  unpaid: '未払い',
  canceled: '終了',
  incomplete: '手続き中',
  incomplete_expired: '未完了',
  paused: '一時停止',
}

function formatDate(iso) {
  if (!iso) return '-'
  const d = new Date(iso)
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

// 契約者向けの契約の管理。自分が申し込んだ契約だけが表示され、解約・支払い方法の変更はStripeの管理画面で行う。
// チームから退出していても、自分が申し込んだ契約はここから管理できる
export function Billing() {
  const [contracts, setContracts] = useState(null)
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(null)
  const contractor = useContractorEmail()
  const [loginEmail, setLoginEmail] = useState('')
  const [switchOk, setSwitchOk] = useState(false)
  const [loginState, setLoginState] = useState('')

  useEffect(() => {
    let cancelled = false
    supabase.rpc('get_my_billing_contracts').then(({ data, error: err }) => {
      if (cancelled) return
      if (err) {
        setError('契約情報を読み込めませんでした。時間をおいて再度お試しください')
        setContracts([])
        return
      }
      setContracts(data ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function handlePortal(id) {
    setOpening(id)
    setError('')
    try {
      await openBillingPortal(id)
    } catch (err) {
      setError(err.message)
      setOpening(null)
    }
  }

  // 別の端末で申し込んだ契約者が、確認済みのメールアドレスでログインし直す(新しいアカウントは作らない)
  async function handleLoginLink(e) {
    e.preventDefault()
    setLoginState('sending')
    const { error: err } = await supabase.auth.signInWithOtp({
      email: loginEmail.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/billing` },
    })
    setLoginState(err ? `error:${err.message}` : 'sent')
  }

  return (
    <div className="flex flex-col gap-4">
      <Link to="/team" className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        TEAM
      </Link>
      <PageHeader title="BILLING" eyebrow="契約の管理" />
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {PAID_LEGAL_DOCS_PUBLIC && <Link to="/legal/paid-terms" className="underline">有料機能利用規約</Link>}
        <Link to="/privacy-policy" className="underline">プライバシーポリシー</Link>
        {PAID_LEGAL_DOCS_PUBLIC && <Link to="/legal/tokushoho" className="underline">特定商取引法に基づく表記</Link>}
      </p>
      <p className="text-xs text-muted-foreground">
        あなたが申し込んだ有料拡張機能の契約です。解約・支払い方法の変更・領収書の確認は、決済サービス(Stripe)の管理画面で行います。
      </p>

      {error && <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs font-bold text-destructive">{error}</p>}

      {contracts === null ? (
        <p className="py-8 text-center text-sm text-muted-foreground">読み込み中...</p>
      ) : contracts.length === 0 ? (
        <p className="rounded-2xl bg-muted px-4 py-6 text-center text-sm text-muted-foreground">
          この端末で申し込んだ契約はありません。契約者でない場合、契約の管理は申し込んだ方が行います。
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {contracts.map((c) => {
            const ended = ['canceled', 'incomplete_expired'].includes(c.status)
            return (
              <li key={c.subscription_id} className="flex flex-col gap-2 rounded-2xl border bg-card p-3 shadow-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-bold">{c.team_name}</p>
                    <p className="text-xs text-muted-foreground">{c.feature_name}・月額{c.unit_amount}円(税込)</p>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold',
                      ended ? 'bg-muted text-muted-foreground' : c.status === 'past_due' || c.status === 'unpaid' ? 'bg-destructive/10 text-destructive' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    )}
                  >
                    {c.cancel_at_period_end && !ended ? '解約予定' : STATUS_LABEL[c.status] ?? c.status}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {ended
                    ? '契約は終了しています'
                    : c.cancel_at_period_end
                      ? `${formatDate(c.current_period_end)}まで利用できます(自動更新は停止済み)`
                      : `次回更新日: ${formatDate(c.current_period_end)}(現在の契約期間: ${formatDate(c.current_period_start)}〜${formatDate(c.current_period_end)})`}
                  {!c.is_member && '・あなたはこのチームのメンバーではありません'}
                </p>
                <Button variant="outline" className="h-10 rounded-xl" disabled={opening === c.subscription_id} onClick={() => handlePortal(c.subscription_id)}>
                  {opening === c.subscription_id ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
                  解約・支払い方法の変更(Stripe)
                </Button>
              </li>
            )
          })}
        </ul>
      )}

      {contractor.verified && (
        <p className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <Mail className="size-3.5" />
          契約者のメールアドレス: {contractor.email}(確認済み)
        </p>
      )}

      {contracts !== null && contracts.length === 0 && (
        <section className="flex flex-col gap-2 rounded-2xl border bg-card p-3">
          <p className="flex items-center gap-1.5 text-sm font-bold">
            <Mail className="size-4" />
            別の端末で申し込んだ契約を管理する
          </p>
          <p className="text-xs text-muted-foreground">
            申し込み時に確認したメールアドレスにログイン用のリンクを送ります。リンクを開くと、この端末が契約者のアカウントに切り替わります。
          </p>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={switchOk} onChange={(e) => setSwitchOk(e.target.checked)} className="mt-0.5" />
            <span>この端末で今参加しているチームは、契約者のアカウントで参加していない場合は表示されなくなることを理解しました(共有URLから参加し直せます)</span>
          </label>
          <form onSubmit={handleLoginLink} className="flex gap-2">
            <Input id="billing-login-email" type="email" required value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} placeholder="you@example.com" className="h-10 rounded-xl" />
            <Button type="submit" className="h-10 shrink-0 rounded-xl" disabled={!switchOk || loginState === 'sending'}>
              リンクを送る
            </Button>
          </form>
          {loginState === 'sent' && <p className="text-xs text-emerald-700 dark:text-emerald-400">ログイン用のリンクを送りました。メールのリンクを開いてください。</p>}
          {loginState.startsWith('error:') && <p className="text-xs text-destructive">送信できませんでした: {loginState.slice(6)}</p>}
        </section>
      )}
    </div>
  )
}
