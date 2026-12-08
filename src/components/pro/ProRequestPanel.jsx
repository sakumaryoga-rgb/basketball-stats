import { useRef, useState } from 'react'
import { Check, Loader2, Send } from 'lucide-react'
import { useProRequest } from '@/hooks/useProRequest'
import { Button } from '@/components/ui/button'

// プロ版の開放リクエスト(チーム単位で1件。DBで1チーム1件・所属確認を行う)。
// リクエストしても契約・支払い・利用権限の付与は発生しない。保存できたときだけ「リクエスト済み」とお礼を表示する。
// readOnly: Previewでの書き込み制限(isPreviewReadOnly)。本番DBにつながるPreviewから、開発・テスト専用チーム以外のリクエストを登録しない
export function ProRequestPanel({ teamId, backend, readOnly = false }) {
  const req = useProRequest(teamId, backend)
  const [sending, setSending] = useState(false)
  const [justSent, setJustSent] = useState(false)
  const [error, setError] = useState('')
  const sendingRef = useRef(false) // 連打しても送信は1回(DBでも1チーム1件)

  async function handleRequest() {
    if (sendingRef.current || readOnly) return
    sendingRef.current = true
    setSending(true)
    setError('')
    try {
      await req.request()
      setJustSent(true)
    } catch (err) {
      setError(err.message)
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const requested = req.status === 'requested'
  return (
    <section className="flex flex-col gap-2 rounded-2xl border bg-card p-3 shadow-xs" data-testid="pro-request">
      <p className="text-sm font-bold">プロ版の開放をリクエスト</p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        チームとしての利用希望を運営に伝えます(1チームにつき1回)。リクエストしても契約・お支払いは発生せず、プロ版がすぐに使えるようにはなりません。将来プロ版を有料で提供する場合も、リクエストによって自動的に契約されることはありません。
      </p>
      {justSent && (
        <p className="rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300" role="status">
          リクエストありがとうございます。提供開始に向けた参考にさせていただきます。
        </p>
      )}
      {error && (
        <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs font-bold text-destructive" role="alert">
          {error}
        </p>
      )}
      {readOnly && req.status !== 'requested' && (
        <p className="rounded-xl border border-dashed border-orange-400 px-3 py-2 text-xs font-bold text-orange-700 dark:text-orange-300" data-testid="pro-request-preview-readonly">
          Preview版では、開発・テスト専用チーム以外は開放リクエストを送信できません(閲覧のみ)
        </p>
      )}
      {req.status === 'demo' ? (
        <Button className="h-12 rounded-xl text-base font-bold" disabled data-testid="pro-request-demo">
          デモ表示中のため送信できません
        </Button>
      ) : req.status === 'unavailable' ? (
        <Button className="h-12 rounded-xl text-base font-bold" disabled>
          開放リクエストは準備中です
        </Button>
      ) : (
        <Button
          className="h-12 rounded-xl text-base font-bold"
          disabled={requested || sending || readOnly || req.status === 'loading'}
          onClick={handleRequest}
          data-testid="pro-request-button"
        >
          {requested ? <Check className="size-4" /> : sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          {requested ? 'リクエスト済み' : sending ? '送信しています...' : '開放をリクエストする'}
        </Button>
      )}
      {req.status === 'error' && !error && <p className="text-xs text-muted-foreground">リクエストの状態を確認できませんでした。通信状況を確認してください。</p>}
    </section>
  )
}
