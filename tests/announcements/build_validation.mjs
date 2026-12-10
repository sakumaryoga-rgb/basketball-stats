// お知らせの記事のビルド時の検査(vite-plugins/announcements.js)のテスト
//   実行: node tests/announcements/build_validation.mjs
//   内容: 不正な記事・画像があるとビルドを止めること、下書きを本番用のビルドに含めないこと、
//         実際の vite build で下書き・テスト記事が出力に含まれないこと
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { announcementsPlugin, readImageSize } from '../../vite-plugins/announcements.js'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 300)}`}`)
const PNG = fs.readFileSync(path.join(ROOT, 'tests/announcements/fixtures/images/test-portrait.png'))

const article = (id, meta = {}, body = '本文です。') => {
  const m = { id, title: 'タイトル', description: '概要', category: 'NEWS', publishedAt: '2026-12-01', updatedAt: null, coverImage: null, coverAlt: null, status: 'published', ...meta }
  return `---\n${Object.entries(m).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n\n${body}\n`
}

// 一時的なフォルダに記事・画像を置いて、プラグインの処理(buildStart・load)を実行する
function run(files, { command = 'build', images = {}, env = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-'))
  fs.mkdirSync(path.join(root, 'src/content/announcements'), { recursive: true })
  fs.mkdirSync(path.join(root, 'public/announcements'), { recursive: true })
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, 'src/content/announcements', name), text)
  for (const [name, buf] of Object.entries(images)) fs.writeFileSync(path.join(root, 'public/announcements', name), buf)
  const saved = { ...process.env }
  Object.assign(process.env, env)
  try {
    const plugin = announcementsPlugin()
    plugin.configResolved({ root, command })
    const warnings = []
    const ctx = { warn: (w) => warnings.push(w), error: (e) => { throw new Error(e) }, addWatchFile() {} }
    try {
      plugin.buildStart.call(ctx)
    } catch (e) {
      return { error: e.message, warnings }
    }
    const index = plugin.load('\0virtual:announcements')
    return { error: null, warnings, index, plugin }
  } finally {
    for (const k of Object.keys(env)) if (saved[k] === undefined) delete process.env[k]
    Object.assign(process.env, saved)
  }
}

const ok = run({ 'a-valid-article.md': article('a-valid-article', { coverImage: '/announcements/p.png', coverAlt: '説明' }, '![図](/announcements/p.png "キャプション")') }, { images: { 'p.png': PNG } })
check('正しい記事はビルドできる', ok.error === null && ok.index.includes('"a-valid-article"'), ok.error)
check('画像の縦横の大きさを記録する', ok.index?.includes('"/announcements/p.png":[800,1000]'), ok.index)
check('一覧のモジュールに本文を含めない(本文は記事ごとに分ける)', ok.index && !ok.index.includes('本文です') && ok.index.includes('import("virtual:announcements/body/a-valid-article")'))

const errorCases = [
  ['ファイル名と id が違う', { 'other-name.md': article('a-valid-article') }, 'ファイル名'],
  ['category が未定義', { 'bad-category.md': article('bad-category', { category: 'INFO' }) }, 'category'],
  ['タイトルがない', { 'no-title.md': article('no-title', { title: '' }) }, 'title'],
  ['Front Matter がない', { 'no-front.md': '# 本文だけ' }, 'Front Matter'],
  ['本文がない', { 'no-body.md': article('no-body', {}, '') }, '本文がありません'],
  ['未対応の項目', { 'typo-key.md': article('typo-key', { publishAt: '2026-12-01' }) }, 'publishAt'],
  ['タイムゾーンのない日時', { 'no-tz.md': article('no-tz', { publishedAt: '2026-12-01T10:00' }) }, 'publishedAt'],
  ['本文に外部の画像', { 'ext-image.md': article('ext-image', {}, '![x](https://evil.example.com/a.png)') }, '使えません'],
  ['本文に data: の画像', { 'data-image.md': article('data-image', {}, '![x](data:image/png;base64,AAAA)') }, '使えません'],
  ['存在しない画像', { 'missing-image.md': article('missing-image', {}, '![x](/announcements/nothing.png)') }, '見つかりません'],
  ['カバー画像が存在しない', { 'missing-cover.md': article('missing-cover', { coverImage: '/announcements/none.webp', coverAlt: 'x' }) }, '見つかりません'],
  ['画像の形式を読めない', { 'broken-image.md': article('broken-image', {}, '![x](/announcements/broken.png)') }, '形式'],
]
for (const [label, files, expect] of errorCases) {
  const r = run(files, { images: { 'broken.png': Buffer.from('not an image at all, just text....') } })
  check(`ビルドを止める: ${label}`, r.error?.includes(expect), r.error)
}
const big = run({ 'big-image.md': article('big-image', {}, '![x](/announcements/big.png)') }, { images: { 'big.png': Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]) } })
check('ビルドを止める: 1MB を超える画像', big.error?.includes('大きすぎます'), big.error)
const mid = run({ 'mid-image.md': article('mid-image', {}, '![x](/announcements/mid.png)') }, { images: { 'mid.png': Buffer.concat([PNG, Buffer.alloc(500 * 1024)]) } })
check('警告する: 400KB を超える画像(ビルドは続ける)', mid.error === null && mid.warnings.some((w) => w.includes('圧縮')), mid)
check('README.md・「_」で始まるファイルは記事として読まない', run({ 'README.md': '# 説明', '_template.md': '---\n---\n' }).error === null)

