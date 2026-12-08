// お知らせ機能の単体テスト(DB・ネットワークを使わない)
//   実行: node tests/announcements/unit.mjs
//   内容: Front Matter の読み取り・メタデータの検査・JST の日時・リンク/画像の安全性の判定・公開の判定と並び順・
//         既読状態の保存(再起動後・チーム切り替え後も維持)・Markdown の表示(各種表現と、HTML・危険なURLの無害化)
import path from 'node:path'
import { createServer } from 'vite'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, Number(process.env.DETAIL_LEN ?? 400))}`}`)

// ブラウザの localStorage・window の代わり(既読状態のテスト用)
class MemoryStorage {
  constructor() { this.m = new Map() }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null }
  setItem(k, v) { this.m.set(k, String(v)) }
  removeItem(k) { this.m.delete(k) }
}
const storage = new MemoryStorage()
globalThis.window = { localStorage: storage, addEventListener() {}, removeEventListener() {}, history: { length: 1 } }
globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' }

process.env.ANNOUNCEMENTS_EXTRA_DIR = path.join(ROOT, 'tests/announcements/fixtures')
const server = await createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom' })
const load = (p) => server.ssrLoadModule(p)

try {
  const S = await load('/src/lib/announcementSchema.js')

  // ===== Front Matter =====
  {
    const ok = S.parseFrontMatter('---\nid: "a-b-c"\ntitle: \'It\'\'s\'\nn: 12\nnone: null\nlinks: [{"label":"x","url":"/terms"}]\n# コメント\n---\n本文')
    check('Front Matter: 文字列(ダブル・シングル)・数値・null・JSON 形式の配列を読める', ok.errors.length === 0 && ok.meta.id === 'a-b-c' && ok.meta.title === "It's" && ok.meta.n === 12 && ok.meta.none === null && ok.meta.links[0].url === '/terms' && ok.body === '本文', ok)
    check('Front Matter: 先頭の BOM・CRLF の改行に対応する', S.parseFrontMatter('﻿---\r\nid: "x"\r\n---\r\nbody').meta?.id === 'x')
    check('Front Matter: 「---」がない記事はエラー', S.parseFrontMatter('# タイトル\n本文').errors.length === 1)
    check('Front Matter: 読めない行(インデントの入れ子など)はエラー', S.parseFrontMatter('---\nid: "x"\n  - nested\n---\n').errors.length === 1)
    check('Front Matter: 同じ項目の重複はエラー', S.parseFrontMatter('---\nid: "x"\nid: "y"\n---\n').errors.some((e) => e.includes('重複')))
    check('Front Matter: 壊れた JSON・閉じていない引用符はエラー', S.parseFrontMatter('---\nlinks: [{"label": }]\ntitle: "abc\n---\n').errors.length === 2)
  }

  // ===== メタデータの検査 =====
  const base = { id: '2026-12-08-update', title: 'タイトル', description: '概要', category: 'UPDATE', publishedAt: '2026-12-08T20:00:00+09:00', updatedAt: null, coverImage: null, coverAlt: null, status: 'published' }
  const v = (patch) => S.validateAnnouncementMeta({ ...base, ...patch })
  check('メタデータ: 正しい記事は受け入れる', v({}).ok, v({}).errors)
  const bad = [
    ['id が英大文字・記号を含む', { id: 'Update_1' }],
    ['id に「.」を含む', { id: 'a.b.c' }],
    ['id が短すぎる', { id: 'ab' }],
    ['title がない', { title: '' }],
    ['title が長すぎる(81文字)', { title: 'あ'.repeat(81) }],
    ['title が文字列でない', { title: 123 }],
    ['description がない', { description: null }],
    ['category が未定義', { category: 'NOTICE' }],
    ['category が小文字', { category: 'update' }],
    ['status が未定義', { status: 'public' }],
    ['publishedAt がない', { publishedAt: null }],
    ['publishedAt にタイムゾーンがない', { publishedAt: '2026-12-08T20:00:00' }],
    ['publishedAt が存在しない日付', { publishedAt: '2026-02-30' }],
    ['publishedAt が日付の形でない', { publishedAt: '12/8/2026' }],
    ['updatedAt が publishedAt より前', { updatedAt: '2026-12-01' }],
    ['coverImage が外部のURL', { coverImage: 'https://evil.example.com/a.png', coverAlt: 'x' }],
    ['coverImage が data:', { coverImage: 'data:image/png;base64,AAAA', coverAlt: 'x' }],
    ['coverImage が SVG(スクリプトを含みうる)', { coverImage: '/announcements/a.svg', coverAlt: 'x' }],
    ['coverImage に「..」を含む', { coverImage: '/announcements/../index.png', coverAlt: 'x' }],
    ['coverImage があるのに coverAlt がない', { coverImage: '/announcements/a.webp' }],
    ['未対応の項目(書き間違い)', { publishAt: '2026-12-08' }],
    ['links が配列でない', { links: { label: 'x', url: '/a' } }],
    ['links の url が javascript:', { links: [{ label: 'x', url: 'javascript:alert(1)' }] }],
    ['links の label がない', { links: [{ label: '', url: '/terms' }] }],
    ['title に制御文字を含む', { title: 'a\u0007b' }],
  ]
  for (const [label, patch] of bad) check(`メタデータ: ${label} は拒否する`, !v(patch).ok, v(patch))
  check('メタデータ: 日付だけの publishedAt は JST の 0時', v({ publishedAt: '2026-12-08' }).value.publishedTime === Date.parse('2026-12-07T15:00:00Z'))
  check('メタデータ: +09:00 の publishedAt を正しく解釈する', v({}).value.publishedTime === Date.parse('2026-12-08T11:00:00Z'))
  check('メタデータ: Z(UTC)指定の publishedAt も受け入れる', v({ publishedAt: '2026-12-08T11:00:00Z' }).value.publishedTime === Date.parse('2026-12-08T11:00:00Z'))
  check('メタデータ: links(アプリ内・https)を受け入れる', v({ links: [{ label: '規約', url: '/terms' }, { label: '外部', url: 'https://example.com/' }] }).ok)

  // ===== リンク・画像の判定 =====
  const linkCases = [
    ['/terms', 'internal'], ['/terms/2026-12-07?x=1#a', 'internal'], ['https://example.com/a?b=1', 'external'], ['http://example.com/', 'external'],
    ['mailto:a@example.com', 'mailto'], ['#section-1', 'anchor'],
    ['javascript:alert(1)', null], ['JaVaScRiPt:alert(1)', null], [' javascript:alert(1)', null], ['java\tscript:alert(1)', null], ['java\nscript:alert(1)', null],
    ['vbscript:msgbox', null], ['data:text/html,<script>', null], ['//evil.example.com', null], ['/\\evil.example.com', null], ['/%5Cevil.example.com', null], ['/%5cevil', null], ['\\\\evil', null],
    ['https://user:pass@example.com/', null], ['ftp://example.com/', null], ['relative/path', null], ['', null], [null, null], ['#<script>', null],
  ]
  for (const [url, want] of linkCases) check(`リンクの判定: ${JSON.stringify(url)} → ${want}`, S.classifyLink(url) === want, S.classifyLink(url))
  const imgCases = [
    ['/announcements/a.webp', true], ['/announcements/2026/12/cover-1.png', true], ['/announcements/a.JPG', false], ['/announcements/a.jpeg', true],
    ['https://example.com/a.png', false], ['//example.com/a.png', false], ['/announcements/../a.png', false], ['/announcements//a.png', false],
    ['/assets/a.png', false], ['/announcements/a.svg', false], ['/announcements/a.png?x=1', false], ['data:image/png;base64,AAA', false], ['/announcements/.hidden.png', false],
  ]
  for (const [p, want] of imgCases) check(`画像の判定: ${p} → ${want}`, S.isSafeImagePath(p) === want)
  check('urlTransform: 危険なリンク・外部画像は空にする', S.safeUrlTransform('javascript:x', 'href') === '' && S.safeUrlTransform('https://e.com/a.png', 'src') === '' && S.safeUrlTransform('/announcements/a.png', 'src') === '/announcements/a.png' && S.safeUrlTransform('/terms', 'href') === '/terms' && S.safeUrlTransform('/x', 'cite') === '')
  check('本文の画像パスの抽出(インライン・タイトル付き・参照形式)', JSON.stringify(S.extractBodyImagePaths('![a](/announcements/a.png "t")\n![b](<https://e.com/b.png>)\n[r]: /announcements/c.webp')) === JSON.stringify(['/announcements/a.png', 'https://e.com/b.png', '/announcements/c.webp']))

  // ===== 公開の判定・並び順 =====
  const A = await load('/src/lib/announcements.js')
  const T = Date.parse('2026-12-08T21:00:00+09:00')
  const all = A.getPublishedAnnouncements(T)
  const ids = all.map((a) => a.id)
  check('公開の判定: 下書きの記事は含まれない(開発サーバーでも、公開済みの一覧には出さない)', !ids.includes('test-draft'), ids)
  check('公開の判定: 公開予定(2099年)の記事は一覧に出ない', !ids.includes('test-scheduled'), ids)
  check('公開の判定: 公開予定の記事は ID を指定しても取得できない', A.getAnnouncement('test-scheduled', T) === null && (await A.loadAnnouncementBody('test-scheduled', T)) === null)
  check('公開の判定: 公開日時を過ぎると表示する(時刻を 2099年にして確認)', A.getPublishedAnnouncements(Date.parse('2099-01-01T00:00:00+09:00')).some((a) => a.id === 'test-scheduled'))
  check('公開の判定: 公開日時ちょうど(JST)から表示する', !A.getPublishedAnnouncements(Date.parse('2099-01-01T00:00:00+09:00') - 1).some((a) => a.id === 'test-scheduled'))
  check('並び順: 新しい順', JSON.stringify(ids) === JSON.stringify(['2026-12-08-update', 'test-markdown-showcase', 'test-text-only', 'test-security-notice', 'test-unsafe-content']), ids)
  {
    const a = A.getAnnouncement('2026-12-08-update', T)
    check('記事: タイトル・カバー画像(WebP)と画像の大きさ(縦横比を保つための幅・高さ)', a?.title === 'プロ版リリースおよびアプリアップデートのお知らせ' && a?.coverImage === '/announcements/2026-12-08-update/cover.webp' && JSON.stringify(a?.images?.[a.coverImage]) === '[1733,907]' && !!a?.coverAlt, a?.images)
    check('記事: 本文の画像4枚の大きさをビルド時に読み取る', ['pro-schedule-calendar', 'pro-schedule-list', 'pro-attendance', 'pro-team-availability'].every((n) => a?.images?.[`/announcements/2026-12-08-update/${n}.webp`]?.[0] === 1200), a?.images)
    // 事前のお知らせ(改定後 = 2026-12-07-2)と、実施済みの文面(施行した版 = 2026-12-07-3。scripts/finalize-release-announcement.mjs)のどちらか
    const links = JSON.stringify(a?.links?.map((l) => l.url))
    check('記事: 関連リンクは改定後/施行した版(版ごとのURL)と現行の利用規約・プライバシーポリシー', [['/terms/2026-12-07', '/privacy-policy/2026-12-07-2', '/terms', '/privacy-policy'], ['/terms/2026-12-07', '/privacy-policy/2026-12-07-3', '/terms', '/privacy-policy']].some((x) => JSON.stringify(x) === links), links)
  }
  check('初回記事: 公開日時(2026-12-08 17:02)より前は表示せず、公開日時から表示する', !A.getPublishedAnnouncements(Date.parse('2026-12-08T17:01:59+09:00')).some((a) => a.id === '2026-12-08-update') && A.getPublishedAnnouncements(Date.parse('2026-12-08T17:02:00+09:00')).some((a) => a.id === '2026-12-08-update'))
  check('存在しない記事: null', A.getAnnouncement('no-such-article') === null && A.getAnnouncement(undefined) === null && A.getAnnouncement('__proto__') === null && (await A.loadAnnouncementBody('constructor')) === null)
  check('表示用の日付は JST(UTC では前日の 15:00 → 12月8日)', A.formatAnnouncementDate(Date.parse('2026-12-07T15:00:00Z')) === '2026年12月8日')
  check('本文の取得: 公開中の記事の Markdown を取得できる', (await A.loadAnnouncementBody('2026-12-08-update', T))?.includes('## アップデート実施日時'))
  check('画像の大きさ: ビルド時に縦横の大きさを記録する', JSON.stringify(A.getAnnouncement('test-markdown-showcase').images['/announcements/_fixtures/test-portrait.png']) === '[800,1000]')

  // ===== 既読状態 =====
  {
    const R = await load('/src/lib/announcementReadState.js')
    check('既読: 最初はどの記事も未読', R.getReadIds().size === 0)
    R.markAnnouncementRead('2026-12-08-update')
    R.markAnnouncementRead('2026-12-08-update')
    check('既読: 記事IDで localStorage に保存する(同じ記事は1回だけ)', storage.getItem(R.READ_STORAGE_KEY) === '["2026-12-08-update"]' && R.getReadIds().has('2026-12-08-update'))
    check('既読: 保存のキーにチームIDを含まない(チームを切り替えても同じ既読状態)', R.READ_STORAGE_KEY === 'announcementsRead.v1')
    storage.setItem('activeTeamId', 'another-team')
    check('既読: activeTeamId を変えても既読状態は変わらない', R.getReadIds().has('2026-12-08-update'))
    storage.setItem(R.READ_STORAGE_KEY, '{broken')
    check('既読: 壊れた保存値は未読扱い(エラーにしない)', R.getReadIds().size === 0)
    storage.setItem(R.READ_STORAGE_KEY, JSON.stringify(['a', 1, null, 'x'.repeat(65), 'b']))
    check('既読: 不正な要素は無視する', [...R.getReadIds()].join(',') === 'a,b')
    storage.setItem(R.READ_STORAGE_KEY, JSON.stringify(Array.from({ length: 500 }, (_, i) => `old-${i}`)))
    R.markAnnouncementRead('newest')
    const saved = JSON.parse(storage.getItem(R.READ_STORAGE_KEY))
    check('既読: 保存する件数は500件まで(古いものから消す)', saved.length === 500 && saved[499] === 'newest' && saved[0] === 'old-1')
    const broken = { getItem() { throw new Error('SecurityError') }, setItem() { throw new Error('QuotaExceeded') } }
    globalThis.window.localStorage = broken
    R.markAnnouncementRead('in-memory')
    check('既読: localStorage を使えない環境でもエラーにせず、メモリで管理する', R.getReadIds().has('in-memory'))
    globalThis.window.localStorage = storage
  }

  // 危険な出力: 実行されうる要素・イベント属性、または href/src に危険なURL・外部の画像(本文の文字として残るだけなら無害)
  const DANGEROUS = /<(script|iframe|style|svg|object|embed|form|input(?![^>]*type="checkbox"[^>]*disabled))|\son[a-z]+=|(href|src)="\s*(javascript|vbscript|data):|(href|src)="[^"]*evil\.example|src="[^"]*(\.\.|\.svg)/i

  // ===== Markdown の表示 =====
  const React = (await import('react')).default
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { MemoryRouter } = await import('react-router-dom')
  const { AnnouncementBody } = await load('/src/components/announcements/AnnouncementBody.jsx')
  const render = (md, images) => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(AnnouncementBody, { markdown: md, images })))

  {
    const showcase = await A.loadAnnouncementBody('test-markdown-showcase')
    const html = render(showcase, A.getAnnouncement('test-markdown-showcase').images)
    const has = (s) => html.includes(s)
    check('Markdown: 見出し(h2・h3・h4)', has('<h2') && has('<h3') && has('<h4'))
    check('Markdown: 太字・斜体・取り消し線・コード', has('<strong') && has('<em>') && has('<del>') && has('<code'))
    check('Markdown: 箇条書き・入れ子・番号付きリスト', has('<ul') && has('<ol') && (html.match(/<ul/g) ?? []).length >= 2)
    check('Markdown: 引用・水平線', has('<blockquote') && has('<hr'))
    check('Markdown: 表(横スクロールの枠つき)・列の揃え', has('<table') && has('overflow-x-auto') && has('text-align:center'))
    check('Markdown: 画像は figure・figcaption(キャプション)・遅延読み込み・縦横の大きさ', has('<figure') && has('<figcaption') && has('loading="lazy"') && has('width="800" height="1000"'))
    check('Markdown: キャプションのない画像には figcaption を付けない', (html.match(/<figure/g) ?? []).length === 3 && (html.match(/<figcaption/g) ?? []).length === 2)
    check('Markdown: 画像だけの段落を p で囲まない(不正な入れ子を作らない)', !/<p[^>]*><figure/.test(html))
    check('Markdown: アプリ内リンクは同じタブ(target なし)', ((t) => !!t && !t.includes('target='))(html.match(/<a [^>]*href="\/terms\/2026-12-07"[^>]*>/)?.[0]))
    check('Markdown: 外部リンクは新しいタブ・rel="noopener noreferrer"', ((t) => !!t && t.includes('target="_blank"') && t.includes('rel="noopener noreferrer"'))(html.match(/<a [^>]*href="https:\/\/example\.com\/"[^>]*>/)?.[0]))
    check('Markdown: mailto のリンク', has('href="mailto:basketballstats.help@gmail.com"'))
    check('Markdown: タスクリストのチェックボックスは操作できない', has('disabled') && has('type="checkbox"'))
  }

  {
    const attacks = [
      ['<script>', '<script>window.__xss=1</script>'],
      ['img onerror', '<img src="x" onerror="window.__xss=1">'],
      ['iframe', '<iframe src="https://example.com/"></iframe>'],
      ['style', '<style>body{display:none}</style>'],
      ['a タグの javascript:', '<a href="javascript:alert(1)">x</a>'],
      ['svg onload', '<svg onload="alert(1)"></svg>'],
      ['javascript: のリンク', '[x](javascript:alert(1))'],
      ['大文字の JavaScript:', '[x](JaVaScRiPt:alert(1))'],
      ['実体参照の javascript:', '[x](&#106;avascript:alert(1))'],
      ['%エンコードの javascript:', '[x](javascript%3Aalert(1))'],
      ['タブ入りの javascript:', '[x](<java\tscript:alert(1)>)'],
      ['data: のリンク', '[x](data:text/html;base64,PHNjcmlwdD4=)'],
      ['vbscript: のリンク', '[x](vbscript:msgbox)'],
      ['プロトコル相対のリンク', '[x](//evil.example.com)'],
      ['自動リンクの javascript:', '<javascript:alert(1)>'],
      ['参照形式の javascript:', '[x][r]\n\n[r]: javascript:alert(1)'],
      ['外部の画像', '![x](https://evil.example.com/t.png)'],
      ['data: の画像', '![x](data:image/png;base64,iVBORw0KGgo=)'],
      ['「..」を含む画像', '![x](/announcements/../index.html)'],
      ['SVG の画像', '![x](/announcements/a.svg)'],
      ['画像の title に HTML', '![x](/announcements/a.png "<script>alert(1)</script>")'],
      ['リンクの title に引用符', '[x](/terms "\\" onmouseover=\\"alert(1)")'],
    ]
    for (const [label, md] of attacks) {
      const html = render(`前の段落\n\n${md}\n\n後の段落 SAFE_TAIL`)
      const dangerous = DANGEROUS.test(html)
      check(`無害化: ${label}`, !dangerous && html.includes('SAFE_TAIL'), html)
    }
    const fixture = render(await A.loadAnnouncementBody('test-unsafe-content'))
    check('無害化: テスト記事(test-unsafe-content)全体で危険な要素・URLが出力されない', !DANGEROUS.test(fixture) && fixture.includes('SAFE_TAIL_MARKER'), fixture)
    check('無害化: 危険なリンクは文字だけ残す(リンクにしない)', fixture.includes('<span>javascriptリンク</span>'))
  }
} catch (e) {
  check('テストの実行', false, String(e?.stack ?? e))
} finally {
  await server.close()
}

for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL: ${results.length - fail}/${results.length} PASS`)
process.exit(fail ? 1 : 0)
