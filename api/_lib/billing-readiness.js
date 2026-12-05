// 新規の有料契約を受け付けてよい状態か。次のすべてが揃うまでは、管理画面で新規受付をオンにできず、申し込みも拒否する。
//   ・特定商取引法に基づく表記の事業者情報(src/lib/businessInfo.js)が確定している
//   ・所在地・電話番号を「請求があれば開示」とする場合は、開示請求への対応体制が整っている
//   ・有料機能利用規約の文面が確定している(src/lib/legal.js の PAID_TERMS_STATUS.final)
//   ・プライバシーポリシーの有料機能に関する記載が確定している(PRIVACY_PAID_SECTION_STATUS.final)
//   ・契約者向けのメール確認が本番で正常に動作することを確認した(src/lib/billingLaunch.js)
//   ・Stripeのシークレットキーと Webhook署名シークレットが設定され、キーの種類とDBの設定(テスト/本番)が一致している
//   ・その機能の料金(Stripe Price)が登録されている
import { BUSINESS_INFO, DISCLOSE_ON_REQUEST, businessInfoIssues } from '../../src/lib/businessInfo.js'
import { PAID_TERMS_STATUS, PRIVACY_PAID_SECTION_STATUS } from '../../src/lib/legal.js'
import { BILLING_LAUNCH_CHECKS } from '../../src/lib/billingLaunch.js'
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
  const issues = businessInfoIssues()
  const usesDisclosure = BUSINESS_INFO.address === DISCLOSE_ON_REQUEST || BUSINESS_INFO.phone === DISCLOSE_ON_REQUEST
  const checks = [
    { key: 'business_info', label: '特定商取引法に基づく表記の事業者情報', ok: issues.length === 0, detail: issues.length ? `未確定: ${issues.join('、')}` : null },
    ...(usesDisclosure ? [{ key: 'disclosure_process', label: '所在地・電話番号の開示請求への対応体制', ok: BUSINESS_INFO.disclosureProcessReady === true }] : []),
    { key: 'paid_terms', label: '有料機能利用規約の確定', ok: PAID_TERMS_STATUS.final === true },
    { key: 'privacy_policy', label: 'プライバシーポリシー(有料機能に関する記載)の確定', ok: PRIVACY_PAID_SECTION_STATUS.final === true },
    { key: 'contractor_email', label: '契約者向けメール確認の動作確認(独自SMTP)', ok: BILLING_LAUNCH_CHECKS.contractorEmailVerified === true },
    { key: 'environments', label: '特定商取引法に基づく表記の動作環境での実機確認', ok: BILLING_LAUNCH_CHECKS.supportedEnvironmentsVerified === true },
    { key: 'stripe_key', label: 'Stripeのシークレットキー', ok: !!mode, detail: mode ? `${mode}モード` : null },
    { key: 'webhook_secret', label: 'Webhook署名シークレット', ok: !!process.env.STRIPE_WEBHOOK_SECRET },
    { key: 'mode_match', label: 'キーの種類とデータベースの設定(テスト/本番)の一致', ok: !!mode && mode === dbMode, detail: dbMode ? `DB: ${dbMode}` : null },
    { key: 'price', label: '料金(Stripe Price)の登録', ok: hasPrice },
  ]
  return { ready: checks.every((c) => c.ok), checks }
}
