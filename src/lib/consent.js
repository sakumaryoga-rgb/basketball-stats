import { supabase } from '@/supabaseClient'
import { PRIVACY_VERSION, TERMS_VERSION } from '@/lib/legal'

// 利用規約・プライバシーポリシーへの同意の記録(端末内 + サーバーの追記専用ログ user_consents)。
// オンボーディングの同意ポップアップと、改定時の再同意(ReconsentGate)で共通に使う。
// この同意は本サービス全体の利用条件への同意で、プロ版の申し込み・有料の契約・料金への同意ではない
// (有料機能利用規約への同意は、有料機能の申し込み時に別に求める)。

// 旧フラグ(agreedToTermsAndPrivacyAt)からキー名を変更し、チェックボックス必須の
// より厳密な同意フローに変わったことを機に、既存利用者にも再同意を求める。
export const CONSENT_STORAGE_KEY = 'termsAndPrivacyConsent'
// 版ごとの同意の記録。旧版のアプリ(PWAの更新前)が CONSENT_STORAGE_KEY を旧版の値で上書きしても、
// 新版で同意済みであることが失われないように、版ごとのキーにも残す
const versionedKey = (terms, privacy) => `${CONSENT_STORAGE_KEY}:${terms}|${privacy}`
// 同意記録をサーバーに保存済みのユーザー。匿名ユーザーはチームへの参加・作成のときに作るため、
// 同意した時点ではユーザーがまだいないことがある。その場合は、参加・作成でユーザーを作った後に保存する
const CONSENT_RECORDED_KEY = 'termsAndPrivacyConsentRecordedUser'

export function hasCurrentConsent() {
  if (typeof window === 'undefined') return false
  try {
    if (localStorage.getItem(versionedKey(TERMS_VERSION, PRIVACY_VERSION))) return true
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw)
    return parsed.termsVersion === TERMS_VERSION && parsed.privacyVersion === PRIVACY_VERSION
  } catch {
    return false
  }
}

export function saveConsent() {
  const agreedAt = new Date().toISOString()
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, agreedAt }))
  localStorage.setItem(versionedKey(TERMS_VERSION, PRIVACY_VERSION), agreedAt)
}

export async function recordConsent(userId) {
  if (!userId || !hasCurrentConsent()) return
  try {
    if (localStorage.getItem(CONSENT_RECORDED_KEY) === `${userId}|${TERMS_VERSION}|${PRIVACY_VERSION}`) return
    const { error } = await supabase.from('user_consents').insert({
      user_id: userId,
      terms_version: TERMS_VERSION,
      privacy_version: PRIVACY_VERSION,
    })
    if (error) throw error
    localStorage.setItem(CONSENT_RECORDED_KEY, `${userId}|${TERMS_VERSION}|${PRIVACY_VERSION}`)
  } catch (err) {
    // 失敗しても同意自体は端末に記録済みなので、利用をブロックしない
    console.error('同意記録のサーバー保存に失敗しました(端末には記録済みです)', err?.code ?? '')
  }
}

// 利用規約・プライバシーポリシーの画面を、この版で開いたか(同意ポップアップの「確認済み」の表示)
export function viewedCurrentDocs() {
  if (typeof window === 'undefined') return { terms: false, privacy: false }
  return {
    terms: sessionStorage.getItem('viewedTermsVersion') === TERMS_VERSION,
    privacy: sessionStorage.getItem('viewedPrivacyVersion') === PRIVACY_VERSION,
  }
}
