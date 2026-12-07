// client_errors へ送る前に message/stack から秘密情報らしき文字列を除去する保険的な処理。
// アプリ側で意図的にトークン等を渡すことは無いが、fetchのエラーメッセージ等に
// URLがそのまま含まれるケースがあるため、二重防御としてマスクしておく。
// 文字数の制限は、伏せた後に適用する(切り詰めで秘密情報の一部だけが残らないように)。
// 入力内容などのあらゆる自由記述を検出できるものではない(残る制約は報告書を参照)。

const MAX_MESSAGE_LENGTH = 500
const MAX_STACK_LENGTH = 2000

export function maskSecrets(text) {
  return String(text)
    .replace(/\?[^\s"')]+/g, '') // URLのクエリ文字列(?t= の共有トークンなど)
    .replace(/(\/[^\s"'()#]*)#[^\s"')]+/g, '$1#[redacted]') // URLのフラグメント(スケジュール共有リンク /s#トークン など)
    .replace(/#[A-Za-z0-9_-]{20,}/g, '#[redacted]') // パスを伴わないフラグメントのトークン
    .replace(/\/t\/[^\s/?#"')]+/g, '/t/[redacted]') // チーム招待URLのトークン(base64url。「-」「_」を含む)
    .replace(/Bearer\s+[A-Za-z0-9\-_.~+/=]+/gi, 'Bearer [redacted]') // Authorizationヘッダらしき文字列
    .replace(/eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/g, '[redacted-jwt]') // JWT形式
    .replace(/\b(access_token|refresh_token|token|apikey|api_key|password|secret)(["']?\s*[:=]\s*["']?)[^\s&"',)}]+/gi, '$1$2[redacted]') // キーと値の形の認証情報
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]') // メールアドレス
    .replace(/\b0\d{1,4}-?\d{1,4}-?\d{3,4}\b/g, '[phone]') // 電話番号らしき数字
    .replace(/"[^"\n]*"/g, '"[redacted]"') // 二重引用符で囲まれた値(DBのエラーの入力値、JSON.parse のエラーの入力の断片など)
}

export function sanitizeMessage(message) {
  if (!message) return ''
  return maskSecrets(message).slice(0, MAX_MESSAGE_LENGTH)
}

export function sanitizeStack(stack) {
  if (!stack) return null
  return maskSecrets(stack).slice(0, MAX_STACK_LENGTH)
}
