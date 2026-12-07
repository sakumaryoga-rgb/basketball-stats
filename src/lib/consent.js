import { supabase } from '@/supabaseClient'
import { PRIVACY_VERSION, TERMS_VERSION } from '@/lib/legal'
import { isPreviewDeployment } from '@/lib/deployEnv'

// 利用規約・プライバシーポリシーへの同意の記録。オンボーディングの同意ポップアップと、改定時の再同意(ReconsentGate)で共通に使う。
// この同意は本サービス全体の利用条件への同意で、プロ版の申し込み・有料の契約・料金への同意ではない
// (有料機能利用規約への同意は、有料機能の申し込み時に別に求める)。
//
// 端末での同意と、サーバーへの記録(追記専用ログ user_consents)を分けて管理する:
//   ・端末での同意(versionedKey): 同意した版・日時・匿名アカウント。これがあれば同意の画面を出さない
//     (サーバーへの記録に失敗しても、同じ版への同意をもう一度求めない)
//   ・未記録の同意(PENDING_KEY): サーバーへの記録が済んでいない同意。起動時・通信の復旧時・画面に戻ったときに記録し直す
//   ・記録済み(RECORDED_KEY): サーバーへの記録が済んだ「匿名アカウント|利用規約の版|プライバシーポリシーの版」
// 重複の防止: 記録の前に、同じ匿名アカウント・同じ版の行がサーバーにあるかを確かめ(本人の行は読める)、なければ追記する。
//   同じ端末の複数のタブ・連続した操作は、Web Locks(使えない環境ではタブの中の1つの処理)で1つずつ実行する
//   (未記録の一覧の読み書き=PENDING_LOCK、サーバーへの記録=SYNC_LOCK)。未記録の同意は件数を理由に切り捨てない。
//   DB に一意の制約はないため、Web Locks が使えない環境で複数のタブが同時に記録すると、重複する可能性は残る(DB の変更はしない)。
// 匿名アカウント: 未記録の同意は、同意した時点の匿名アカウントに結び付け、そのアカウントでログインしているときだけ記録する
//   (別の匿名アカウントで記録しない)。同意した時点でアカウントがまだない場合(オンボーディング)は、参加・作成で作ったアカウントに結び付ける。
// 日時: サーバーの agreed_at は、記録した時点のサーバーの日時(既定値)。端末で同意した日時は端末にだけ残す
//   (user_consents に端末の日時の列はない。再試行で記録した場合、agreed_at は同意した日時より後になる)。
// Preview: 本番DBにつながるため、サーバーへは記録しない(端末での同意・再同意の流れだけを確かめられる)。

// 旧フラグ(agreedToTermsAndPrivacyAt)からキー名を変更し、チェックボックス必須の
// より厳密な同意フローに変わったことを機に、既存利用者にも再同意を求める。
export const CONSENT_STORAGE_KEY = 'termsAndPrivacyConsent'
// 版ごとの同意の記録。旧版のアプリ(PWAの更新前)が CONSENT_STORAGE_KEY を旧版の値で上書きしても、
// 新版で同意済みであることが失われないように、版ごとのキーにも残す。値: { agreedAt, userId(なければ null) }
const versionedKey = (terms, privacy) => `${CONSENT_STORAGE_KEY}:${terms}|${privacy}`
const PENDING_KEY = 'termsAndPrivacyConsentPending'
const RECORDED_KEY = 'termsAndPrivacyConsentRecordedUser'
const recordedValue = (userId) => `${userId}|${TERMS_VERSION}|${PRIVACY_VERSION}`

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function currentRecord() {
  const raw = (() => {
    try {
      return localStorage.getItem(versionedKey(TERMS_VERSION, PRIVACY_VERSION))
    } catch {
      return null
    }
  })()
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? v : { agreedAt: raw, userId: null }
  } catch {
    return { agreedAt: raw, userId: null } // 以前の形式(日時の文字列だけ)
  }
}

