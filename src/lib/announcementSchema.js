// お知らせ(src/content/announcements/*.md)の形式の定義と検査。
// ビルド時(vite-plugins/announcements.js)とブラウザ側(lib/announcements.js)の両方から使うため、
// Node・ブラウザのどちらの機能にも依存しない(import しない)純粋な関数だけを置く。
// 将来 Supabase など別の取得元に移したときも、取得したデータをこの検査に通してから表示する。

export const ANNOUNCEMENT_CATEGORIES = {
  NEWS: '一般のお知らせ',
  UPDATE: 'アップデート情報',
  SECURITY: 'セキュリティ情報',
  MAINTENANCE: 'メンテナンス情報',
  IMPORTANT: '重要なお知らせ',
}

export const ANNOUNCEMENT_STATUSES = ['published', 'draft']

// 記事ID: 英小文字・数字・ハイフン(URL の一部になり、既読の管理にも使う。一度公開したら変えない)。
// 「.」を含めない(vercel.json の書き換えは「.」を含むパスを静的ファイルとして扱うため)
export const ANNOUNCEMENT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/

// 記事に使える画像: アプリ内の静的ファイル(public/announcements/ 以下)だけ。
// 外部のURL・data:・「..」・クエリ・フラグメントは使えない
const IMAGE_PATH_PATTERN = /^\/announcements\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:webp|png|jpe?g|gif|avif)$/

// 制御文字(U+0000〜U+001F・U+007F)を含むか。allowNewline: タブ・改行を許す。spaceIsControl: 空白(U+0020)も含めて判定する
function hasControlChar(text, { allowNewline = false, spaceIsControl = false } = {}) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (allowNewline && (c === 9 || c === 10)) continue
    if (c < 0x20 || c === 0x7f || (spaceIsControl && c === 0x20)) return true
  }
  return false
}

export function isSafeImagePath(value) {
  if (typeof value !== 'string' || value.length > 200) return false
  if (value.includes('..') || value.includes('//')) return false
  return IMAGE_PATH_PATTERN.test(value)
}

