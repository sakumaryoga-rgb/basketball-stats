import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { adminPost, adminReauth, ReauthRequiredError } from '@/components/admin/adminApi'
import { cn } from '@/lib/utils'

const ADMIN_NOTICE = 'admin:notice'

// 管理操作の成功を画面下部に数秒間表示する
export function AdminNotice() {
  const [message, setMessage] = useState('')
  useEffect(() => {
    let timer
    const onNotice = (e) => {
      setMessage(e.detail)
      clearTimeout(timer)
      timer = setTimeout(() => setMessage(''), 5000)
    }
    window.addEventListener(ADMIN_NOTICE, onNotice)
    return () => {
      window.removeEventListener(ADMIN_NOTICE, onNotice)
      clearTimeout(timer)
    }
  }, [])
  if (!message) return null
  return (
    <div role="status" className="fixed inset-x-0 bottom-6 z-50 mx-auto w-fit max-w-[90vw] rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-lg">
      {message}
    </div>
  )
}

export function Panel({ title, right, children, className }) {
  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">{title}</CardTitle>
        {right}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  )
}

export function Stat({ label, value, sub, tone }) {
  return (
    <Card className="gap-1 py-3">
      <CardContent className="px-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={cn('text-xl font-bold tabular-nums', tone === 'muted' && 'text-muted-foreground', tone === 'bad' && 'text-destructive')}>{value}</p>
        {sub && <p className="mt-0.5 text-[11px] text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  )
}

export const STATE_STYLE = {
  none: { label: '未契約', className: 'bg-muted text-muted-foreground' },
  active: { label: '契約中', className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
  cancel_scheduled: { label: '解約予定', className: 'bg-amber-400/20 text-amber-800 dark:text-amber-300' },
  expired: { label: '期限切れ', className: 'bg-muted text-muted-foreground line-through' },
  payment_failed: { label: '支払い失敗', className: 'bg-destructive/15 text-destructive' },
  developer: { label: '開発者無料開放', className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
  complimentary: { label: '特別無料開放', className: 'bg-violet-500/15 text-violet-700 dark:text-violet-300' },
  duplicate: { label: '二重契約(解約済み)', className: 'bg-destructive/10 text-destructive' },
  incomplete: { label: '手続き中', className: 'bg-muted text-muted-foreground' },
  grant_expired: { label: '無料開放(期限切れ)', className: 'bg-muted text-muted-foreground' },
  grant_revoked: { label: '無料開放(解除済み)', className: 'bg-muted text-muted-foreground' },
}

export function StateBadge({ state }) {
  const s = STATE_STYLE[state] ?? { label: state, className: 'bg-muted' }
  return <span className={cn('inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold', s.className)}>{s.label}</span>
}

// 更新操作の確認ダイアログ。理由の入力を必須にし、重要な操作でサーバーが再認証を求めたら、
// パスワード(と二段階認証コード)を入れ直してから同じ操作をやり直す
export function ActionDialog({ open, onOpenChange, title, description, danger, confirmLabel = '実行する', action, payload, children, onDone }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reauth, setReauth] = useState(false)
  const [password, setPassword] = useState('')
  const [totp, setTotp] = useState('')

  function close(next) {
    if (!next) {
      setReason('')
      setError('')
      setReauth(false)
      setPassword('')
      setTotp('')
    }
    onOpenChange(next)
  }

  async function run() {
    setBusy(true)
    setError('')
    try {
      if (reauth) {
        await adminReauth(password, totp)
        setReauth(false)
      }
      const result = await adminPost(action, { ...(typeof payload === 'function' ? payload() : payload), reason })
      close(false)
      window.dispatchEvent(new CustomEvent(ADMIN_NOTICE, { detail: `完了しました: ${title}` }))
      onDone?.(result)
    } catch (err) {
      if (err instanceof ReauthRequiredError) {
        setReauth(true)
        setError('重要な操作のため、パスワードを再入力してください(10分間有効)')
      } else {
        setError(err.message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {children}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="admin-action-reason">操作の理由(必須・操作履歴に残ります)</Label>
            <Textarea id="admin-action-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
          </div>
          {reauth && (
            <div className="flex flex-col gap-2 rounded-lg border p-3">
              <Label htmlFor="admin-reauth-password">パスワード</Label>
              <Input id="admin-reauth-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
              <Label htmlFor="admin-reauth-totp">認証アプリのコード(二段階認証を有効にしている場合)</Label>
              <Input id="admin-reauth-totp" inputMode="numeric" value={totp} onChange={(e) => setTotp(e.target.value)} placeholder="123456" />
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            キャンセル
          </Button>
          <Button variant={danger ? 'destructive' : 'default'} disabled={busy || reason.trim().length < 2 || (reauth && !password)} onClick={run}>
            {busy ? '処理中...' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