// この端末で、現在の版に同意済みか。userId を渡すと、別の匿名アカウントで同意した記録は同意済みとみなさない。
// sessionChecked: セッションを確かめた結果、ログイン中のアカウントがない(userId なし)場合。以前の匿名アカウントで同意した記録は
// 新しく作るアカウントの同意ではないため、同意済みとみなさない(アカウントがない時点の同意だけを有効とする)
export function hasCurrentConsent(userId = null, { sessionChecked = false } = {}) {
  if (typeof window === 'undefined') return false
  const rec = currentRecord()
  if (rec && sessionChecked && !userId) return !rec.userId
  if (rec) return !userId || !rec.userId || rec.userId === userId
  const main = readJson(CONSENT_STORAGE_KEY, null)
  return !!main && main.termsVersion === TERMS_VERSION && main.privacyVersion === PRIVACY_VERSION
}

// この端末で、以前の版を含めて同意したことがあるか(改定の再同意と、初めての同意の文言の切り替えに使う)
export function hasAnyPastConsent() {
  if (typeof window === 'undefined') return false
  try {
    return !!localStorage.getItem(CONSENT_STORAGE_KEY) || Object.keys(localStorage).some((k) => k.startsWith(`${CONSENT_STORAGE_KEY}:`))
  } catch {
    return false
  }
}

// 未記録の同意の保存が端末でできなかったとき(保存領域の不足・保存の禁止など)の、このタブの中だけの控え。
// 画面を閉じると失われるため、その場合はサーバーへの記録を保証できない(コンソールに警告を出す)
let memoryPending = []

function readPending() {
  const list = readJson(PENDING_KEY, [])
  const stored = Array.isArray(list) ? list : []
  return [...stored, ...memoryPending.filter((m) => !stored.some((e) => sameEntry(e, m)))]
}
// 件数を理由に切り捨てない(同じ匿名アカウント・同じ版の組は1件にまとめるため、件数は同意した組の数までしか増えない)
function writePending(list) {
  try {
    if (list.length) localStorage.setItem(PENDING_KEY, JSON.stringify(list))
    else localStorage.removeItem(PENDING_KEY)
    memoryPending = []
    return true
  } catch {
    memoryPending = list
    console.warn('同意の記録を端末に保存できませんでした。この画面を閉じる前に通信できない場合、サーバーへの記録は保証されません')
    return false
  }
}
const sameEntry = (a, b) => a.userId === b.userId && a.terms === b.terms && a.privacy === b.privacy

// 排他処理: 未記録の同意の読み書きは PENDING_LOCK、サーバーへの記録は SYNC_LOCK で、同じ端末のタブの間で1つずつ実行する。
// (記録の通信中でも、別のタブの新しい同意の追加は待たされない。未記録の一覧の読み書きは常に PENDING_LOCK の中で、読み直してから書く)
// Web Locks が使えない環境では、このタブの中だけで順番に実行する(別のタブとの読み書きは、読み直してから書くことで取りこぼしを減らす)
const PENDING_LOCK = 'basketball-stats-consent-pending'
const SYNC_LOCK = 'basketball-stats-consent-sync'
const localChains = {}
function withLock(name, fn) {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) return navigator.locks.request(name, fn)
  const run = (localChains[name] ?? Promise.resolve()).then(fn, fn)
  localChains[name] = run.catch(() => {})
  return run
}
const mutatePending = (fn) => withLock(PENDING_LOCK, () => writePending(fn(readPending())))

// 端末に同意を記録し、サーバーへの記録を未記録として登録する(同じ内容の未記録の同意は重ねない)。userId: 同意した時点の匿名アカウント
// 端末での同意は直ちに記録する(画面はすぐ閉じてよい)。未記録の一覧への追加は排他処理の中で行うため、記録し直す前に await する
export async function saveConsent(userId = null) {
  const agreedAt = new Date().toISOString()
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, agreedAt }))
    localStorage.setItem(versionedKey(TERMS_VERSION, PRIVACY_VERSION), JSON.stringify({ agreedAt, userId: userId ?? null }))
  } catch {
    console.warn('同意を端末に保存できませんでした(次に開いたときに、もう一度同意をお願いすることがあります)')
  }
  if (isPreviewDeployment()) return // Preview: サーバーへは記録しない
  const entry = { userId: userId ?? null, terms: TERMS_VERSION, privacy: PRIVACY_VERSION, agreedAt }
  await mutatePending((list) => (list.some((e) => sameEntry(e, entry)) ? list : [...list, entry]))
}

