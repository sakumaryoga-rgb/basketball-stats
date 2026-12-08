// 有料拡張機能の申し込み・契約管理(チームのメンバー・契約者向け)。
//   POST /api/billing?action=checkout  { teamId, featureKey, agreedTermsVersion } → Stripe Checkout のURL
//   POST /api/billing?action=portal    { subscriptionId } → Stripe Customer Portal のURL(契約者本人のみ)
//
// ・利用者はSupabaseのアクセストークン(匿名認証を含む)で確認し、チームの所属もサーバー側で確認する。
// ・申し込みは「同じチーム・機能で開いている申し込みは1件まで」をDBのunique indexで保証し(複数端末の同時申し込み対策)、
//   Stripeへの作成要求には申し込みIDを冪等キーとして付ける(タイムアウト後の再試行でも二重に作られない)。
// ・Stripe Customerは「チーム × 契約者」ごとに作り、メールアドレスで既存の顧客を探して使い回すことはしない。
// ・申し込みと契約の管理には、契約者のメールアドレスの確認(Supabase Authのメール確認)を必須にする。
//   無料の利用者・有料チームの一般メンバー・無料開放チームのメンバーにはメール登録を求めない。
// ・契約の管理画面(Customer Portal)は、その契約を申し込んだ本人(owner_user_id)にだけ発行する。
//   チームのメンバーであっても契約者でなければ、支払い方法の閲覧・変更や解約はできない。
import {
  BillingError,
  PAID_TERMS_VERSION,
  PRIVACY_VERSION,
  appOrigin,
  assertBillingWritable,
  assertModeMatchesDb,
  assertTeamMember,
  assertVerifiedEmail,
  sb,
  sbOrThrow,
  sbRpc,
  sendError,
  stripe,
  verifyUser,
} from './_lib/billing-shared.js'
import { billingReadiness } from './_lib/billing-readiness.js'

const CHECKOUT_TTL_MIN = 31 // Stripeの申し込み画面の有効期限(Stripeの最短は30分)

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  try {
    return JSON.parse(req.body || '{}')
  } catch {
    return {}
  }
}

async function teamName(teamId) {
  const rows = await sbOrThrow(`/rest/v1/teams?select=name&id=eq.${teamId}`)
  return rows?.[0]?.name ?? null
}

async function getOrCreateCustomer({ mode, teamId, userId, name, email }) {
  const existing = await sbOrThrow(
    `/rest/v1/billing_customers?select=stripe_customer_id&mode=eq.${mode}&team_id=eq.${teamId}&owner_user_id=eq.${userId}`
  )
  if (existing?.[0]) return existing[0].stripe_customer_id
  const customer = await stripe(
    'POST',
    '/customers',
    // 確認済みの契約者のメールアドレスを顧客に設定する(領収書・支払い失敗の通知の宛先)
    { name: name ? `${name}(BASKETBALL STATS)` : undefined, email, metadata: { team_id: teamId, owner_user_id: userId } },
    { idempotencyKey: `customer-${mode}-${teamId}-${userId}` }
  )
  const r = await sb('/rest/v1/billing_customers', {
    method: 'POST',
    headers: { prefer: 'return=minimal' },
    body: [{ mode, team_id: teamId, team_name_snapshot: name, owner_user_id: userId, stripe_customer_id: customer.id }],
  })
  // 同時に作られた場合(unique制約)は既存の行を使う
  if (!r.ok && r.status !== 409) throw new Error(`billing_customers insert failed: ${r.status}`)
  return customer.id
}