// リンク先の分類。
//   internal: アプリ内のパス(/ で始まり、// で始まらない)
//   external: https:// または http:// のURL
//   mailto:   メールアドレス
//   anchor:   同じページ内(#...)
// それ以外(javascript:・data:・vbscript:・相対パスなど)は null(リンクにしない)
export function classifyLink(value) {
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (v === '' || v.length > 2000) return null
  // 制御文字・空白を含むURLは使わない(「java\tscript:」のような書き方を防ぐ)
  if (hasControlChar(v, { spaceIsControl: true })) return null
  if (v.startsWith('#')) return /^#[A-Za-z0-9_-]+$/.test(v) ? 'anchor' : null
  if (v.startsWith('/')) {
    // 「//」「/\」で始まるものは別のサイトを指しうるため使わない(%5C はエンコードされた「\」)
    if (v.startsWith('//') || v.includes('\\') || /%5c/i.test(v)) return null
    return /^\/[A-Za-z0-9\-._~/?#[\]@!$&'()*+,;=%]*$/.test(v) ? 'internal' : null
  }
  if (/^mailto:/i.test(v)) return /^mailto:[^@\s]+@[^@\s]+$/i.test(v) ? 'mailto' : null
  let url
  try {
    url = new URL(v)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username || url.password) return null
  return 'external'
}

// Markdown の表示(react-markdown の urlTransform)に使う。安全でない画像・リンク先は空にする(表示側でリンク・画像にしない)
export function safeUrlTransform(url, key) {
  if (key === 'src') return isSafeImagePath(url) ? url : ''
  if (key === 'href') return classifyLink(url) ? url : ''
  return ''
}

// ===== Front Matter =====
// 先頭の「---」で囲んだ部分を「キー: 値」の行として読む(YAML の一部だけに対応する)。
//   値: "文字列"(ダブルクォート。JSON と同じエスケープ) / '文字列' / null / true / false / 数値 /
//       [ ... ] または { ... }(JSON の書き方。関連リンクの一覧に使う) / クォートなしの文字列
// 複数行の値・入れ子のインデントには対応しない(書き間違いを黙って受け入れないため、解釈できない行はエラーにする)
export function parseFrontMatter(source) {
  const errors = []
  const text = String(source ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)
  if (!m) return { meta: null, body: text, errors: ['先頭に「---」で囲んだメタデータ(Front Matter)がありません'] }
  const meta = {}
  m[1].split('\n').forEach((line, i) => {
    if (/^\s*(#.*)?$/.test(line)) return
    const kv = /^([A-Za-z][A-Za-z0-9_]*):(?:[ \t]+(.*?))?[ \t]*$/.exec(line)
    if (!kv) {
      errors.push(`メタデータの${i + 2}行目を読めません: ${line.slice(0, 60)}`)
      return
    }
    const [, key, raw = ''] = kv
    if (Object.prototype.hasOwnProperty.call(meta, key)) errors.push(`メタデータの「${key}」が重複しています`)
    try {
      meta[key] = parseScalar(raw)
    } catch {
      errors.push(`メタデータの「${key}」の値を読めません`)
    }
  })
  return { meta, body: text.slice(m[0].length), errors }
}

function parseScalar(raw) {
  const v = raw.trim()
  if (v === '' || v === 'null' || v === '~') return null
  if (v === 'true') return true
  if (v === 'false') return false
  if (v.startsWith('"') || v.startsWith('[') || v.startsWith('{')) return JSON.parse(v)
  if (v.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(v)) throw new Error('quote')
    return v.slice(1, -1).replace(/''/g, "'")
  }
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v)
  return v
}

// ===== 日時 =====
// 公開日時・更新日時は日本時間(JST)を基準にする。
//   "2026-12-08"                    → 2026-12-08 00:00(JST)
//   "2026-12-08T20:00:00+09:00"     → そのまま(タイムゾーンの指定が必要)
// タイムゾーンのない日時("2026-12-08T20:00")は、どの時刻か曖昧になるためエラーにする
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/

export function parseJstDateTime(value) {
  if (typeof value !== 'string') return null
  let iso
  let parts
  if ((parts = DATE_ONLY.exec(value))) iso = `${value}T00:00:00+09:00`
  else if ((parts = DATE_TIME.exec(value))) iso = value
  else return null
  const [, y, mo, d] = parts.map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  // 2月30日などの存在しない日付を受け入れない(その日時を JST で表したときの年月日と一致するか)
  const jst = new Date(t + 9 * 3600 * 1000)
  if (DATE_ONLY.test(value) && (jst.getUTCFullYear() !== y || jst.getUTCMonth() + 1 !== mo || jst.getUTCDate() !== d)) return null
  if (!DATE_ONLY.test(value)) {
    const offset = parts[7] === 'Z' ? 0 : (parts[7][0] === '-' ? -1 : 1) * (Number(parts[7].slice(1, 3)) * 60 + Number(parts[7].slice(4, 6)))
    const local = new Date(t + offset * 60 * 1000)
    if (local.getUTCFullYear() !== y || local.getUTCMonth() + 1 !== mo || local.getUTCDate() !== d) return null
  }
  return t
}

// ===== メタデータの検査 =====
const ALLOWED_KEYS = ['id', 'title', 'description', 'category', 'publishedAt', 'updatedAt', 'coverImage', 'coverAlt', 'status', 'links']
const LIMITS = { title: 80, description: 160, coverAlt: 200, linkLabel: 60, links: 10 }

// 戻り値: { ok, value, errors }。value は表示に使う形(公開日時は数値の時刻も持つ)
export function validateAnnouncementMeta(meta) {
  const errors = []
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return { ok: false, value: null, errors: ['メタデータがありません'] }
  for (const key of Object.keys(meta)) {
    if (!ALLOWED_KEYS.includes(key)) errors.push(`メタデータに未対応の項目「${key}」があります(書き間違いの可能性があります)`)
  }
  const str = (key, { required = true, max } = {}) => {
    const v = meta[key]
    if (v == null || v === '') {
      if (required) errors.push(`「${key}」は必須です`)
      return null
    }
    if (typeof v !== 'string') {
      errors.push(`「${key}」は文字列で指定してください`)
      return null
    }
    const t = v.trim()
    if (max && [...t].length > max) errors.push(`「${key}」は${max}文字以内にしてください`)
    if (hasControlChar(t, { allowNewline: true })) errors.push(`「${key}」に制御文字が含まれています`)
    return t
  }

  const id = str('id')
  if (id && !ANNOUNCEMENT_ID_PATTERN.test(id)) errors.push('「id」は英小文字・数字・ハイフンの3〜64文字にしてください(例: 2026-12-08-update)')
  const title = str('title', { max: LIMITS.title })
  const description = str('description', { max: LIMITS.description })
  const category = str('category')
  if (category && !Object.prototype.hasOwnProperty.call(ANNOUNCEMENT_CATEGORIES, category)) {
    errors.push(`「category」は ${Object.keys(ANNOUNCEMENT_CATEGORIES).join(' / ')} のいずれかにしてください`)
  }
  const status = str('status')
  if (status && !ANNOUNCEMENT_STATUSES.includes(status)) errors.push('「status」は published か draft にしてください')

  const publishedAtRaw = str('publishedAt')
  const publishedTime = publishedAtRaw ? parseJstDateTime(publishedAtRaw) : null
  if (publishedAtRaw && publishedTime == null) errors.push('「publishedAt」は "2026-12-08T20:00:00+09:00" または "2026-12-08" の形で指定してください')
  const updatedAtRaw = str('updatedAt', { required: false })
  const updatedTime = updatedAtRaw ? parseJstDateTime(updatedAtRaw) : null
  if (updatedAtRaw && updatedTime == null) errors.push('「updatedAt」は "2026-12-09T10:00:00+09:00" または "2026-12-09" の形で指定してください')
  if (publishedTime != null && updatedTime != null && updatedTime < publishedTime) errors.push('「updatedAt」が「publishedAt」より前になっています')

  const coverImage = str('coverImage', { required: false })
  if (coverImage && !isSafeImagePath(coverImage)) errors.push('「coverImage」は /announcements/ で始まるアプリ内の画像(webp・png・jpg・gif・avif)にしてください')
  const coverAlt = str('coverAlt', { required: false, max: LIMITS.coverAlt })
  if (coverImage && !coverAlt) errors.push('「coverImage」を指定するときは「coverAlt」(画像の説明)も指定してください')

  let links = []
  if (meta.links != null) {
    if (!Array.isArray(meta.links)) errors.push('「links」は [{"label": "…", "url": "…"}] の形で指定してください')
    else if (meta.links.length > LIMITS.links) errors.push(`「links」は${LIMITS.links}件までにしてください`)
    else {
      links = meta.links.map((l, i) => {
        const label = typeof l?.label === 'string' ? l.label.trim() : ''
        const url = typeof l?.url === 'string' ? l.url.trim() : ''
        if (!label || [...label].length > LIMITS.linkLabel) errors.push(`「links」の${i + 1}件目の label は1〜${LIMITS.linkLabel}文字にしてください`)
        const kind = classifyLink(url)
        if (!kind || kind === 'anchor') errors.push(`「links」の${i + 1}件目の url は、アプリ内のパス(/…)か https:// のURLにしてください`)
        return { label, url, kind }
      })
    }
  }

  if (errors.length) return { ok: false, value: null, errors }
  return {
    ok: true,
    errors: [],
    value: {
      id,
      title,
      description,
      category,
      status,
      publishedAt: publishedAtRaw,
      publishedTime,
      updatedAt: updatedAtRaw,
      updatedTime,
      coverImage,
      coverAlt,
      links,
    },
  }
}

// 本文中の画像のパス(![説明](パス "キャプション"))を取り出す(ビルド時に、画像が実在するか・安全なパスかを確かめるため)
export function extractBodyImagePaths(body) {
  const out = []
  const re = /!\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g
  let m
  while ((m = re.exec(String(body ?? '')))) out.push(m[1])
  // 参照形式の画像([説明]: パス)
  const ref = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/gm
  while ((m = ref.exec(String(body ?? '')))) if (/\.(?:webp|png|jpe?g|gif|avif|svg)$/i.test(m[1])) out.push(m[1])
  return out
}

// ===== 追記(既存の記事の末尾に、日付ごとに加える文章) =====
// ファイル: src/content/announcements/<記事ID>/addenda/<追記のキー>.md
//   publishedAt: 追記の公開日時(この日時から本文の末尾に表示し、見出しの日付・記事の更新日時・既読の判定に使う)
//   status: published / draft(下書きは本番用のビルドに含めない。公開の手順は scripts/publish-announcement-addendum.mjs)
//   requires: 表示の条件(ビルドの設定)。条件を満たさないビルドでは表示しない(機能の公開・規約の施行の前に「実施しました」と表示しないため)
//     privacy-next … プライバシーポリシーの新版を施行したビルド(VITE_PRIVACY_NEXT=enabled)
//     likes        … いいねを有効にしたビルド(VITE_ANNOUNCEMENT_LIKES=enabled)
export const ADDENDUM_KEY_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/
export const ADDENDUM_REQUIREMENTS = ['privacy-next', 'likes']
const ADDENDUM_KEYS = ['publishedAt', 'status', 'requires']

export function validateAddendumMeta(meta) {
  const errors = []
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return { ok: false, errors: ['メタデータがありません'] }
  for (const k of Object.keys(meta)) if (!ADDENDUM_KEYS.includes(k)) errors.push(`追記のメタデータ「${k}」は使えません(${ADDENDUM_KEYS.join('・')} のみ)`)
  const status = meta.status
  if (!ANNOUNCEMENT_STATUSES.includes(status)) errors.push('追記の「status」は published か draft にしてください')
  const publishedAt = meta.publishedAt ?? null
  const publishedTime = publishedAt == null ? null : parseJstDateTime(publishedAt)
  if (publishedAt != null && (publishedTime == null || !DATE_TIME.test(publishedAt))) errors.push('追記の「publishedAt」は "2026-12-20T10:00:00+09:00" の形(日本時間・時刻付き)で指定してください')
  if (status === 'published' && publishedAt == null) errors.push('公開する追記には「publishedAt」(実際の公開日時)が必要です')
  const requires = meta.requires ?? []
  if (!Array.isArray(requires) || !requires.every((r) => ADDENDUM_REQUIREMENTS.includes(r))) errors.push(`追記の「requires」は ${JSON.stringify(ADDENDUM_REQUIREMENTS)} から選んだ配列にしてください`)
  if (errors.length) return { ok: false, errors }
  return { ok: true, errors, value: { publishedAt, publishedTime, status, requires: [...requires] } }
}