// 同意した時点でアカウントがなかった未記録の同意を、参加・作成で作ったアカウント(ログイン中のアカウント)に結び付ける
function claimUnbound(userId) {
  return withLock(PENDING_LOCK, () => {
    const list = readPending()
    if (list.some((e) => e.userId == null)) {
      writePending(list.map((e) => (e.userId == null ? { ...e, userId } : e)).filter((e, i, all) => all.findIndex((x) => sameEntry(x, e)) === i))
    }
    const rec = currentRecord()
    if (rec && rec.userId == null) {
      try {
        localStorage.setItem(versionedKey(TERMS_VERSION, PRIVACY_VERSION), JSON.stringify({ ...rec, userId }))
      } catch {
        // 端末での同意の結び付けができなくても、未記録の同意の記録は続ける
      }
    }
  })
}

async function sessionUserId() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.user?.id ?? null
}

async function syncOnce(userId) {
  // 記録の対象の一覧は、SYNC_LOCK の中で毎回読み直す(別のタブで記録・追加された分を反映する)
  for (const entry of readPending()) {
    if (entry.userId !== userId) continue // 別の匿名アカウントの同意は、このアカウントで記録しない
    // 記録の途中で匿名アカウントが変わった場合は中断する(RLS でも本人以外の行は追記できない)
    if ((await sessionUserId()) !== userId) return
    const done = () =>
      mutatePending((list) => list.filter((e) => !sameEntry(e, entry))).then(() => {
        if (entry.terms === TERMS_VERSION && entry.privacy === PRIVACY_VERSION) {
          try {
            localStorage.setItem(RECORDED_KEY, recordedValue(userId))
          } catch {
            // 記録済みの印を残せなくても、次回は記録の前の確認で重ねない
          }
        }
      })
    try {
      if (entry.terms === TERMS_VERSION && entry.privacy === PRIVACY_VERSION && localStorage.getItem(RECORDED_KEY) === recordedValue(userId)) {
        await done()
        continue
      }
      const { data, error: readError } = await supabase
        .from('user_consents')
        .select('id')
        .eq('user_id', userId)
        .eq('terms_version', entry.terms)
        .eq('privacy_version', entry.privacy)
        .limit(1)
      if (readError) throw readError
      if (!data?.length) {
        const { error } = await supabase.from('user_consents').insert({ user_id: userId, terms_version: entry.terms, privacy_version: entry.privacy })
        if (error) throw error
      }
      // 記録が済んだ(またはサーバーに既にあった)ものだけを未記録の一覧から消す
      await done()
    } catch (err) {
      // 失敗しても同意自体は端末に記録済みなので、利用をブロックしない(次の機会に再試行する)
      console.error('同意記録のサーバー保存に失敗しました(端末には記録済みです。あとで再試行します)', err?.code ?? '')
    }
  }
}

let running = null // このタブの中での実行。実行中に呼ばれたら、終わったあとにもう一度実行する(その間に追加された同意も記録する)
let again = false
let latestUser = null

// 未記録の同意のうち、ログイン中の匿名アカウントのものをサーバーに記録する(失敗したものは残して次の機会に再試行する)
export function syncPendingConsents(userId) {
  if (!userId || typeof window === 'undefined' || isPreviewDeployment()) return Promise.resolve()
  latestUser = userId
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    do {
      again = false
      const uid = latestUser
      await claimUnbound(uid)
      await withLock(SYNC_LOCK, () => syncOnce(uid))
    } while (again)
  })().finally(() => {
    running = null
  })
  return running
}

// 利用規約・プライバシーポリシーの画面を、この版で開いたか(同意ポップアップの「確認済み」の表示)
export function viewedCurrentDocs() {
  if (typeof window === 'undefined') return { terms: false, privacy: false }
  return {
    terms: sessionStorage.getItem('viewedTermsVersion') === TERMS_VERSION,
    privacy: sessionStorage.getItem('viewedPrivacyVersion') === PRIVACY_VERSION,
  }
}