async function handleCheckout(req, res) {
  assertBillingWritable()
  const mode = await assertModeMatchesDb()
  const user = await verifyUser(req)
  const { teamId, featureKey = 'schedule', agreedTermsVersion, agreedPrivacyVersion, expectedAmount } = parseBody(req)
  await assertTeamMember(teamId, user.id)
  const email = assertVerifiedEmail(user)
  if (agreedTermsVersion !== PAID_TERMS_VERSION || agreedPrivacyVersion !== PRIVACY_VERSION) {
    throw new BillingError(400, '最新の有料機能利用規約への同意が必要です。画面を再読み込みしてください', 'terms_outdated')
  }

  const features = await sbOrThrow(`/rest/v1/paid_features?select=*&key=eq.${encodeURIComponent(featureKey)}`)
  const feature = features?.[0]
  if (!feature || !feature.is_public) throw new BillingError(404, 'この機能は現在提供していません', 'no_feature')
  if (!feature.accepting_new || !feature.service_enabled) {
    throw new BillingError(409, 'この機能は現在、新規のお申し込みを受け付けていません', 'not_accepting')
  }
  const prices = await sbOrThrow(
    `/rest/v1/feature_prices?select=stripe_price_id,unit_amount&feature_key=eq.${feature.key}&mode=eq.${mode}&is_current=eq.true`
  )
  const price = prices?.[0]
  if (!price) throw new BillingError(409, 'この機能の料金が設定されていないため、お申し込みを受け付けられません', 'no_price')
  // 確認画面に表示した料金・機能に登録された料金・実際に適用するStripeの料金が一致しない場合は止める
  if (Number(expectedAmount) !== price.unit_amount || feature.price_jpy !== price.unit_amount) {
    throw new BillingError(409, '料金の表示が最新ではありません。画面を再読み込みして、内容をもう一度ご確認ください', 'price_mismatch')
  }

  // 既に利用できるチーム(有料契約中・無料開放中)は申し込めない
  const active = await sbRpc('billing_team_feature_active', { p_team_id: teamId, p_feature: feature.key })
  if (active) throw new BillingError(409, 'このチームは既にこの機能を利用できます', 'already_active')
  const live = await sbOrThrow(
    `/rest/v1/team_subscriptions?select=id&team_id=eq.${teamId}&feature_key=eq.${feature.key}&mode=eq.${mode}&is_duplicate=eq.false&status=in.(incomplete,trialing,active,past_due,unpaid,paused)&limit=1`
  )
  if (live?.length) throw new BillingError(409, 'このチームには手続き中または未払いの契約があります。契約者にご確認ください', 'has_subscription')
  // 事業者情報・規約・決済連携の準備が整っていなければ受け付けない(管理画面の設定に関わらず)
  const readiness = await billingReadiness(feature.key)
  if (!readiness.ready) {
    throw new BillingError(409, 'この機能は現在、新規のお申し込みを受け付けていません(準備中)', 'not_ready')
  }

  // 期限切れの申し込みを片付けてから、申し込み行を確保する(同じチーム・機能で同時に1件まで)
  const nowIso = new Date().toISOString()
  await sb(
    `/rest/v1/billing_checkout_sessions?team_id=eq.${teamId}&feature_key=eq.${feature.key}&mode=eq.${mode}&status=in.(creating,open)&expires_at=lt.${nowIso}`,
    { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { status: 'expired', updated_at: nowIso } }
  )
  const name = await teamName(teamId)
  let row
  const inserted = await sb('/rest/v1/billing_checkout_sessions', {
    method: 'POST',
    headers: { prefer: 'return=representation' },
    body: [{
      mode, team_id: teamId, team_name_snapshot: name, feature_key: feature.key, owner_user_id: user.id,
      stripe_price_id: price.stripe_price_id, status: 'creating', terms_version: agreedTermsVersion, privacy_version: agreedPrivacyVersion,
    }],
  })
  if (inserted.ok) {
    row = inserted.data[0]
  } else if (inserted.status === 409) {
    const rows = await sbOrThrow(
      `/rest/v1/billing_checkout_sessions?select=*&team_id=eq.${teamId}&feature_key=eq.${feature.key}&mode=eq.${mode}&status=in.(creating,open)`
    )
    const current = rows?.[0]
    if (!current || current.owner_user_id !== user.id) {
      throw new BillingError(409, '別のメンバーがこのチームの申し込み手続き中です。しばらく(最大35分)してからお試しください', 'checkout_in_progress')
    }
    if (current.status === 'open' && current.url) {
      res.status(200).json({ url: current.url, reused: true })
      return
    }
    // 作成途中の申し込み(タイムアウト・別端末で同時に押した等): 同じ冪等キーで作るので、Stripe側でも二重にならない
    row = current
  } else {
    throw new Error(`checkout insert failed: ${inserted.status}`)
  }

  try {
    const customerId = await getOrCreateCustomer({ mode, teamId, userId: user.id, name, email })
    const origin = appOrigin(req)
    const meta = { team_id: teamId, feature_key: feature.key, owner_user_id: user.id, checkout_id: row.id }
    const session = await stripe(
      'POST',
      '/checkout/sessions',
      {
        mode: 'subscription',
        customer: customerId,
        client_reference_id: row.id,
        line_items: [{ price: price.stripe_price_id, quantity: 1 }],
        metadata: meta,
        subscription_data: { metadata: meta, description: `${name ?? 'チーム'}「${feature.name}」` },
        locale: 'ja',
        expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_TTL_MIN * 60,
        success_url: `${origin}/practice/schedule?billing=success`,
        cancel_url: `${origin}/practice/schedule?billing=canceled`,
        consent_collection: { terms_of_service: 'required' },
        // 申し込みが確定する画面(支払いボタンの直前)に、自動更新・解約・返金の条件を表示する
        custom_text: {
          submit: {
            message: [
              `対象チーム: ${name ?? '-'} / 有料機能: ${feature.name}`,
              `料金: 月額${price.unit_amount.toLocaleString('ja-JP')}円(税込)。初回はお申し込み時に決済し、以後は毎月の更新日に同額を自動で決済します(1年間継続した場合の目安: ${(price.unit_amount * 12).toLocaleString('ja-JP')}円。年額契約の料金ではありません)。`,
              '契約期間は1か月単位で、解約するまで自動で更新されます。契約者は「TEAM → 契約の管理」からいつでも解約でき、解約後も支払い済みの期間の終わりまで利用できます。次回の請求を希望しない場合は更新日より前に解約してください。',
              'お客様の都合による返金と日割りでの返金は原則として行いません(誤請求・二重請求などは状況に応じて返金します)。無料期間はありません。',
              '「申し込む」ボタンを押すと契約が成立し、初回の料金が決済されます。内容を変更する場合は、左上の戻るボタンでアプリに戻ってください(料金は発生しません)。',
            ].join('\n'),
          },
          terms_of_service_acceptance: {
            message: `[有料機能利用規約](${origin}/legal/paid-terms)、[プライバシーポリシー](${origin}/privacy-policy)、[特定商取引法に基づく表記](${origin}/legal/tokushoho)に同意します`,
          },
        },
      },
      { idempotencyKey: `checkout-${row.id}` }
    )
    await sbOrThrow(`/rest/v1/billing_checkout_sessions?id=eq.${row.id}`, {
      method: 'PATCH',
      headers: { prefer: 'return=minimal' },
      body: {
        status: 'open', stripe_customer_id: customerId, stripe_session_id: session.id, url: session.url,
        expires_at: new Date(session.expires_at * 1000).toISOString(), updated_at: new Date().toISOString(),
      },
    })
    res.status(200).json({ url: session.url })
  } catch (err) {
    // Stripe側でエラーになった場合は申し込み行を閉じ、すぐに再申し込みできるようにする
    if (err instanceof BillingError && err.code === 'stripe_error') {
      await sb(`/rest/v1/billing_checkout_sessions?id=eq.${row.id}`, {
        method: 'PATCH', headers: { prefer: 'return=minimal' }, body: { status: 'failed', updated_at: new Date().toISOString() },
      })
    }
    throw err
  }
}

