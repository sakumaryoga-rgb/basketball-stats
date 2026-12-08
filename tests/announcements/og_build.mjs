// お知らせの記事ごとの OGP の確認(本番用のビルドを、vercel.json と同じ順序で配信して確認する。JavaScript は実行しない)
//   実行: node tests/announcements/og_build.mjs
//   配信の順序(Vercel と同じ): 静的ファイル → ディレクトリの index.html → vercel.json の rewrites(/t/* → invite.html、その他 → index.html)
import http from 'node:http'
import { mkdtempSync, readFileSync, existsSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { readImageSize } from '../../vite-plugins/announcements.js'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 400)}`}`)
const ORIGIN = 'https://basketball-stats-mu.vercel.app'
const AID = '2026-12-08-update'

delete process.env.ANNOUNCEMENTS_EXTRA_DIR
const outDir = mkdtempSync(path.join(tmpdir(), 'og-dist-'))
await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'error', build: { outDir, emptyOutDir: true } })

const vercel = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'))
const rewrites = vercel.rewrites.map((r) => [new RegExp(`^${r.source}$`), r.destination])
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost')
  let file = path.join(outDir, decodeURIComponent(u.pathname))
  if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html')
  if (!existsSync(file) || statSync(file).isDirectory()) {
    const hit = rewrites.find(([re]) => re.test(u.pathname))
    file = hit ? path.join(outDir, hit[1]) : null
  }
  if (!file || !existsSync(file)) { res.writeHead(404); return res.end() }
  const type = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg' }[path.extname(file)] ?? 'application/octet-stream'
  res.writeHead(200, { 'content-type': type })
  res.end(readFileSync(file))
})
await new Promise((r) => server.listen(5497, r))
const BASE = 'http://localhost:5497'
// LINE のクローラーと同じく、HTML を取得するだけ(スクリプトは実行しない)
const get = async (p) => {
  const r = await fetch(BASE + p, { headers: { 'user-agent': 'facebookexternalhit/1.1; Line/12.0' } })
  return { status: r.status, type: r.headers.get('content-type'), text: r.headers.get('content-type')?.startsWith('text') ? await r.text() : null, buf: r.headers.get('content-type')?.startsWith('image') ? Buffer.from(await r.arrayBuffer()) : null }
}
const meta = (html, p) => html.match(new RegExp(`<meta (?:property|name)="${p}" content="([^"]*)"`))?.[1]

try {
  for (const suffix of ['', '/', '?utm_source=line']) {
    const a = await get(`/announcements/${AID}${suffix}`)
    const img = meta(a.text, 'og:image')
    check(`記事のURL(${suffix || 'そのまま'}): 記事固有の og:title・og:description・og:url・og:type`, a.status === 200 && meta(a.text, 'og:title') === 'プロ版リリースおよびアプリアップデートのお知らせ' && /^(12月9日0:00|2026年12月9日)のアップデートで/.test(meta(a.text, 'og:description') ?? '') && meta(a.text, 'og:url') === `${ORIGIN}/announcements/${AID}` && meta(a.text, 'og:type') === 'article', { status: a.status, t: meta(a.text, 'og:title') })
    check(`記事のURL(${suffix || 'そのまま'}): og:image は記事のサムネイルの絶対URL(共通の「はじめよう」の画像ではない)`, new RegExp(`^${ORIGIN.replace(/[.]/g, '\\.')}/og/announcements/${AID}-[0-9a-f]{10}\\.jpg$`).test(img ?? '') && !/og-start|og-invite/.test(a.text.match(/og:image" content="[^"]*/)?.[0] ?? '') && meta(a.text, 'twitter:image') === img, img)
  }
  const a = await get(`/announcements/${AID}`)
  const img = meta(a.text, 'og:image')
  const i = await get(new URL(img).pathname)
  const size = i.buf && readImageSize(i.buf)
  const cover = readFileSync(path.join(ROOT, 'public/announcements', AID, 'cover.jpg'))
  check('OGP の画像: 配信される(JPEG・1200×630px)・記事のカバー画像(cover.jpg)と同じ内容', i.status === 200 && i.type === 'image/jpeg' && size?.width === 1200 && size?.height === 630 && i.buf.equals(cover), { status: i.status, size })
  check('OGP の画像: og:image:width/height/type/alt が画像と一致', meta(a.text, 'og:image:width') === '1200' && meta(a.text, 'og:image:height') === '630' && meta(a.text, 'og:image:type') === 'image/jpeg' && !!meta(a.text, 'og:image:alt'))
  check('記事のページ: アプリとして動くよう、同じスクリプトを読み込む', (() => { const scripts = (h) => h.match(/<script[^>]*src="[^"]+"/g)?.join('\n'); const idx = readFileSync(path.join(outDir, 'index.html'), 'utf8'); return !!scripts(idx) && scripts(a.text) === scripts(idx) })())
  check('出力: 記事固有の OGP 画像は og/announcements/ にある(X-Robots-Tag の対象外のパス)', readdirSync(path.join(outDir, 'og/announcements')).some((f) => f.startsWith(`${AID}-`)) && vercel.headers.some((h) => h.source === '/((?!og/).*)' && h.headers.some((x) => x.key === 'X-Robots-Tag')))

  const inv = await get('/t/abcDEF123_-xyz')
  check('チーム招待リンク(/t/<トークン>): 招待用の OGP のまま(記事の OGP の影響なし)', inv.status === 200 && meta(inv.text, 'og:image') === `${ORIGIN}/og/og-invite-v2.jpg` && meta(inv.text, 'og:title') === 'チームに招待されています｜BASKETBALL STATS', meta(inv.text, 'og:image'))
  const invImg = await get('/og/og-invite-v2.jpg')
  check('チーム招待の OGP 画像が配信される', invImg.status === 200 && invImg.type === 'image/jpeg')
  const top = await get('/')
  check('トップ・その他のページ: アプリ共通の OGP のまま', meta(top.text, 'og:image') === `${ORIGIN}/og/og-start-v2.jpg` && meta((await get('/games')).text, 'og:image') === `${ORIGIN}/og/og-start-v2.jpg`)
  const none = await get('/announcements/no-such-article')
  check('存在しない記事のURL: アプリ共通の OGP(SPA の index.html)', none.status === 200 && meta(none.text, 'og:title') === 'BASKETBALL STATS')
  const list = await get('/announcements')
  check('お知らせ一覧: アプリ共通の OGP', meta(list.text, 'og:title') === 'BASKETBALL STATS')
} catch (e) {
  check('テストが最後まで実行できる', false, String(e?.stack ?? e))
} finally {
  server.close()
}
for (const r of results) console.log(r)
const pass = results.filter((r) => r.startsWith('PASS')).length
console.log(`TOTAL: ${pass}/${results.length} PASS`)
process.exit(pass === results.length ? 0 : 1)
