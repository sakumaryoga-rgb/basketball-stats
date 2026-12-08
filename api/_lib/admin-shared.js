// 管理ダッシュボード(/admin, /api/admin/*)専用の共通ヘルパー。
// service role keyでのSupabaseアクセスはcontact-shared.jsのsupabaseRequestを再利用し、
// ここではdistinctカウントやCookie署名など管理ダッシュボード固有のロジックのみを持つ。

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { supabaseRequest } from './contact-shared.js'

export const ADMIN_SESSION_COOKIE = 'admin_session'
const SESSION_TTL_MS = 12 * 60 * 60 * 1000 // 12時間
const LOGIN_WINDOW_MS = 15 * 60 * 1000 // 15分
const LOGIN_MAX_FAILURES = 5

export async function countRows(table, query = '') {
  const response = await supabaseRequest(`/rest/v1/${table}${query ? `?${query}` : ''}`, {
    headers: { prefer: 'count=exact', range: '0-0' },
  })
  const contentRange = response.headers.get('content-range')
  return Number(contentRange?.split('/')[1] ?? 0)
}

export async function selectRows(table, query) {
  const response = await supabaseRequest(`/rest/v1/${table}?${query}`)
  return response.json()
}

export async function rpc(fn, args = {}) {
  const response = await supabaseRequest(`/rest/v1/rpc/${fn}`, {
    method: 'POST',
    body: args,
  })
  return response.json()
}

// --- 署名付きセッションCookie(管理者は1人の前提。DB/セッションストアは持たない) ---

function sessionSecret() {
  // 署名鍵はADMIN_STATS_SECRETから導出し、新たな環境変数は増やさない
  return createHash('sha256').update(process.env.ADMIN_STATS_SECRET || '').digest()
}

export function createAdminSessionCookieValue() {
  const expiresAt = Date.now() + SESSION_TTL_MS
  const payload = `admin.${expiresAt}`
  const signature = createHmac('sha256', sessionSecret()).update(payload).digest('hex')
  return { value: `${payload}.${signature}`, maxAgeSeconds: Math.floor(SESSION_TTL_MS / 1000) }
}

export function verifyAdminSessionCookieValue(cookieValue) {
  if (!cookieValue) return false
  const lastDot = cookieValue.lastIndexOf('.')
  if (lastDot < 0) return false
  const payload = cookieValue.slice(0, lastDot)
  const signature = cookieValue.slice(lastDot + 1)
  const expected = createHmac('sha256', sessionSecret()).update(payload).digest('hex')
  if (!safeEqualHex(signature, expected)) return false

  const [prefix, expiresAtStr] = payload.split('.')
  if (prefix !== 'admin') return false
  const expiresAt = Number(expiresAtStr)
  return Number.isFinite(expiresAt) && Date.now() < expiresAt
}

export function parseCookies(req) {
  const header = req.headers['cookie']
  const out = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim())
  }
  return out
}

// 長さが異なりうる16進文字列同士の定数時間比較(timingSafeEqualは長さ不一致で例外を投げるため、
// 先に固定長のハッシュへ変換してから比較する)
function safeEqualHex(a, b) {
  const ah = createHash('sha256').update(String(a)).digest()
  const bh = createHash('sha256').update(String(b)).digest()
  return timingSafeEqual(ah, bh)
}

// パスワード自体の定数時間比較(長さの異なる入力でも例外を投げないよう、
// 両者をSHA-256ダイジェスト化してから比較する)
export function safeEqualString(a, b) {
  const ah = createHash('sha256').update(String(a ?? '')).digest()
  const bh = createHash('sha256').update(String(b ?? '')).digest()
  return timingSafeEqual(ah, bh)
}

export function hashIpForAdmin(ip) {
  return createHash('sha256').update(`admin:${ip}:${process.env.CONTACT_HASH_SALT || ''}`).digest('hex')
}

// 送信元のIPは共通の関数(Vercel の専用ヘッダーを優先)
export { getClientIp } from './client-ip.js'

// 直近15分の「失敗した」ログイン試行が上限に達しているか(達していればtrue=拒否すべき)
export async function isLoginRateLimited(ipHash) {
  const since = new Date(Date.now() - LOGIN_WINDOW_MS).toISOString()
  const count = await countRows('admin_login_attempts', `ip_hash=eq.${ipHash}&created_at=gte.${since}`)
  return count >= LOGIN_MAX_FAILURES
}

export async function recordLoginFailure(ipHash) {
  await supabaseRequest('/rest/v1/admin_login_attempts', {
    method: 'POST',
    headers: { prefer: 'return=minimal' },
    body: [{ ip_hash: ipHash }],
  })
}

// --- 更新系の管理APIの保護(有料機能・利用権限の変更) ---

// 重要な操作(料金・提供停止・契約者の付け替え等)の前に、パスワード(と二段階認証)を入れ直して発行する短期Cookie
export const ADMIN_ELEVATED_COOKIE = 'admin_elevated'
const ELEVATED_TTL_MS = 10 * 60 * 1000 // 10分

export function createElevatedCookieValue() {
  const expiresAt = Date.now() + ELEVATED_TTL_MS
  const payload = `elevated.${expiresAt}`
  const signature = createHmac('sha256', sessionSecret()).update(payload).digest('hex')
  return { value: `${payload}.${signature}`, maxAgeSeconds: Math.floor(ELEVATED_TTL_MS / 1000) }
}

export function verifyElevatedCookieValue(cookieValue) {
  if (!cookieValue) return false
  const lastDot = cookieValue.lastIndexOf('.')
  if (lastDot < 0) return false
  const payload = cookieValue.slice(0, lastDot)
  const expected = createHmac('sha256', sessionSecret()).update(payload).digest('hex')
  if (!safeEqualHex(cookieValue.slice(lastDot + 1), expected)) return false
  const [prefix, expiresAtStr] = payload.split('.')
  return prefix === 'elevated' && Date.now() < Number(expiresAtStr)
}

// CSRF対策: 更新系はCookie(SameSite=Strict)に加えて、同一オリジンからの要求であることと独自ヘッダーを確認する
// (他サイトのフォームや画像タグからは独自ヘッダーを付けられない)
export function isSameOriginAdminRequest(req) {
  if (req.headers['x-admin-request'] !== '1') return false
  const origin = req.headers['origin']
  const host = req.headers['x-forwarded-host'] || req.headers['host']
  if (!origin || !host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

// --- 二段階認証(TOTP, RFC 6238)。ADMIN_TOTP_SECRET(Base32)が設定されているときだけ有効 ---

function base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const clean = String(input).toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = ''
  for (const ch of clean) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
  const bytes = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

function totpAt(secret, counter) {
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac('sha1', base32Decode(secret)).update(buf).digest()
  const offset = hmac[hmac.length - 1] & 0xf
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  return String(code).padStart(6, '0')
}

export function isTotpEnabled() {
  return !!process.env.ADMIN_TOTP_SECRET
}

export function verifyTotp(code, now = Date.now()) {
  if (!isTotpEnabled()) return true
  if (!/^\d{6}$/.test(String(code ?? ''))) return false
  const counter = Math.floor(now / 1000 / 30)
  // 前後30秒のずれまで許容する
  return [-1, 0, 1].some((d) => safeEqualString(totpAt(process.env.ADMIN_TOTP_SECRET, counter + d), String(code)))
}