async function handlePortal(req, res) {
  const mode = await assertModeMatchesDb()
  const user = await verifyUser(req)
  assertVerifiedEmail(user)
  const { subscriptionId } = parseBody(req)
  if (!/^[0-9a-f-]{36}$/i.test(subscriptionId || '')) throw new BillingError(400, '契約の指定が正しくありません', 'bad_subscription')
  const rows = await sbOrThrow(
    `/rest/v1/team_subscriptions?select=stripe_customer_id,owner_user_id&id=eq.${subscriptionId}&mode=eq.${mode}`
  )
  const sub = rows?.[0]
  // 契約を申し込んだ本人だけが管理できる(チームのメンバーかどうかは関係ない)
  if (!sub || sub.owner_user_id !== user.id) {
    throw new BillingError(403, 'この契約を管理できるのは、申し込んだ契約者だけです', 'not_owner')
  }
  const session = await stripe('POST', '/billing_portal/sessions', {
    customer: sub.stripe_customer_id,
    return_url: `${appOrigin(req)}/billing`,
    locale: 'ja',
  })
  res.status(200).json({ url: session.url })
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store')
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method not allowed' })
    return
  }
  try {
    const action = req.query?.action
    if (action === 'checkout') await handleCheckout(req, res)
    else if (action === 'portal') await handlePortal(req, res)
    else res.status(400).json({ error: 'unknown action' })
  } catch (err) {
    sendError(res, err)
  }
}
