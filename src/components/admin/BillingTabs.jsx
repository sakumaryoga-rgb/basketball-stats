import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ExternalLink, RefreshCw, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { ActionDialog, Panel, Stat, StateBadge, STATE_STYLE } from '@/components/admin/AdminUi'
import { adminGet, fmtDate, yen } from '@/components/admin/adminApi'
import { cn } from '@/lib/utils'

const AXIS = { fontSize: 11 }
const PIE_COLORS = ['#94a3b8', '#16a34a', '#0284c7', '#7c3aed']

function useAdminView(view, params) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const key = JSON.stringify(params ?? {})
  const reload = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await adminGet(view, JSON.parse(key)))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [view, key])
  useEffect(() => {
    reload()
  }, [reload])
  return { data, error, loading, reload }
}

function ViewState({ loading, error, data, children }) {
  if (error) return <p className="text-sm text-destructive">{error}</p>
  if (loading && !data) return <p className="text-sm text-muted-foreground">読み込み中...</p>
  if (data?.notMigrated) {
    return (
      <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        有料機能の基盤(migration 036・037)がまだこのデータベースに適用されていません。適用後に表示されます。
      </p>
    )
  }
  return children
}

function EnvNotice({ data }) {
  if (!data) return null
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      <span className={cn('rounded-full px-2 py-0.5 font-bold', data.mode === 'live' ? 'bg-destructive/15 text-destructive' : 'bg-amber-400/20 text-amber-800 dark:text-amber-300')}>
        {data.mode === 'live' ? '本番モード' : data.mode === 'test' ? 'テストモード' : 'モード未設定'}
      </span>
      {data.stripeConfigured === false && <span className="rounded-full bg-muted px-2 py-0.5">Stripeのキーが未設定</span>}
      {data.previewReadonly && <span className="rounded-full bg-muted px-2 py-0.5">Preview(本番DB): Stripeに関わる変更はできません(無料開放・開発・テスト専用の指定はできます)</span>}
    </div>
  )
}

function TestBadge() {
  return <span className="inline-flex shrink-0 rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-bold text-orange-700 dark:text-orange-300">開発・テスト専用</span>
}

