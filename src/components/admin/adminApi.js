// 管理ダッシュボードの有料機能まわりのAPI呼び出し。
// 更新系は独自ヘッダー(x-admin-request)を付ける(サーバー側で同一オリジンと合わせて確認するCSRF対策)
export class ReauthRequiredError extends Error {}

export async function adminGet(view, params = {}) {
  const qs = new URLSearchParams({ view, ...params })
  const res = await fetch(`/api/admin/billing?${qs}`, { credentials: 'include' })
  if (res.status === 401) throw new Error('ログインの有効期限が切れました。再度ログインしてください')
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || '取得に失敗しました')
  return json
}

export async function adminPost(action, body) {
  let res
  try {
    res = await fetch(`/api/admin/billing?action=${action}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', 'x-admin-request': '1' },
      body: JSON.stringify(body),
    })
  } catch {
    // サーバーに届かなかった(通信の切断・タイムアウトなど)。サーバー側には記録が残らないため、反映状況の確認を促す
    throw new Error('通信に失敗しました。操作が反映されたかどうか、画面を再読み込みして確認してください')
  }
  const json = await res.json().catch(() => ({}))
  if (res.status === 401) throw new Error('ログインの有効期限が切れています。画面を再読み込みして、もう一度ログインしてください')
  if (res.status === 403 && json.code === 'reauth_required') throw new ReauthRequiredError(json.error)
  if (!res.ok) throw new Error(`${json.error || '操作に失敗しました'}${json.ref ? `(参照ID: ${json.ref})` : ''}`)
  // 上部の集計(開発・テスト専用チーム数など)を取り直すための通知
  window.dispatchEvent(new CustomEvent(ADMIN_DATA_CHANGED))
  return json
}

export const ADMIN_DATA_CHANGED = 'admin:data-changed'

export async function adminReauth(password, totp) {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', 'x-admin-request': '1' },
    body: JSON.stringify({ password, totp: totp || undefined, elevate: true }),
  })
  const json = await res.json().catch(() => ({}))
  if (res.status === 429) throw new Error('試行回数が上限に達しました。しばらくしてからお試しください')
  if (!res.ok) throw new Error(json.totpRequired ? '認証アプリの6桁のコードが正しくありません' : 'パスワードが正しくありません')
}

export function yen(n) {
  if (n === null || n === undefined) return '未取得'
  const v = Number(n)
  return `${v < 0 ? '-' : ''}¥${Math.abs(v).toLocaleString('ja-JP')}`
}

export function fmtDate(iso, withTime = false) {
  if (!iso) return '-'
  const d = new Date(iso)
  const date = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
  return withTime ? `${date} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : date
}
