// お知らせの記事(src/content/announcements/*.md)をビルド時に読み込む Vite のプラグイン。
//   - Front Matter を検査し、不正な記事があればビルドを止める(誤った記事を本番に出さないため)
//   - 下書き(status: "draft")は本番用のビルドに含めない(ローカルの開発サーバーでだけ表示する)
//   - 本文中の画像・カバー画像が public/announcements/ に実在するかを確かめ、縦横の大きさを記録する
//     (画像の縦横比を保ったまま、読み込み中に表示がずれないようにするため)
//   - 一覧に必要な情報(タイトル・公開日時など)と本文を分け、本文は記事ごとに別のファイルにする
//     (記事が増えても最初に読み込む量が増えないようにするため)
// 取得元を Supabase などに移すときは、src/lib/announcements.js の取得部分だけを差し替える。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  extractBodyImagePaths,
  isSafeImagePath,
  parseFrontMatter,
  validateAddendumMeta,
  validateAnnouncementMeta,
  ADDENDUM_KEY_PATTERN,
} from '../src/lib/announcementSchema.js'
import { NEXT_PRIVACY_EFFECTIVE_LABEL, NEXT_PRIVACY_PATH, NEXT_PRIVACY_VERSION } from '../src/lib/legalNext.js'

const VIRTUAL_INDEX = 'virtual:announcements'
const VIRTUAL_BODY = 'virtual:announcements/body/'
const RESOLVED_PREFIX = '\0'

// ローカル専用のテスト記事の画像を置く場所(ANNOUNCEMENTS_EXTRA_DIR を指定したときだけ。本番用のビルドでは使わない)
const FIXTURE_URL_PREFIX = '/announcements/_fixtures/'

const MAX_IMAGE_BYTES = 1024 * 1024 // 1枚 1MB を超える画像はビルドを止める
const WARN_IMAGE_BYTES = 400 * 1024 // 400KB を超える画像は警告する
const WARN_IMAGE_PIXELS = 2400 // 長い辺が 2400px を超える画像は警告する(表示幅は最大でも 512px 程度)

// 追記の本文で使える置き換え(プライバシーポリシーの新版の版・URL・施行日は lib/legalNext.js の値を使い、記事に二重に書かない)
export function addendumTokens(privacyNext) {
  return {
    '{{PRIVACY_NEXT_VERSION}}': privacyNext.version,
    '{{PRIVACY_NEXT_PATH}}': privacyNext.path,
    '{{PRIVACY_NEXT_EFFECTIVE}}': privacyNext.effectiveLabel || '(施行日未定)',
  }
}