// ---------------------------------------------------------------- 有料機能
export function FeaturesTab({ includeTest = false }) {
  const { data, error, loading, reload } = useAdminView('features', includeTest ? { includeTest: '1' } : {})
  const [dialog, setDialog] = useState(null)
  const [newPrice, setNewPrice] = useState('')
  const [grace, setGrace] = useState('')

  return (
    <ViewState loading={loading} error={error} data={data}>
      <div className="flex flex-col gap-3">
        <EnvNotice data={data} />
        {data?.features?.map((f) => {
          const current = f.prices.find((p) => p.is_current && p.mode === data.mode)
          return (
            <Panel key={f.key} title={`${f.name}(${f.key})`} right={<span className="text-sm font-bold">月額 {yen(f.price_jpy)}(税込)</span>}>
              <p className="text-sm text-muted-foreground">{f.description}</p>
              {data.readiness?.[f.key] && (
                <div className={cn('rounded-lg border p-3 text-sm', data.readiness[f.key].ready ? 'border-emerald-500/40' : 'border-amber-500/50 bg-amber-400/5')}>
                  <p className="mb-1 font-medium">
                    {data.readiness[f.key].ready ? '新規契約を受け付ける準備ができています' : '新規契約を受け付ける準備が完了していません(新規受付はオンにできません)'}
                  </p>
                  <ul className="flex flex-col gap-0.5 text-xs">
                    {data.readiness[f.key].checks.map((c) => (
                      <li key={c.key} className={c.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300'}>
                        {c.ok ? '✓' : '✗'} {c.label}
                        {c.detail ? `(${c.detail})` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
                <Stat label="有料契約チーム" value={f.paidTeams} />
                <Stat label="開発者無料開放" value={f.developerTeams} />
                <Stat label="特別無料開放" value={f.complimentaryTeams} sub={data.excludeTest && f.testTeamsWithAccess ? `テスト専用チーム${f.testTeamsWithAccess}件は除外` : undefined} />
                <Stat label="MRR" value={yen(f.mrr)} />
                <Stat label="累計売上" value={yen(f.grossRevenue)} />
                <Stat label="累計返金" value={yen(f.refunds)} />
              </div>
              <div className="grid gap-2 md:grid-cols-3">
                {[
                  { k: 'is_public', label: '公開(アプリに表示)', value: f.is_public, action: 'update_feature' },
                  { k: 'accepting_new', label: '新規契約の受付', value: f.accepting_new, action: 'update_feature', note: '停止しても既存の契約者は利用できます' },
                  { k: 'service_enabled', label: '機能の提供(停止=メンテナンス)', value: f.service_enabled, action: 'set_service_enabled', note: '一時的なメンテナンス用。停止すると契約者・無料開放を含む全チームが使えなくなります。Stripeの継続課金は止まりません(恒久的な提供終了は手順書に従いStripeで契約を解約)', danger: true },
                ].map((t) => (
                  <div key={t.k} className="flex items-center justify-between gap-2 rounded-lg border p-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{t.label}</p>
                      {t.note && <p className="text-[11px] text-muted-foreground">{t.note}</p>}
                    </div>
                    <Switch
                      checked={t.value}
                      onCheckedChange={(next) =>
                        setDialog({
                          title: `${t.label}を${next ? 'オン' : 'オフ'}にする`,
                          danger: t.danger && !next,
                          action: t.action,
                          payload: t.action === 'set_service_enabled' ? { key: f.key, service_enabled: next } : { key: f.key, [t.k]: next },
                        })
                      }
                    />
                  </div>
                ))}
              </div>
              <p className="rounded-lg border border-amber-400 bg-amber-400/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                注意: 「機能の提供」を停止しても、Stripeの継続課金(毎月の自動決済)は停止されません。一時的なメンテナンスで長期間停止した場合は返金を検討してください。
                有料機能の提供を恒久的に終了する場合は、docs/billing-setup.md の「有料機能の提供を終了する手順」に従い、新規受付の停止・告知・Stripe管理画面での契約の解約・次回請求が発生しないことの確認まで行ってください。
              </p>
              <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`grace-${f.key}`}>支払い失敗時の猶予日数(現在 {f.past_due_grace_days}日)</Label>
                  <Input id={`grace-${f.key}`} type="number" min={0} max={14} value={grace} onChange={(e) => setGrace(e.target.value)} className="w-28" />
                </div>
                <Button variant="outline" disabled={grace === ''} onClick={() => setDialog({ title: '猶予日数を変更', action: 'update_feature', payload: { key: f.key, past_due_grace_days: Number(grace) } })}>
                  変更
                </Button>
              </div>
              <div className="flex flex-col gap-2 rounded-lg border p-3">
                <p className="text-sm font-medium">料金(Stripe Price)</p>
                <p className="text-[11px] text-muted-foreground">
                  料金を変更すると、Stripeに新しい料金を作成して新規契約にだけ適用します。既存の契約の金額は変わりません。テスト用と本番用の料金は別に管理されます。
                </p>
                <ul className="flex flex-col gap-1 text-xs">
                  {f.prices.length === 0 && <li className="text-muted-foreground">まだ料金が登録されていません(新規受付を開始できません)</li>}
                  {f.prices.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2">
                      <span className={cn('rounded px-1.5 font-bold', p.mode === 'live' ? 'bg-destructive/15 text-destructive' : 'bg-amber-400/20')}>{p.mode}</span>
                      <span className="tabular-nums">{yen(p.unit_amount)}</span>
                      <code className="text-muted-foreground">{p.stripe_price_id}</code>
                      {p.is_current ? (
                        <span className="font-bold text-emerald-700 dark:text-emerald-400">新規契約に適用中</span>
                      ) : (
                        p.mode === data.mode && (
                          <button className="underline" onClick={() => setDialog({ title: 'この料金を新規契約に適用する', action: 'set_current_price', payload: { stripe_price_id: p.stripe_price_id } })}>
                            新規契約に適用
                          </button>
                        )
                      )}
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`price-${f.key}`}>新しい月額(税込・円)</Label>
                    <Input id={`price-${f.key}`} type="number" min={50} value={newPrice} onChange={(e) => setNewPrice(e.target.value)} className="w-32" placeholder={String(current?.unit_amount ?? 200)} />
                  </div>
                  <Button
                    disabled={!newPrice}
                    onClick={() =>
                      setDialog({
                        title: `新規契約の料金を月額${Number(newPrice).toLocaleString()}円にする`,
                        description: 'Stripeに新しい料金を作成します。既存の契約者への請求額は変わりません。',
                        action: 'create_price',
                        payload: { key: f.key, unit_amount: Number(newPrice), requestId: crypto.randomUUID() },
                      })
                    }
                  >
                    料金を作成
                  </Button>
                  <Button variant="outline" onClick={() => setDialog({ title: 'Stripeの料金を取り込む', description: 'Stripeで作成済みなのにここに表示されない料金(保存の失敗など)を取り込みます。', action: 'reconcile_prices', payload: {} })}>
                    Stripeの料金を取り込む
                  </Button>
                </div>
              </div>
            </Panel>
          )
        })}
        {dialog && (
          <ActionDialog
            open
            onOpenChange={(o) => !o && setDialog(null)}
            title={dialog.title}
            description={dialog.description}
            danger={dialog.danger}
            action={dialog.action}
            payload={dialog.payload}
            onDone={() => {
              setNewPrice('')
              setGrace('')
              reload()
            }}
          />
        )}
      </div>
    </ViewState>
  )
}

// ---------------------------------------------------------------- 契約
function ContractDetail({ id, onClose }) {
  const { data, error, loading, reload } = useAdminView('contract', { id })
  const [dialog, setDialog] = useState(null)
  const [newOwner, setNewOwner] = useState('')
  return (
    <Panel title="契約の詳細" right={<Button variant="ghost" size="sm" onClick={onClose}>閉じる</Button>}>
      <ViewState loading={loading} error={error} data={data}>
        {data?.subscription && (
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StateBadge state={data.subscription.state} />
              <span>{data.subscription.team_name_snapshot}</span>
              <a className="inline-flex items-center gap-1 underline" href={data.subscription.stripe_url} target="_blank" rel="noreferrer">
                Stripeで契約を開く <ExternalLink className="size-3" />
              </a>
              <a className="inline-flex items-center gap-1 underline" href={data.customer_url} target="_blank" rel="noreferrer">
                顧客を開く(返金はこちら) <ExternalLink className="size-3" />
              </a>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-4">
              <dt className="text-muted-foreground">契約開始</dt><dd>{fmtDate(data.subscription.started_at)}</dd>
              <dt className="text-muted-foreground">次回更新</dt><dd>{fmtDate(data.subscription.current_period_end)}</dd>
              <dt className="text-muted-foreground">利用期限</dt><dd>{fmtDate(data.subscription.access_until, true)}</dd>
              <dt className="text-muted-foreground">最終同期</dt><dd>{fmtDate(data.subscription.last_synced_at, true)}</dd>
              <dt className="text-muted-foreground">Stripeの状態</dt><dd>{data.subscription.status}</dd>
              <dt className="text-muted-foreground">契約者ID</dt><dd className="break-all text-xs">{data.subscription.owner_user_id ?? '-'}</dd>
              <dt className="text-muted-foreground">同意した有料機能利用規約</dt><dd>{data.consent?.terms_version ?? '記録なし'}</dd>
              <dt className="text-muted-foreground">同意したプライバシーポリシー</dt><dd>{data.consent?.privacy_version ?? '記録なし'}</dd>
              <dt className="text-muted-foreground">同意日時(アプリ)</dt><dd>{data.consent ? fmtDate(data.consent.agreed_at, true) : '-'}</dd>
              <dt className="text-muted-foreground">Stripeでの同意</dt><dd>{data.consent?.stripe_terms_consent === 'accepted' ? `同意済み(${fmtDate(data.consent.completed_at, true)})` : '記録なし'}</dd>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setDialog({ title: 'Stripeと再同期する', action: 'resync_subscription', payload: { subscription_id: id } })}>
                <RefreshCw className="size-3.5" /> Stripeと再同期
              </Button>
            </div>
            <div>
              <p className="mb-1 font-medium">決済履歴</p>
              <table className="w-full text-xs">
                <thead className="text-muted-foreground"><tr><th className="text-left">支払日</th><th className="text-left">状態</th><th className="text-right">金額</th><th className="text-right">手数料</th><th className="text-right">返金</th><th /></tr></thead>
                <tbody>
                  {data.payments.map((p) => (
                    <tr key={p.id} className="border-t">
                      <td>{fmtDate(p.paid_at)}</td><td>{p.status}</td><td className="text-right tabular-nums">{yen(p.amount_paid)}</td>
                      <td className="text-right tabular-nums">{yen(p.payments_fee)}</td><td className="text-right tabular-nums">{yen(p.refunded_amount)}</td>
                      <td className="text-right"><a className="underline" href={p.stripe_url} target="_blank" rel="noreferrer">請求書</a></td>
                    </tr>
                  ))}
                  {data.payments.length === 0 && <tr><td colSpan={6} className="text-muted-foreground">決済の記録はまだありません</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="new-owner">契約者の引き継ぎ(新しい契約者のユーザーID)</Label>
                <Input id="new-owner" value={newOwner} onChange={(e) => setNewOwner(e.target.value)} className="w-80" placeholder="xxxxxxxx-xxxx-..." />
              </div>
              <Button variant="outline" disabled={!newOwner} onClick={() => setDialog({ title: '契約者を引き継ぐ', description: '本人確認を行ったうえで実施してください。', action: 'reassign_owner', payload: { subscription_id: id, new_owner_user_id: newOwner.trim() }, danger: true })}>
                引き継ぐ
              </Button>
            </div>
          </div>
        )}
      </ViewState>
      {dialog && <ActionDialog open onOpenChange={(o) => !o && setDialog(null)} {...dialog} onDone={reload} />}
    </Panel>
  )
}

export function ContractsTab() {
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [state, setState] = useState('')
  const { data, error, loading } = useAdminView('contracts', { q: query, state })
  const [detail, setDetail] = useState(null)
  return (
    <div className="flex flex-col gap-3">
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q) }}>
        <Input id="contract-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="チーム名・team ID・StripeのサブスクリプションID" className="max-w-sm" />
        <Button type="submit" variant="outline"><Search className="size-4" /> 検索</Button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {['', 'active', 'cancel_scheduled', 'payment_failed', 'expired', 'developer', 'complimentary', 'duplicate'].map((s) => (
          <button key={s || 'all'} onClick={() => setState(s)} className={cn('rounded-full border px-2.5 py-1 text-xs', state === s && 'border-foreground bg-foreground text-background')}>
            {s ? STATE_STYLE[s].label : 'すべて'}
          </button>
        ))}
      </div>
      {detail && <ContractDetail key={detail} id={detail} onClose={() => setDetail(null)} />}
      <ViewState loading={loading} error={error} data={data}>
        <div className="overflow-x-auto overscroll-x-contain rounded-lg border">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-2 text-left">チーム</th><th className="p-2 text-left">機能</th><th className="p-2 text-left">状態</th>
                <th className="p-2 text-right">月額</th><th className="p-2 text-left">開始</th><th className="p-2 text-left">次回更新</th>
                <th className="p-2 text-left">有効期限</th><th className="p-2 text-left">解約予定日</th><th className="p-2 text-left">Stripe</th><th className="p-2 text-left">最終同期</th>
              </tr>
            </thead>
            <tbody>
              {data?.rows?.map((r) => (
                <tr key={`${r.kind}-${r.id}`} className={cn('border-t', r.kind === 'subscription' && 'cursor-pointer hover:bg-muted/40')} onClick={() => r.kind === 'subscription' && setDetail(r.id)}>
                  <td className="p-2">
                    <div className="flex items-center gap-2">
                      {r.team_icon_url ? <img src={r.team_icon_url} alt="" className="size-6 rounded-full object-cover" /> : <span className="size-6 rounded-full bg-muted" />}
                      <div className="min-w-0">
                        <p className="truncate font-medium">{r.team_name}</p>
                        <p className="truncate text-[10px] text-muted-foreground">{r.team_id}</p>
                      </div>
                    </div>
                  </td>
                  <td className="p-2">{r.feature_key}</td>
                  <td className="p-2"><div className="flex flex-col gap-1"><StateBadge state={r.state} />{r.has_grant && <StateBadge state="complimentary" />}{r.is_test_team && <TestBadge />}</div></td>
                  <td className="p-2 text-right tabular-nums">{r.kind === 'subscription' ? yen(r.unit_amount) : '¥0'}</td>
                  <td className="p-2">{fmtDate(r.started_at ?? r.starts_at)}</td>
                  <td className="p-2">{r.kind === 'subscription' && r.state === 'active' ? fmtDate(r.current_period_end) : '-'}</td>
                  <td className="p-2">{r.access_until ? fmtDate(r.access_until) : r.kind === 'grant' ? '無期限' : '-'}</td>
                  <td className="p-2">{fmtDate(r.cancel_at)}</td>
                  <td className="p-2 text-xs">{r.stripe_url ? <a className="underline" href={r.stripe_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{r.stripe_subscription_id}</a> : '-'}</td>
                  <td className="p-2 text-xs">{fmtDate(r.last_synced_at, true)}</td>
                </tr>
              ))}
              {data?.rows?.length === 0 && <tr><td colSpan={10} className="p-4 text-center text-muted-foreground">該当する契約・無料開放はありません(契約のないチームは「チーム権限」で検索できます)</td></tr>}
            </tbody>
          </table>
        </div>
      </ViewState>
    </div>
  )
}

// ---------------------------------------------------------------- 売上
export function RevenueTab({ includeTest = false }) {
  const { data, error, loading, reload } = useAdminView('revenue', includeTest ? { includeTest: '1' } : {})
  const [dialog, setDialog] = useState(null)
  const composition = useMemo(
    () =>
      data && !data.notMigrated
        ? [
            { name: '無料チーム', value: data.freeTeams },
            { name: '有料契約', value: data.paidTeams },
            { name: '開発者無料開放', value: data.developerOnlyTeams },
            { name: '特別無料開放', value: data.complimentaryOnlyTeams },
          ]
        : [],
    [data]
  )
  const m = data?.thisMonth
  const p = data?.prevMonth
  const mom = m && p && p.gross ? `${(((m.gross - p.gross) / p.gross) * 100).toFixed(1)}%` : '-'
  return (
    <ViewState loading={loading} error={error} data={data}>
      {data && !data.notMigrated && (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            {data.note} 集計は日本時間({data.timezone})。「未取得」はStripeから実績値を取り込めていない項目です(0円ではありません)。
            チーム数は開発・テスト専用チーム({data.testTeams}件)を{data.excludeTest ? '除外' : '含めて'}集計しています。無料開放だけのチームは売上・有料契約数・MRRに含めません。
          </p>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Stat label={`当月売上(${m.key})`} value={yen(m.gross)} sub={`${m.count}件`} />
            <Stat label={`前月売上(${p.key})`} value={yen(p.gross)} sub={`前月比 ${mom}`} />
            <Stat label="累計売上" value={yen(data.cumulative.gross)} />
            <Stat label="当月 手数料・返金差引後" value={yen(m.net)} tone={m.net == null ? 'muted' : undefined} sub={m.net == null ? '手数料の未取得あり' : undefined} />
            <Stat label="当月 Stripe Payments手数料" value={yen(m.paymentsFee)} sub={m.paymentsFeeMissing ? `未取得 ${m.paymentsFeeMissing}件` : undefined} tone={m.paymentsFee == null ? 'muted' : undefined} />
            <Stat label="当月 Stripe Billing手数料" value={yen(m.billingFee)} tone={m.billingFee == null ? 'muted' : undefined} sub="「決済連携」タブで手数料を同期" />
            <Stat label="当月 その他の手数料" value={yen(m.otherFee)} />
            <Stat label="当月 返金額" value={yen(m.refunds)} />
            <Stat label="MRR(契約から算出)" value={yen(data.mrr)} />
            <Stat label="ARR(MRR×12)" value={yen(data.arr)} />
            <Stat label="有料契約チーム" value={data.paidTeams} />
            <Stat label="無料チーム" value={data.freeTeams} />
            <Stat label="開発者無料開放のみ" value={data.developerOnlyTeams} />
            <Stat label="特別無料開放のみ" value={data.complimentaryOnlyTeams} />
            <Stat label="当月 新規契約 / 解約" value={`${data.newThisMonth} / ${data.canceledThisMonth}`} />
            <Stat label="解約率(当月)" value={data.churnRate == null ? '-' : `${(data.churnRate * 100).toFixed(1)}%`} />
            <Stat label="有料転換率" value={data.conversionRate == null ? '-' : `${(data.conversionRate * 100).toFixed(2)}%`} />
            <Stat label="支払い失敗中の契約" value={data.paymentFailures} tone={data.paymentFailures ? 'bad' : undefined} sub={`当月の失敗請求 ${data.failedInvoicesThisMonth}件`} />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Panel title="月別売上(直近12か月)">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={data.series.monthly}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="key" tick={AXIS} /><YAxis tick={AXIS} /><Tooltip formatter={(v) => yen(v)} /><Bar dataKey="gross" name="売上" fill="#E11D2E" /></BarChart>
              </ResponsiveContainer>
            </Panel>
            <Panel title="日別売上(直近60日)">
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={data.series.daily}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="key" tick={AXIS} /><YAxis tick={AXIS} /><Tooltip formatter={(v) => yen(v)} /><Line dataKey="gross" name="売上" stroke="#0284c7" dot={false} /></LineChart>
              </ResponsiveContainer>
            </Panel>
            <Panel title="有料契約チーム数・新規・解約(月末時点)">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={data.series.subscriptions}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="month" tick={AXIS} /><YAxis tick={AXIS} allowDecimals={false} /><Tooltip /><Legend /><Bar dataKey="paidTeams" name="有料チーム" fill="#16a34a" /><Bar dataKey="newContracts" name="新規" fill="#0284c7" /><Bar dataKey="cancellations" name="解約" fill="#94a3b8" /></BarChart>
              </ResponsiveContainer>
            </Panel>
            <Panel title="無料・有料チームの構成">
              <ResponsiveContainer width="100%" height={220}>
                <PieChart><Pie data={composition} dataKey="value" nameKey="name" outerRadius={80} label>{composition.map((c, i) => <Cell key={c.name} fill={PIE_COLORS[i]} />)}</Pie><Tooltip /><Legend /></PieChart>
              </ResponsiveContainer>
            </Panel>
            <Panel title="年別売上">
              <ul className="text-sm">{data.series.yearly.map((y) => <li key={y.key} className="flex justify-between"><span>{y.key}年</span><span className="tabular-nums">{yen(y.gross)}</span></li>)}{data.series.yearly.length === 0 && <li className="text-muted-foreground">まだ売上はありません</li>}</ul>
            </Panel>
            <Panel title="有料機能別の売上(累計)">
              <ul className="text-sm">{data.series.byFeature.map((y) => <li key={y.key} className="flex justify-between"><span>{y.key}</span><span className="tabular-nums">{yen(y.gross)}</span></li>)}{data.series.byFeature.length === 0 && <li className="text-muted-foreground">まだ売上はありません</li>}</ul>
            </Panel>
          </div>
          {dialog && <ActionDialog open onOpenChange={(o) => !o && setDialog(null)} {...dialog} onDone={reload} />}
        </div>
      )}
    </ViewState>
  )
}

// ---------------------------------------------------------------- チーム権限
function GrantForm({ team, features, onDone }) {
  const [feature, setFeature] = useState(features[0]?.key ?? 'schedule')
  const [type, setType] = useState('complimentary')
  const [limited, setLimited] = useState(false)
  const [expires, setExpires] = useState('')
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-col gap-1">
        <Label htmlFor={`gf-${team.id}`}>機能</Label>
        <select id={`gf-${team.id}`} value={feature} onChange={(e) => setFeature(e.target.value)} className="h-9 rounded-md border bg-background px-2">
          {features.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`gt-${team.id}`}>種類</Label>
        <select id={`gt-${team.id}`} value={type} onChange={(e) => setType(e.target.value)} className="h-9 rounded-md border bg-background px-2">
          <option value="complimentary">特別無料開放</option>
          <option value="developer">開発者チーム</option>
        </select>
      </div>
      <label className="flex items-center gap-2 pb-2">
        <input type="checkbox" checked={limited} onChange={(e) => setLimited(e.target.checked)} /> 期限を設定する
      </label>
      {limited && <Input type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} className="w-56" aria-label="終了日時" />}
      <Button disabled={limited && !expires} onClick={() => setOpen(true)}>無料開放を付与</Button>
      {open && (
        <ActionDialog
          open
          onOpenChange={setOpen}
          title={`「${team.name}」に${type === 'developer' ? '開発者チーム' : '特別無料開放'}を付与`}
          description={limited ? `${expires.replace('T', ' ')} まで` : '無期限'}
          action="grant"
          payload={{ team_id: team.id, feature_key: feature, grant_type: type, expires_at: limited ? new Date(expires).toISOString() : null }}
          onDone={onDone}
        />
      )}
    </div>
  )
}

export function TeamsTab() {
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const { data, error, loading, reload } = useAdminView('teams', { q: query })
  const [dialog, setDialog] = useState(null)
  const [expiry, setExpiry] = useState({})
  return (
    <div className="flex flex-col gap-3">
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q) }}>
        <Input id="team-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="チーム名の一部、または team ID" className="max-w-sm" />
        <Button type="submit" variant="outline"><Search className="size-4" /> 検索</Button>
      </form>
      <p className="text-xs text-muted-foreground">何も入力しないと、新しく作られた順に50チームを表示します。同じ名前のチームがある場合は、アイコン・作成日・team IDで確認してください。</p>
      <ViewState loading={loading} error={error} data={data}>
        <div className="flex flex-col gap-2">
          {data?.teams?.map((t) => (
            <Panel
              key={t.id}
              title={
                <span className="flex items-center gap-2">
                  {t.icon_url ? <img src={t.icon_url} alt="" className="size-7 rounded-full object-cover" /> : <span className="size-7 rounded-full bg-muted" />}
                  {t.name}
                </span>
              }
              right={<span className="text-xs text-muted-foreground">メンバー {t.memberCount}人・作成 {fmtDate(t.created_at)}</span>}
            >
              <p className="break-all text-xs text-muted-foreground">team ID: {t.id}</p>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
                <span className="font-medium">チームの区分:</span>
                {t.is_test_team ? <TestBadge /> : <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold">通常チーム(実運用)</span>}
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  onClick={() =>
                    setDialog({
                      title: t.is_test_team ? `「${t.name}」の開発・テスト専用の指定を解除` : `「${t.name}」を開発・テスト専用チームに指定`,
                      description: t.is_test_team
                        ? '解除すると、このチームのデータが利用状況の集計に含まれるようになります。無料開放には影響しません。'
                        : '指定すると、利用状況の集計(既定)からこのチームのデータを除外します。無料開放には影響しません。',
                      action: 'set_test_team',
                      payload: { team_id: t.id, is_test_team: !t.is_test_team },
                    })
                  }
                >
                  {t.is_test_team ? '指定を解除' : '開発・テスト専用に指定'}
                </Button>
              </div>
              <p className="text-sm">
                現在利用できる機能:{' '}
                {t.activeFeatures.length ? t.activeFeatures.map((k) => data.features.find((f) => f.key === k)?.name ?? k).join('、') : <span className="text-muted-foreground">なし</span>}
              </p>
              {t.subscriptions.map((s) => (
                <p key={s.id} className="flex items-center gap-2 text-xs"><StateBadge state={s.state} /> {s.feature_key} 有料契約(利用期限 {fmtDate(s.access_until)})</p>
              ))}
              {t.grants.length > 0 && (
                <ul className="flex flex-col gap-1.5">
                  {t.grants.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 p-2 text-xs">
                      <StateBadge state={g.revoked_at ? 'grant_revoked' : g.active ? g.grant_type : 'grant_expired'} />
                      <span>{g.feature_key}</span>
                      <span>{fmtDate(g.starts_at)} 〜 {g.expires_at ? fmtDate(g.expires_at, true) : '無期限'}</span>
                      <span className="text-muted-foreground">理由: {g.reason}</span>
                      {!g.revoked_at && (
                        <span className="ml-auto flex flex-wrap items-center gap-1">
                          <Input type="datetime-local" className="h-7 w-48 text-xs" aria-label="新しい終了日時" value={expiry[g.id] ?? ''} onChange={(e) => setExpiry({ ...expiry, [g.id]: e.target.value })} />
                          <Button size="sm" variant="outline" onClick={() => setDialog({ title: '無料開放の期限を変更', description: expiry[g.id] ? `${expiry[g.id].replace('T', ' ')} まで` : '無期限にします', action: 'update_grant_expiry', payload: { grant_id: g.id, expires_at: expiry[g.id] ? new Date(expiry[g.id]).toISOString() : null } })}>
                            {expiry[g.id] ? '期限を変更' : '無期限にする'}
                          </Button>
                          <Button size="sm" variant="destructive" onClick={() => setDialog({ title: `${g.grant_type === 'developer' ? '開発者チームの指定' : '特別無料開放'}を解除`, description: '有効な有料契約がある場合は、解除後も利用できます。', action: 'revoke_grant', payload: { grant_id: g.id }, danger: true })}>
                            解除
                          </Button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <GrantForm team={t} features={data.features} onDone={reload} />
            </Panel>
          ))}
          {data?.teams?.length === 0 && <p className="text-sm text-muted-foreground">該当するチームはありません</p>}
        </div>
      </ViewState>
      {dialog && <ActionDialog open onOpenChange={(o) => !o && setDialog(null)} {...dialog} onDone={reload} />}
    </div>
  )
}

// ---------------------------------------------------------------- プロ版の開放リクエスト
// チーム単位の利用希望(1チーム1件)。需要の把握には一般のチームの件数を使い、開発・テスト専用チームは分けて表示する
export function ProRequestsTab() {
  const { data, error, loading, reload } = useAdminView('pro_requests')
  const [showTest, setShowTest] = useState(false)
  const rows = (data?.requests ?? []).filter((r) => showTest || !r.is_test_team)
  return (
    <div className="flex flex-col gap-3">
      <ViewState loading={loading} error={error} data={data}>
        {data?.notMigrated042 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">開放リクエストの仕組み(migration 042)がまだこのデータベースに適用されていません。適用後に表示されます。</p>
        ) : (
          <>
            <Panel title="一般のチーム(需要の把握に使う件数)" right={<Button size="sm" variant="outline" onClick={reload}><RefreshCw className="size-3.5" /> 更新</Button>}>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="リクエストしたチーム" value={data?.general?.total ?? 0} />
                <Stat label="本日の新規" value={data?.general?.today ?? 0} />
                <Stat label="直近7日間の新規" value={data?.general?.last7 ?? 0} />
                <Stat label="直近30日間の新規" value={data?.general?.last30 ?? 0} />
              </div>
            </Panel>
            <p className="text-xs text-muted-foreground">
              開発・テスト専用チーム: 合計 {data?.test?.total ?? 0} / 本日 {data?.test?.today ?? 0} / 7日 {data?.test?.last7 ?? 0} / 30日 {data?.test?.last30 ?? 0}(上の集計には含めません)。日付の区切りは日本時間です。
            </p>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={showTest} onCheckedChange={setShowTest} />
              一覧に開発・テスト専用チームを含める
            </label>
            <div className="overflow-x-auto overscroll-x-contain rounded-lg border">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="p-2">チーム名</th>
                    <th className="p-2">チームID</th>
                    <th className="p-2">リクエスト日時</th>
                    <th className="p-2">プロ版の利用権限</th>
                    <th className="p-2">無料開放</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.team_id} className="border-t">
                      <td className="p-2 font-medium">
                        <span className="flex items-center gap-1.5">
                          {r.team_name}
                          {r.is_test_team && <TestBadge />}
                        </span>
                      </td>
                      <td className="break-all p-2 text-muted-foreground">{r.team_id}</td>
                      <td className="whitespace-nowrap p-2">{fmtDate(r.requested_at, true)}</td>
                      <td className="p-2">{r.pro_active ? (r.subscribed ? '利用中(有料契約)' : '利用中') : 'なし'}</td>
                      <td className="p-2">{r.complimentary ? '無料開放済み' : '-'}</td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-3 text-center text-muted-foreground">リクエストはまだありません</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </ViewState>
    </div>
  )
}

// ---------------------------------------------------------------- 決済連携
export function WebhooksTab() {
  const { data, error, loading, reload } = useAdminView('webhooks')
  const [dialog, setDialog] = useState(null)
  return (
    <ViewState loading={loading} error={error} data={data}>
      {data && !data.notMigrated && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Stat label="Stripeのキー" value={data.stripeConfigured ? '設定済み' : '未設定'} tone={data.stripeConfigured ? undefined : 'bad'} sub={data.mode ? `${data.mode}モード` : undefined} />
            <Stat label="Webhook署名シークレット" value={data.webhookSecretConfigured ? '設定済み' : '未設定'} tone={data.webhookSecretConfigured ? undefined : 'bad'} />
            <Stat label="契約の最終同期" value={fmtDate(data.lastSubscriptionSync, true)} />
            <Stat label="失敗・停止中のイベント" value={data.failed.length} tone={data.failed.length ? 'bad' : undefined} />
          </div>
          {data.previewReadonly && <p className="text-xs text-muted-foreground">このPreviewは本番DBにつながっているため、決済連携の処理と変更は停止しています。</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setDialog({ title: 'Stripeの手数料を同期(直近90日)', description: 'Stripe Billing等の手数料の実績を取り込みます。', action: 'sync_fees', payload: { days: 90 } })}>
              手数料を同期
            </Button>
            <Button variant="ghost" onClick={reload}><RefreshCw className="size-4" /> 再読み込み</Button>
          </div>
          <Panel title="失敗したイベント">
            {data.failed.length === 0 ? <p className="text-sm text-muted-foreground">ありません</p> : (
              <ul className="flex flex-col gap-1 text-xs">
                {data.failed.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                    <code>{e.id}</code><span>{e.type}</span><span className="text-muted-foreground">{fmtDate(e.received_at, true)}・{e.attempts}回</span>
                    <span className="w-full text-destructive">{e.last_error}</span>
                    <Button size="sm" variant="outline" onClick={() => setDialog({ title: 'イベントを再処理', description: 'Stripeからイベントを取り直して処理します。', action: 'reprocess_event', payload: { event_id: e.id } })}>再処理</Button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="受信したイベント(直近100件)">
            <div className="overflow-x-auto overscroll-x-contain">
              <table className="w-full min-w-[40rem] text-xs">
                <thead className="text-muted-foreground"><tr><th className="text-left">受信</th><th className="text-left">種類</th><th className="text-left">状態</th><th className="text-left">回数</th><th className="text-left">ID</th></tr></thead>
                <tbody>{data.recent.map((e) => (<tr key={e.id} className="border-t"><td>{fmtDate(e.received_at, true)}</td><td>{e.type}</td><td className={cn(e.status === 'failed' && 'text-destructive')}>{e.status}</td><td>{e.attempts}</td><td><code>{e.id}</code></td></tr>))}</tbody>
              </table>
            </div>
          </Panel>
          {dialog && <ActionDialog open onOpenChange={(o) => !o && setDialog(null)} {...dialog} onDone={reload} />}
        </div>
      )}
    </ViewState>
  )
}

// ---------------------------------------------------------------- 操作履歴
const ACTION_LABEL = {
  update_feature: '有料機能の設定変更', set_service_enabled: '機能の提供・停止', create_price: '料金の作成', set_current_price: '新規契約の料金の変更',
  reconcile_prices: 'Stripeの料金の取り込み', grant_developer: '開発者チームに指定', grant_complimentary: '特別無料開放の付与',
  revoke_developer: '開発者チームの指定を解除', revoke_complimentary: '特別無料開放の解除', update_grant_expiry: '無料開放の期限変更',
  resync_subscription: '契約の再同期', reprocess_event: 'Webhookの再処理', sync_fees: '手数料の同期', reassign_owner: '契約者の引き継ぎ',
  auto_cancel_duplicate_subscription: '二重契約の自動解約',
  set_test_team: '開発・テスト専用チームに指定', unset_test_team: '開発・テスト専用チームの指定を解除',
}

export function AuditTab() {
  const { data, error, loading } = useAdminView('audit')
  return (
    <ViewState loading={loading} error={error} data={data}>
      <div className="overflow-x-auto overscroll-x-contain rounded-lg border">
        <table className="w-full min-w-[56rem] text-xs">
          <thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-2 text-left">日時</th><th className="p-2 text-left">操作者</th><th className="p-2 text-left">操作</th><th className="p-2 text-left">対象</th><th className="p-2 text-left">変更前</th><th className="p-2 text-left">変更後</th><th className="p-2 text-left">理由</th></tr></thead>
          <tbody>
            {data?.logs?.map((l) => (
              <tr key={l.id} className="border-t align-top">
                <td className="p-2 whitespace-nowrap">{fmtDate(l.created_at, true)}</td>
                <td className="p-2">{l.actor}</td>
                <td className="p-2">
                  {ACTION_LABEL[l.action] ?? l.action}
                  {l.result === 'error' && <span className="ml-1 rounded-full bg-destructive/15 px-1.5 py-0.5 font-bold text-destructive">失敗</span>}
                </td>
                <td className="p-2">{[l.target_team_name, l.feature_key].filter(Boolean).join(' / ') || '-'}</td>
                <td className="p-2"><code className="break-all">{l.before_value ? JSON.stringify(l.before_value).slice(0, 160) : '-'}</code></td>
                <td className="p-2"><code className="break-all">{l.after_value ? JSON.stringify(l.after_value).slice(0, 160) : '-'}</code></td>
                <td className="p-2">{l.reason ?? '-'}</td>
              </tr>
            ))}
            {data?.logs?.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">まだ操作履歴はありません</td></tr>}
          </tbody>
        </table>
      </div>
    </ViewState>
  )
}
