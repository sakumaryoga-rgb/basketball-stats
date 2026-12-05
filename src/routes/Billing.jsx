import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, CreditCard, Loader2, Mail } from 'lucide-react'
import { supabase } from '@/supabaseClient'
import { openBillingPortal } from '@/lib/billingApi'
import { PageHeader } from '@/components/fun/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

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
  const [email, setEmail] = useState('')
  const [currentEmail, setCurrentEmail] = useState(null)
  const [emailState, setEmailState] = useState('')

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
    supabase.auth.getUser().then(({ data }) => !cancelled && setCurrentEmail(data.user?.email ?? null))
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

  // 端末を変えたり、アプリを入れ直したりしても契約を管理できるよう、メールアドレスを登録しておく(任意)
  async function handleEmail(e) {
    e.preventDefault()
    setEmailState('saving')
    const { error: err } = await supabase.auth.updateUser({ email: email.trim() })
    setEmailState(err ? `error:${err.message}` : 'sent')
  }

  return (
    <div className="flex flex-col gap-4">
      <Link to="/team" className="flex items-center gap-1 text-sm text-muted-foreground">
        <ChevronLeft className="size-4" />
        TEAM
      </Link>
      <PageHeader title="BILLING" eyebrow="契約の管理" />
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
                      : `次回更新日: ${formatDate(c.current_period_end)}`}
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

      {contracts?.length > 0 && (
        <section className="flex flex-col gap-2 rounded-2xl border bg-card p-3">
          <p className="flex items-center gap-1.5 text-sm font-bold">
            <Mail className="size-4" />
            契約管理用のメールアドレス(任意)
          </p>
          <p className="text-xs text-muted-foreground">
            この端末のデータが消えた場合でも、登録したメールアドレスでログインし直すと契約を管理できます。
            {currentEmail ? `現在の登録: ${currentEmail}` : ''}
          </p>
          <form onSubmit={handleEmail} className="flex gap-2">
            <Input id="billing-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="h-10 rounded-xl" />
            <Button type="submit" className="h-10 rounded-xl" disabled={emailState === 'saving'}>
              登録
            </Button>
          </form>
          {emailState === 'sent' && <p className="text-xs text-emerald-700 dark:text-emerald-400">確認メールを送信しました。メール内のリンクを開くと登録が完了します。</p>}
          {emailState.startsWith('error:') && <p className="text-xs text-destructive">登録できませんでした: {emailState.slice(6)}</p>}
        </section>
      )}
    </div>
  )
}
