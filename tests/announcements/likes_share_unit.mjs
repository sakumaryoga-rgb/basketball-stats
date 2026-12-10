// お知らせのいいね・共有の単体テスト(正規のURL・共有の分岐・再同意の除外・記事ごとの OGP・いいねの取得の分岐)
//   実行: node tests/announcements/likes_share_unit.mjs
import path from 'node:path'
import { createServer } from 'vite'
// いいねは既定で無効(src/lib/featureFlags.js)。いいねの処理の確認のため、有効にして読み込む
process.env.VITE_ANNOUNCEMENT_LIKES = 'enabled'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 300)}`}`)
const server = await createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom' })
const load = (p) => server.ssrLoadModule(p)

try {
  const S = await load('/src/lib/announcementShare.js')
  check('正規のURL: 本番のドメイン + /announcements/<記事ID>', S.canonicalAnnouncementUrl('2026-12-08-update') === 'https://basketball-stats-mu.vercel.app/announcements/2026-12-08-update')
  check('正規のURL: 記事ID以外(クエリ・#・記号)を含めない', S.canonicalAnnouncementUrl('a?t=x#y') === 'https://basketball-stats-mu.vercel.app/announcements/a%3Ft%3Dx%23y')

  // navigator・クリップボードを差し替えて、共有の分岐を確かめる
  const realNavigator = globalThis.navigator
  const nav = {}
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true })
  const item = { id: '2026-12-08-update', title: 'タイトル', description: '概要' }
  let sharedData = null
  nav.share = async (d) => { sharedData = d }
  check('Web Share API 対応: 共有メニューに渡して shared', (await S.shareAnnouncement(item)) === 'shared' && sharedData.url.endsWith('/announcements/2026-12-08-update') && sharedData.title === 'タイトル' && sharedData.text === '概要')
  nav.share = async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }) }
  let copied = null
  nav.clipboard = { writeText: async (t) => { copied = t } }
  check('共有のキャンセル(AbortError): cancelled(コピーしない・エラーにしない)', (await S.shareAnnouncement(item)) === 'cancelled' && copied === null)
  nav.share = async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }) }
  check('共有メニューを開けない(NotAllowedError): URLのコピーへ進む', (await S.shareAnnouncement(item)) === 'copied' && copied === 'https://basketball-stats-mu.vercel.app/announcements/2026-12-08-update')
  delete nav.share
  copied = null
  check('Web Share API 非対応: URLをコピーして copied', (await S.shareAnnouncement(item)) === 'copied' && copied?.startsWith('https://basketball-stats-mu.vercel.app/'))
  nav.canShare = () => false
  nav.share = async () => { throw new Error('呼ばれないこと') }
  check('canShare が false: 共有メニューを使わずコピー', (await S.shareAnnouncement(item)) === 'copied')
  delete nav.canShare
  delete nav.share
  nav.clipboard = { writeText: async () => { throw new Error('denied') } }
  check('コピーもできない環境: failed(画面はURLを表示する)', (await S.shareAnnouncement(item)) === 'failed')

  Object.defineProperty(globalThis, 'navigator', { value: realNavigator, configurable: true, writable: true })
  const G = await load('/src/lib/reconsentExempt.js')
  const ex = (p) => G.isReconsentExempt(p)
  check('再同意の除外: お知らせの一覧・記事', ex('/announcements') && ex('/announcements/2026-12-08-update'))
  check('再同意の除外: 版ごとの規約・現行の規約・招待URL・オンボーディング', ex('/terms/2026-12-07') && ex('/privacy-policy/2026-12-07-2') && ex('/privacy-policy/2026-12-07-3') && ex('/terms') && ex('/privacy-policy') && ex('/t/abc') && ex('/onboarding') && ex('/contact') && ex('/operator'))
  check('再同意の除外にしない: 通常の画面・似た名前のパス', !ex('/games') && !ex('/team') && !ex('/announcementsX') && !ex('/terms-x') && !ex('/schedule') && !ex('/'))

  const P = await import(path.join(ROOT, 'vite-plugins/announcements.js'))
  const base = '<title>BASKETBALL STATS</title><meta name="description" content="site" /><meta property="og:type" content="website" /><meta property="og:title" content="BASKETBALL STATS" /><meta property="og:description" content="site" /><meta property="og:url" content="https://basketball-stats-mu.vercel.app/" /><meta property="og:image" content="https://x/og.jpg" /><meta property="og:image:type" content="image/jpeg" /><meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" /><meta property="og:image:alt" content="alt" /><meta name="twitter:title" content="BASKETBALL STATS" /><meta name="twitter:description" content="site" /><meta name="twitter:image" content="https://x/og.jpg" />'
  const out = P.articleHtml(base, { id: 'abc-def', title: '"><script>alert(1)</script>', description: 'A & B <b>', coverAlt: 'カバー' }, { url: 'https://basketball-stats-mu.vercel.app/og/announcements/abc-def-v1.jpg', width: 1200, height: 628 })
  check('記事ごとの OGP: タイトル・概要の記号をエスケープする(HTML を壊さない・スクリプトを入れない)', !out.includes('<script>') && out.includes('&quot;&gt;&lt;script&gt;') && out.includes('A &amp; B &lt;b&gt;'), out.slice(0, 300))
  check('記事ごとの OGP: URL・種類・画像・大きさを置き換える', out.includes('content="https://basketball-stats-mu.vercel.app/announcements/abc-def"') && out.includes('og:type" content="article"') && out.includes('abc-def-v1.jpg') && out.includes('og:image:height" content="628"') && out.includes('og:image:alt" content="カバー"'))
  const noImg = P.articleHtml(base, { id: 'x-y-z', title: 'T', description: '' }, null)
  check('記事ごとの OGP: 画像がない記事はサイト共通の画像のまま・概要がなければタイトル', noImg.includes('content="https://x/og.jpg"') && noImg.includes('og:description" content="T"'))

  // 記事の本文: 特定の外部サービス名を出さない(法的に必要な第三者サービス名を記載する比較表の行は除く)
  const { readFileSync } = await import('node:fs')
  const md = readFileSync(path.join(ROOT, 'src/content/announcements/2026-12-08-update.md'), 'utf8')
  const prose = md.split('\n').filter((l) => !l.startsWith('|')).join('\n')
  const names = prose.match(/LINE|Instagram|Facebook|Slack|Discord|Twitter|WhatsApp|Messenger|Gmail|Googleカレンダー|Stripe|Supabase|Vercel/g)
  check('記事の本文に特定の外部サービス名(LINE など)を含まない(比較表の法的な記載を除く)', !names, names)
  check('共有リンクの説明は一般的な表現', prose.includes('普段お使いのメッセージアプリなどを通じてチームメンバーに共有できます') && prose.includes('メッセージでのやり取りや集計にかかっていた手間'))

  // いいねの取得の分岐(Supabase のクライアントを差し替える)
  const sb = await load('/src/supabaseClient.js')
  const L = await load('/src/lib/announcementLikes.js')
  const orig = sb.supabase.rpc.bind(sb.supabase)
  const stub = (res) => { sb.supabase.rpc = async () => res }
  stub({ data: [{ like_count: '3', liked: true }], error: null })
  let r = await L.fetchAnnouncementLike('a-b-c')
  check('いいねの取得: 件数(数値)と自分の状態', r.status === 'ok' && r.count === 3 && r.liked === true, r)
  stub({ data: [], error: null })
  check('いいねの取得: 登録されていない記事は unavailable(表示しない)', (await L.fetchAnnouncementLike('a-b-c')).status === 'unavailable')
  stub({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
  check('いいねの取得: 046 未適用(関数なし)は unavailable', (await L.fetchAnnouncementLike('a-b-c')).status === 'unavailable')
  stub({ data: null, error: { code: '', message: 'Failed to fetch' } })
  check('いいねの取得: 通信エラーは error', (await L.fetchAnnouncementLike('a-b-c')).status === 'error')
  stub({ data: [{ like_count: 0, liked: false, status: 'ok' }], error: null })
  r = await L.setAnnouncementLike('a-b-c', false)
  check('いいねの保存: サーバーの返した件数と状態を使う', r.status === 'ok' && r.count === 0 && r.liked === false, r)
  stub({ data: null, error: { code: '42501', message: 'permission denied' } })
  const origErr = console.error; console.error = () => {}
  check('いいねの保存: 拒否されたら error', (await L.setAnnouncementLike('a-b-c', true)).status === 'error')
  console.error = origErr
  sb.supabase.rpc = orig
} catch (e) {
  check('テストが最後まで実行できる', false, String(e?.stack ?? e).slice(0, 500))
} finally {
  await server.close()
}
for (const r of results) console.log(r)
const pass = results.filter((r) => r.startsWith('PASS')).length
console.log(`TOTAL: ${pass}/${results.length} PASS`)
process.exit(pass === results.length ? 0 : 1)
