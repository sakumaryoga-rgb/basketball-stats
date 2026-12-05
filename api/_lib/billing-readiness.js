// 新規の有料契約を受け付けてよい状態か。次のすべてが揃うまでは、管理画面で新規受付をオンにできず、申し込みも拒否する。
//   ・特定商取引法に基づく表記の事業者情報(src/lib/businessInfo.js)がすべて記入されている
//   ・有料機能利用規約の文面が確定している(src/lib/legal.js の PAID_TERMS_STATUS.final)
//   ・Stripeのシークレットキーと Webhook署名シークレットが設定され、キーの種類とDBの設定(テスト/本番)が一致している
//   ・その機能の料金(Stripe Price)が登録されている
import { BUSINESS_INFO, isBusinessInfoComplete } from '../../src/lib/businessInfo.js'
import { PAID_TERMS_STATUS } from '../../src/lib/legal.js'
import { billingSettings, sbOrThrow, stripeMode } from './billing-shared.js'

export async function billingReadiness(featureKey) {
  const mode = stripeMode()
  let dbMode = null
  try {
    dbMode = (await billingSettings()).entitlement_mode
  } catch {
    dbMode = null
  }
  let hasPrice = false
  if (mode && featureKey) {
    const rows = await sbOrThrow(
      `/rest/v1/feature_prices?select=id&feature_key=eq.${encodeURIComponent(featureKey)}&mode=eq.${mode}&is_current=eq.true`
    )
    hasPrice = rows.length > 0
  }
  const missingBusiness = Object.entries(BUSINESS_INFO)
    .filter(([, v]) => !(typeof v === 'string' && v.trim()))
    .map(([k]) => k)
  const checks = [
    { key: 'business_info', label: '特定商取引法に基づく表記の事業者情報', ok: isBusinessInfoComplete(), detail: missingBusiness.length ? `未記入: ${missingBusiness.join(', ')}` : null },
    { key: 'paid_terms', label: '有料機能利用規約の確定', ok: PAID_TERMS_STATUS.final === true },
    { key: 'stripe_key', label: 'Stripeのシークレットキー', ok: !!mode, detail: mode ? `${mode}モード` : null },
    { key: 'webhook_secret', label: 'Webhook署名シークレット', ok: !!process.env.STRIPE_WEBHOOK_SECRET },
    { key: 'mode_match', label: 'キーの種類とデータベースの設定(テスト/本番)の一致', ok: !!mode && mode === dbMode, detail: dbMode ? `DB: ${dbMode}` : null },
    { key: 'price', label: '料金(Stripe Price)の登録', ok: hasPrice },
  ]
  return { ready: checks.every((c) => c.ok), checks }
}