// 「2026年12月20日」→ その日の 0:00(JST)の時刻。読めなければ null
export function parseJaDateLabel(label) {
  const m = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(String(label ?? ''))
  return m ? Date.parse(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T00:00:00+09:00`) : null
}

export function announcementsPlugin({
  contentDir = 'src/content/announcements',
  publicDir = 'public',
  privacyNext = { version: NEXT_PRIVACY_VERSION, path: NEXT_PRIVACY_PATH, effectiveLabel: NEXT_PRIVACY_EFFECTIVE_LABEL },
} = {}) {
  let root = process.cwd()
  let isServe = false
  let cache = null
  let env = {}
  // ビルドの設定(Vite が読み込んだ .env と VITE_ で始まる環境変数 = アプリの import.meta.env と同じ値)。追記の表示の条件(requires)に使う
  const buildFlag = (name) => env[name] === 'enabled'
  const requirementMet = { 'privacy-next': () => buildFlag('VITE_PRIVACY_NEXT'), likes: () => buildFlag('VITE_ANNOUNCEMENT_LIKES') }

  const extraDir = () => (process.env.ANNOUNCEMENTS_EXTRA_DIR ? path.resolve(process.env.ANNOUNCEMENTS_EXTRA_DIR) : null)
  const includeDrafts = () => isServe || process.env.ANNOUNCEMENTS_INCLUDE_DRAFTS === '1'

  // カバー画像に対応する OGP 用の JPEG(無ければ null)
  function ogSourceFor(coverImage) {
    const rel = ogJpegPathFor(coverImage)
    const abs = path.join(root, publicDir, rel)
    if (!fs.existsSync(abs)) return null
    const buf = fs.readFileSync(abs)
    const size = readImageSize(buf)
    if (!size || buf[0] !== 0xff || buf[1] !== 0xd8) return null
    return { buf, rel, width: size.width, height: size.height }
  }

  function load() {
    if (cache) return cache
    const errors = []
    const warnings = []
    const items = []
    const dirs = [path.resolve(root, contentDir), extraDir()].filter(Boolean)
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue
      for (const name of fs.readdirSync(dir).sort()) {
        if (!name.endsWith('.md') || name.startsWith('_') || /^readme\.md$/i.test(name)) continue
        const file = path.join(dir, name)
        const rel = path.relative(root, file)
        const { meta, body, errors: fmErrors } = parseFrontMatter(fs.readFileSync(file, 'utf8'))
        const { ok, value, errors: metaErrors } = validateAnnouncementMeta(meta)
        const fileErrors = [...fmErrors, ...metaErrors]
        if (ok && name !== `${value.id}.md`) fileErrors.push(`ファイル名は「${value.id}.md」(id と同じ)にしてください`)
        if (ok && !body.trim()) fileErrors.push('本文がありません')

        const images = {}
        const imagePaths = ok ? [...(value.coverImage ? [value.coverImage] : []), ...extractBodyImagePaths(body)] : []
        for (const p of imagePaths) {
          if (!isSafeImagePath(p)) {
            fileErrors.push(`画像「${p}」は使えません(/announcements/ で始まるアプリ内の画像だけを使えます)`)
            continue
          }
          const abs = p.startsWith(FIXTURE_URL_PREFIX)
            ? extraDir() && path.join(extraDir(), 'images', p.slice(FIXTURE_URL_PREFIX.length))
            : path.join(root, publicDir, p)
          if (!abs || !fs.existsSync(abs)) {
            fileErrors.push(`画像「${p}」が見つかりません(${path.join(publicDir, p)} に置いてください)`)
            continue
          }
          const buf = fs.readFileSync(abs)
          if (buf.length > MAX_IMAGE_BYTES) fileErrors.push(`画像「${p}」が大きすぎます(${Math.round(buf.length / 1024)}KB。1MB 以下にしてください)`)
          else if (buf.length > WARN_IMAGE_BYTES) warnings.push(`${rel}: 画像「${p}」は ${Math.round(buf.length / 1024)}KB です。圧縮・縮小を検討してください`)
          const size = readImageSize(buf)
          if (!size) fileErrors.push(`画像「${p}」の形式を読み取れません(webp・png・jpg・gif・avif にしてください)`)
          else {
            if (p === value.coverImage && !p.startsWith(FIXTURE_URL_PREFIX) && value.status !== 'draft') {
              const og = ogSourceFor(p)
              if (!og) warnings.push(`${rel}: カバー画像の JPEG(${path.join(publicDir, ogJpegPathFor(p))}・1200×630px)がありません。共有時のプレビュー(OGP)はアプリ共通の画像になります(作成: node scripts/make-announcement-og.mjs ${value.id})`)
              else if (og.width !== OG_WIDTH || og.height !== OG_HEIGHT) warnings.push(`${rel}: OGP 画像「${og.rel}」は ${og.width}×${og.height}px です。${OG_WIDTH}×${OG_HEIGHT}px にしてください`)
            }
            if (Math.max(size.width, size.height) > WARN_IMAGE_PIXELS) warnings.push(`${rel}: 画像「${p}」は ${size.width}×${size.height}px です。長い辺を ${WARN_IMAGE_PIXELS}px 以下に縮小することを検討してください`)
            images[p] = [size.width, size.height]
          }
        }

        if (fileErrors.length) {
          errors.push(`${rel}\n  - ${fileErrors.join('\n  - ')}`)
          continue
        }
        if (value.status === 'draft' && !includeDrafts()) continue
        const addenda = loadAddenda(dir, value.id, errors, warnings)
        items.push({ ...value, images, body, source: rel, addenda })
      }
    }
    const seen = new Map()
    for (const it of items) {
      if (seen.has(it.id)) errors.push(`記事ID「${it.id}」が重複しています(${seen.get(it.id)} と ${it.source})`)
      seen.set(it.id, it.source)
    }
    cache = { items, errors, warnings }
    return cache
  }

  // 記事の追記(<記事のフォルダ>/<記事ID>/addenda/*.md)。表示する追記だけを公開日時の順に返す
  function loadAddenda(dir, id, errors, warnings) {
    const adir = path.join(dir, id, 'addenda')
    if (!fs.existsSync(adir)) return []
    const out = []
    for (const name of fs.readdirSync(adir).sort()) {
      if (!name.endsWith('.md') || name.startsWith('_') || /^readme\.md$/i.test(name)) continue
      const file = path.join(adir, name)
      const rel = path.relative(root, file)
      const key = name.slice(0, -3)
      const { meta, body, errors: fmErrors } = parseFrontMatter(fs.readFileSync(file, 'utf8'))
      const { ok, value, errors: metaErrors } = validateAddendumMeta(meta)
      const fileErrors = [...fmErrors, ...metaErrors]
      if (!ADDENDUM_KEY_PATTERN.test(key)) fileErrors.push('追記のファイル名は英小文字・数字・ハイフン(32文字まで)+ .md にしてください')
      if (!body.trim()) fileErrors.push('追記の本文がありません')
      if (extractBodyImagePaths(body).length) fileErrors.push('追記には画像を使えません(画像は記事の本文に置いてください)')
      if (/^#{1,2}\s/m.test(body)) fileErrors.push('追記の本文の見出しは「###」から使ってください(「## 追記(日付)」は自動で付けます)')
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/m.test(body)) fileErrors.push('追記の本文に区切り線を書かないでください(区切り線は自動で付けます)')
      const unknownToken = (body.match(/\{\{[A-Z_]+\}\}/g) ?? []).filter((t) => !(t in addendumTokens(privacyNext)))
      if (unknownToken.length) fileErrors.push(`追記の本文の置き換え ${[...new Set(unknownToken)].join('・')} は使えません`)
      if (ok && value.status === 'published' && value.requires.includes('privacy-next')) {
        const effective = parseJaDateLabel(privacyNext.effectiveLabel)
        if (effective == null) fileErrors.push('プライバシーポリシーの新版の施行日(lib/legalNext.js の NEXT_PRIVACY_EFFECTIVE_LABEL)が未定のため、この追記は公開できません')
        else if (value.publishedTime < effective) fileErrors.push(`追記の公開日時が、プライバシーポリシーの新版の施行日(${privacyNext.effectiveLabel})より前です(施行の前に「改定しました」と表示しないため)`)
      }
      if (fileErrors.length) {
        errors.push(`${rel}\n  - ${fileErrors.join('\n  - ')}`)
        continue
      }
      if (value.status === 'draft' && !includeDrafts()) continue
      const unmet = value.requires.filter((r) => !requirementMet[r]())
      if (unmet.length) {
        if (value.status === 'published') warnings.push(`${rel}: このビルドでは表示しません(条件 ${unmet.join('・')} を満たさない)`)
        continue
      }
      let text = body.trim()
      for (const [t, v] of Object.entries(addendumTokens(privacyNext))) text = text.replaceAll(t, v)
      // 下書き(開発サーバー)は公開日時がなくても表示を確かめられるよう、ビルドした時刻を仮の公開日時にする
      const publishedAt = value.publishedAt ?? new Date().toISOString()
      out.push({ key, publishedAt, body: text, source: rel })
    }
    return out.sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt) || (a.key < b.key ? -1 : 1))
  }

  return {
    name: 'basketball-stats-announcements',
    configResolved(config) {
      root = config.root
      isServe = config.command === 'serve'
      env = config.env ?? {}
    },
    buildStart() {
      cache = null
      const { errors, warnings } = load()
      for (const w of warnings) this.warn(w)
      if (errors.length) this.error(`お知らせの記事に誤りがあります。\n${errors.join('\n')}`)
      for (const it of load().items) {
        this.addWatchFile(path.resolve(root, it.source))
        for (const ad of it.addenda) this.addWatchFile(path.resolve(root, ad.source))
      }
    },
    resolveId(id) {
      if (id === VIRTUAL_INDEX || id.startsWith(VIRTUAL_BODY)) return RESOLVED_PREFIX + id
      return null
    },
    load(id) {
      if (!id.startsWith(RESOLVED_PREFIX)) return null
      const vid = id.slice(RESOLVED_PREFIX.length)
      const { items, errors } = load()
      if (errors.length) throw new Error(`お知らせの記事に誤りがあります。\n${errors.join('\n')}`)
      if (vid === VIRTUAL_INDEX) {
        const list = items.map(({ body: _body, source: _source, publishedTime: _p, updatedTime: _u, addenda, ...meta }) => ({ ...meta, addenda: addenda.map(({ key, publishedAt }) => ({ key, publishedAt })) }))
        const loaders = items.map((it) => `  ${JSON.stringify(it.id)}: () => import(${JSON.stringify(VIRTUAL_BODY + it.id)}),`).join('\n')
        return `export const announcements = ${JSON.stringify(list)};\nexport const bodyLoaders = {\n${loaders}\n};\n`
      }
      if (vid.startsWith(VIRTUAL_BODY)) {
        const it = items.find((x) => x.id === vid.slice(VIRTUAL_BODY.length))
        if (!it) return 'export default null;\nexport const addenda = {};\n'
        return `export default ${JSON.stringify(it.body)};\nexport const addenda = ${JSON.stringify(Object.fromEntries(it.addenda.map((a) => [a.key, a.body])))};\n`
      }
      return null
    },
    // ローカル専用のテスト記事の画像を出力に含める(ANNOUNCEMENTS_EXTRA_DIR を指定したときだけ)
    generateBundle() {
      const dir = extraDir()
      if (!dir || !fs.existsSync(path.join(dir, 'images'))) return
      for (const name of fs.readdirSync(path.join(dir, 'images'))) {
        this.emitFile({ type: 'asset', fileName: `announcements/_fixtures/${name}`, source: fs.readFileSync(path.join(dir, 'images', name)) })
      }
    },
    // 記事ごとの OGP(共有されたURLのリンクプレビュー用)。ビルドした index.html の title・description・OGP・Twitter カードを記事の内容に
    // 置き換えたコピーを announcements/<id>/index.html に出力する。Vercel は静的ファイルを書き換え(SPA の index.html)より先に返すため、
    // JavaScript を実行しないクローラーにも記事のタイトル・概要・画像が届く。アプリとしての動作は index.html と同じ(同じスクリプトを読み込む)。
    // 対象: 本番用の記事のうち、ビルドの時点で公開日時を過ぎたもの(公開前の記事のタイトルを先に出さない。下書き・テスト記事は対象外)
    // OGP 画像: 記事のカバー画像(coverImage)と同じ場所・同じ名前の JPEG(cover.webp → cover.jpg。1200×630px)を、
    //   og/announcements/<id>-<内容のハッシュ>.jpg として出力する(記事ごとの設定は不要。画像を差し替えるとURLが変わり、外部サービスのキャッシュも更新される)。
    //   JPEG が無い記事は、サイト共通の画像のまま(ビルド時に警告)
    writeBundle(options) {
      const outDir = options.dir
      const indexFile = outDir && path.join(outDir, 'index.html')
      if (!indexFile || !fs.existsSync(indexFile)) return
      const html = fs.readFileSync(indexFile, 'utf8')
      const contentRoot = path.resolve(root, contentDir)
      const now = Date.now()
      for (const it of load().items) {
        if (it.status === 'draft' || !path.resolve(root, it.source).startsWith(contentRoot) || !(it.publishedTime <= now)) continue
        const dir = path.join(outDir, 'announcements', it.id)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'index.html'), articleHtml(html, it, ogImageFor(it)))
      }

      function ogImageFor(it) {
        const og = it.coverImage && ogSourceFor(it.coverImage)
        if (!og) return null
        const file = `${it.id}-${createHash('sha256').update(og.buf).digest('hex').slice(0, 10)}.jpg`
        fs.mkdirSync(path.join(outDir, 'og', 'announcements'), { recursive: true })
        fs.writeFileSync(path.join(outDir, 'og', 'announcements', file), og.buf)
        return { url: `${OG_ORIGIN}/og/announcements/${file}`, width: og.width, height: og.height }
      }
    },
    configureServer(server) {
      const dirs = [path.resolve(root, contentDir), extraDir()].filter(Boolean)
      for (const d of dirs) server.watcher.add(d)
      const reload = (file) => {
        if (!dirs.some((d) => file.startsWith(d))) return
        cache = null
        for (const id of [...server.moduleGraph.idToModuleMap.keys()]) {
          if (id.startsWith(RESOLVED_PREFIX + 'virtual:announcements')) server.moduleGraph.invalidateModule(server.moduleGraph.getModuleById(id))
        }
        server.ws.send({ type: 'full-reload' })
      }
      server.watcher.on('add', reload)
      server.watcher.on('change', reload)
      server.watcher.on('unlink', reload)
      // テスト記事の画像(開発サーバーのとき)
      server.middlewares.use((req, res, next) => {
        const dir = extraDir()
        if (!dir || !req.url?.startsWith(FIXTURE_URL_PREFIX)) return next()
        const name = decodeURIComponent(req.url.slice(FIXTURE_URL_PREFIX.length).split('?')[0])
        if (!/^[A-Za-z0-9._-]+$/.test(name) || name.includes('..')) return next()
        const file = path.join(dir, 'images', name)
        if (!fs.existsSync(file)) return next()
        res.setHeader('Content-Type', { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.avif': 'image/avif' }[path.extname(name)] ?? 'application/octet-stream')
        res.end(fs.readFileSync(file))
      })
    },
  }
}

// OGP 画像の大きさ(LINE・X などの横長のカードの推奨値)
const OG_WIDTH = 1200
const OG_HEIGHT = 630
// カバー画像(/announcements/<id>/cover.webp など)に対応する OGP 用の JPEG のパス(同じ場所・同じ名前で拡張子が .jpg)
export const ogJpegPathFor = (coverImage) => coverImage.replace(/\.[A-Za-z0-9]+$/, '') + '.jpg'

// 共有・OGP に使う本番の正規のURL(src/lib/announcementShare.js の CANONICAL_ORIGIN と同じ)
const OG_ORIGIN = 'https://basketball-stats-mu.vercel.app'

const escapeAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// index.html の meta を記事の内容に置き換える(該当の meta が無ければ何もしない。画像が無い記事はサイト共通の画像のまま)
export function articleHtml(html, item, ogImage) {
  const title = `${item.title} | BASKETBALL STATS`
  const description = item.description || item.title
  const url = `${OG_ORIGIN}/announcements/${item.id}`
  const setMeta = (src, attr, key, value) =>
    src.replace(new RegExp(`(<meta\\s+${attr}="${key.replace(/[.:]/g, '\\$&')}"\\s+content=")[^"]*(")`), `$1${escapeAttr(value)}$2`)
  let out = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeAttr(title)}</title>`)
  out = setMeta(out, 'name', 'description', description)
  out = setMeta(out, 'property', 'og:type', 'article')
  out = setMeta(out, 'property', 'og:title', item.title)
  out = setMeta(out, 'property', 'og:description', description)
  out = setMeta(out, 'property', 'og:url', url)
  out = setMeta(out, 'name', 'twitter:title', item.title)
  out = setMeta(out, 'name', 'twitter:description', description)
  if (ogImage) {
    out = setMeta(out, 'property', 'og:image', ogImage.url)
    out = setMeta(out, 'property', 'og:image:type', 'image/jpeg')
    if (ogImage.width) out = setMeta(out, 'property', 'og:image:width', String(ogImage.width))
    if (ogImage.height) out = setMeta(out, 'property', 'og:image:height', String(ogImage.height))
    out = setMeta(out, 'property', 'og:image:alt', item.coverAlt || item.title)
    out = setMeta(out, 'name', 'twitter:image', ogImage.url)
  }
  return out
}

// 画像の縦横の大きさ(PNG・JPEG・WebP・GIF・AVIF のヘッダーだけを読む。外部のライブラリは使わない)
export function readImageSize(buf) {
  if (buf.length < 24) return null
  // PNG
  if (buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  // GIF
  if (buf.toString('ascii', 0, 3) === 'GIF') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buf.toString('ascii', 12, 16)
    if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    if (kind === 'VP8L') {
      const b = buf.readUInt32LE(21)
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }
    }
    if (kind === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 }
    return null
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null
      const marker = buf[i + 1]
      const len = buf.readUInt16BE(i + 2)
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) }
      }
      i += 2 + len
    }
    return null
  }
  // AVIF(ISO BMFF の ispe ボックス)
  if (buf.toString('ascii', 4, 8) === 'ftyp' && /avi[fs]/.test(buf.toString('ascii', 8, 32))) {
    const at = buf.indexOf('ispe')
    if (at > 0 && at + 16 <= buf.length) return { width: buf.readUInt32BE(at + 8), height: buf.readUInt32BE(at + 12) }
  }
  return null
}
