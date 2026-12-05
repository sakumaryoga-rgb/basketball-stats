// StripeのWebhook受信。契約状態は、署名を検証したイベントを受け取ったあと、必ずStripeから最新の状態を取り直して保存する
// (イベント本文の内容をそのまま信用しない)。そのため、イベントの到着順が前後しても最終的な状態は正しくなる。
//
// ・加工前のリクエスト本文で署名を検証する(本文の自動解析を無効にしている)。
// ・テスト/本番のイベント(livemode)が、このサーバーのキーの種類と一致しない場合は処理しない。
// ・イベントIDごとに「処理中・処理済み・失敗」を記録する。処理済みは二重に処理しない。失敗したイベントは
//   500を返してStripeに再送させ、再送時に処理し直す(失敗を重複扱いで握りつぶさない)。
// ・同じイベントを同時に受け取った場合は、片方が処理中の間もう片方は409を返す(Stripeが後で再送する)。
import {
  BillingError,
  isPreviewOnProductionDb,
  readRawBody,
  sbOrThrow,
  sbRpc,
  stripeMode,
  syncCharge,
  syncInvoice,
  syncSubscription,
  verifyStripeSignature,
} from './_lib/billing-shared.js'

export const config = { api: { bodyParser: false } }

const SUBSCRIPTION_EVENTS = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
])
const INVOICE_EVENTS = new Set(['invoice.paid', 'invoice.payment_succeeded', 'invoice.payment_failed', 'invoice.voided', 'invoice.marked_uncollectible'])

// イベント1件の処理。戻り値 'processed' | 'ignored'
export async function processStripeEvent(event, mode) {
  const obj = event.data?.object ?? {}
  if (event.type === 'checkout.session.completed') {
    if (obj.mode !== 'subscription') return 'ignored'
    if (obj.client_reference_id) {
      await sbOrThrow(`/rest/v1/billing_checkout_sessions?id=eq.${obj.client_reference_id}`, {
        method: 'PATCH',
        headers: { prefer: 'return=minimal' },
        body: {
          status: 'completed',
          stripe_subscription_id: typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id ?? null,
          stripe_terms_consent: obj.consent?.terms_of_service ?? null,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      })
    }
    if (obj.subscription) await syncSubscription(typeof obj.subscription === 'string' ? obj.subscription : obj.subscription.id, mode)
    return 'processed'
  }
  if (event.type === 'checkout.session.expired') {
    if (obj.client_reference_id) {
      await sbOrThrow(`/rest/v1/billing_checkout_sessions?id=eq.${obj.client_reference_id}&status=in.(creating,open)`, {
        method: 'PATCH',
        headers: { prefer: 'return=minimal' },
        body: { status: 'expired', updated_at: new Date().toISOString() },
      })
    }
    return 'processed'
  }
  if (SUBSCRIPTION_EVENTS.has(event.type)) {
    await syncSubscription(obj.id, mode)
    return 'processed'
  }
  if (INVOICE_EVENTS.has(event.type)) {
    if (!obj.subscription) return 'ignored'
    await syncInvoice(obj.id, mode)
    // 支払いの成否で契約の状態(past_due等)も変わるので取り直す
    await syncSubscription(typeof obj.subscription === 'string' ? obj.subscription : obj.subscription.id, mode)
    return 'processed'
  }
  if (event.type === 'charge.refunded' || event.type === 'charge.refund.updated') {
    const chargeId = event.type === 'charge.refunded' ? obj.id : obj.charge
    if (chargeId) await syncCharge(chargeId, mode)
    return 'processed'
  }
  return 'ignored'
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method not allowed' })
    return
  }
  const mode = stripeMode()
  if (!mode || isPreviewOnProductionDb()) {
    // 決済が未設定、または本番DBにつながったPreview: 受け取らない(Stripeは後で再送する)
    res.status(503).json({ error: 'billing not available in this environment' })
    return
  }
  let event
  try {
    const raw = await readRawBody(req)
    verifyStripeSignature(raw, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET)
    event = JSON.parse(raw)
  } catch (err) {
    const status = err instanceof BillingError ? err.status : 400
    res.status(status).json({ error: 'invalid webhook' })
    return
  }
  if (event.livemode !== (mode === 'live')) {
    res.status(400).json({ error: 'mode mismatch' })
    return
  }

  let claim
  try {
    claim = await sbRpc('billing_claim_webhook_event', {
      p_id: event.id,
      p_mode: mode,
      p_type: event.type,
      p_created: event.created ? new Date(event.created * 1000).toISOString() : null,
    })
  } catch (err) {
    console.error('Webhookの受付記録に失敗しました', err)
    res.status(500).json({ error: 'temporary failure' })
    return
  }
  if (claim === 'skip') {
    res.status(200).json({ received: true, duplicate: true })
    return
  }
  if (claim === 'busy') {
    res.status(409).json({ error: 'event is being processed' })
    return
  }

  try {
    const status = await processStripeEvent(event, mode)
    await sbRpc('billing_finish_webhook_event', { p_id: event.id, p_status: status, p_error: null })
    res.status(200).json({ received: true })
  } catch (err) {
    console.error(`Webhook(${event.type} ${event.id})の処理に失敗しました`, err)
    try {
      await sbRpc('billing_finish_webhook_event', { p_id: event.id, p_status: 'failed', p_error: String(err?.message ?? err).slice(0, 1000) })
    } catch (e) {
      console.error('Webhookの失敗記録に失敗しました', e)
    }
    // 500を返すとStripeが再送する。再送時は失敗状態から処理し直す
    res.status(500).json({ error: 'processing failed' })
  }
}