// 下書き
const files = { 'draft-article.md': article('draft-article', { status: 'draft' }, 'DRAFT_BODY_MARKER') }
const prod = run(files, { command: 'build' })
check('下書き: 本番用のビルドには含めない', prod.error === null && !prod.index.includes('draft-article'), prod)
const dev = run(files, { command: 'serve' })
check('下書き: 開発サーバー(ローカル)では含める', dev.error === null && dev.index.includes('draft-article'))
const forced = run(files, { command: 'build', env: { ANNOUNCEMENTS_INCLUDE_DRAFTS: '1' } })
check('下書き: ANNOUNCEMENTS_INCLUDE_DRAFTS=1 のときだけビルドに含める', forced.index?.includes('draft-article'))
const draftBody = prod.plugin.load('\0virtual:announcements/body/draft-article')
check('下書き: 本番用のビルドでは本文のモジュールも空(追記も空)', draftBody === 'export default null;\nexport const addenda = {};\n')
check('下書きでも形式の誤りはビルドを止める', run({ 'bad-draft.md': article('bad-draft', { status: 'draft', category: 'X' }) }).error?.includes('category'))

// 重複(通常の記事とテスト記事のフォルダで同じ ID)
{
  const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-extra-'))
  fs.writeFileSync(path.join(extra, 'same-id.md'), article('same-id'))
  const r = run({ 'same-id.md': article('same-id') }, { env: { ANNOUNCEMENTS_EXTRA_DIR: extra } })
  check('記事IDの重複はビルドを止める', r.error?.includes('重複'), r.error)
}

// 画像の大きさの読み取り
check('画像の大きさ: PNG', JSON.stringify(readImageSize(PNG)) === '{"width":800,"height":1000}')
check('画像の大きさ: WebP', JSON.stringify(readImageSize(fs.readFileSync(path.join(ROOT, 'tests/announcements/fixtures/images/test-cover.webp')))) === '{"width":1200,"height":675}')
check('画像の大きさ: JPEG', JSON.stringify(readImageSize(fs.readFileSync(path.join(ROOT, 'tests/announcements/fixtures/images/test-wide.jpg')))) === '{"width":1000,"height":500}')

// 実際のビルド(本番と同じ設定。テスト記事のフォルダを指定しない)
{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-dist-'))
  delete process.env.ANNOUNCEMENTS_EXTRA_DIR
  await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'error', build: { outDir, emptyOutDir: true } })
  const all = fs.readdirSync(path.join(outDir, 'assets')).map((f) => fs.readFileSync(path.join(outDir, 'assets', f), 'utf8')).join('\n')
  check('本番用のビルド: 記事(2026-12-08-update)を含む', all.includes('2026-12-08-update') && all.includes('プロ版リリースおよびアプリアップデートのお知らせ') && all.includes('## アップデート実施日時'))
  const imgs = ['cover', 'pro-schedule-calendar', 'pro-schedule-list', 'pro-attendance', 'pro-team-availability'].map((n) => `announcements/2026-12-08-update/${n}.webp`)
  check('本番用のビルド: 記事の画像(WebP)を出力する', imgs.every((f) => fs.existsSync(path.join(outDir, f))), imgs.filter((f) => !fs.existsSync(path.join(outDir, f))))
  check('本番用のビルド: 旧URL(/terms/upcoming)・「予告版」を含まない', !all.includes('/terms/upcoming') && !all.includes('/privacy-policy/upcoming') && !all.includes('予告版'))
  check('本番用のビルド: テスト記事(【テスト記事】・test-*)を含まない', !all.includes('テスト記事') && !all.includes('test-markdown-showcase') && !all.includes('DRAFT_SECRET_MARKER') && !all.includes('SCHEDULED_MARKER'))
  check('本番用のビルド: テスト用の画像を含まない', !fs.existsSync(path.join(outDir, 'announcements/_fixtures')))
  const sw = fs.readFileSync(path.join(outDir, 'sw.js'), 'utf8')
  check('PWA: お知らせの画面・記事の本文のファイルは precache に含まれる(更新は従来どおり「更新する」で反映)', /AnnouncementDetail-[^"]+\.js/.test(sw) && /2026-12-08-update-[^"]+\.js/.test(sw))
  check('PWA: 生成された Service Worker は自動で skipWaiting しない(registerType: prompt のまま。SKIP_WAITING のメッセージを受けたときだけ)', !/clientsClaim\(\);?\s*self\.skipWaiting\(\)/.test(sw) && /SKIP_WAITING/.test(sw))
}

for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL: ${results.length - fail}/${results.length} PASS`)
process.exit(fail ? 1 : 0)
