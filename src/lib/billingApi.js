// 有料機能の申し込み・契約管理のサーバーAPI(api/billing.js)の呼び出し
import { supabase } from '@/supabaseClient'
import { PAID_TERMS_VERSION, PRIVACY_VERSION } from '@/lib/legal'

async function post(action, body) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('ログイン情報を確認できませんでした。画面を再読み込みしてください')
  let response
  try {
    response = await fetch(`/api/billing?action=${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('通信できませんでした。電波の良いところでもう一度お試しください')
  }
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error || '処理できませんでした。時間をおいて再度お試しください')
  return json
}

// Stripeの申し込み画面へ移動する
// expectedAmount: 確認画面に表示した月額(税込)。サーバー側で実際に適用される料金と一致しなければ申し込みを止める
export async function startCheckout(teamId, featureKey, expectedAmount) {
  const { url } = await post('checkout', { teamId, featureKey, expectedAmount, agreedTermsVersion: PAID_TERMS_VERSION, agreedPrivacyVersion: PRIVACY_VERSION })
  window.location.assign(url)
}

// Stripeの契約管理画面(契約者本人のみ)へ移動する
export async function openBillingPortal(subscriptionId) {
  const { url } = await post('portal', { subscriptionId })
  window.location.assign(url)
}
