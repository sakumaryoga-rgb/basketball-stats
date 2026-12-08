// お知らせの記事のカバー画像から、共有時のプレビュー(OGP)用の JPEG(1200×630px)を作る(手元の Mac で実行。macOS の sips を使う)
//   実行: node scripts/make-announcement-og.mjs <記事ID>
//   出力: カバー画像と同じ場所・同じ名前の .jpg(例: public/announcements/<記事ID>/cover.webp → cover.jpg)
//   ビルド時に vite-plugins/announcements.js が og/announcements/<記事ID>-<ハッシュ>.jpg として出力し、記事ページの og:image に設定する
//   (記事ごとの OGP の設定は不要。画像を作り直すとURLが変わる)
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseFrontMatter } from '../src/lib/announcementSchema.js'
import { ogJpegPathFor } from '../vite-plugins/announcements.js'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const id = process.argv[2]
if (!id || !/^[a-z0-9-]+$/.test(id)) throw new Error('記事IDを指定してください(例: node scripts/make-announcement-og.mjs 2026-12-08-update)')
const md = path.join(ROOT, 'src/content/announcements', `${id}.md`)
if (!existsSync(md)) throw new Error(`${path.relative(ROOT, md)} がありません`)
const { meta } = parseFrontMatter(readFileSync(md, 'utf8'))
if (!meta?.coverImage) throw new Error('記事にカバー画像(coverImage)がありません。OGP はアプリ共通の画像になります')
const src = path.join(ROOT, 'public', meta.coverImage)
const out = path.join(ROOT, 'public', ogJpegPathFor(meta.coverImage))
if (src === out) throw new Error('カバー画像がすでに JPEG です。1200×630px であればそのまま OGP に使われます')
const size = (file) => {
  const r = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8' })
  return { w: Number(r.match(/pixelWidth: (\d+)/)[1]), h: Number(r.match(/pixelHeight: (\d+)/)[1]) }
}
// 1200×630 を覆う大きさに縮小し、中央を切り抜く
const s = size(src)
const tmp = path.join(mkdtempSync(path.join(tmpdir(), 'og-')), 'r.jpg')
const resize = s.w / s.h > 1200 / 630 ? ['--resampleHeight', '630'] : ['--resampleWidth', '1200']
execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', ...resize, src, '--out', tmp], { stdio: 'ignore' })
execFileSync('sips', ['-c', '630', '1200', tmp, '--out', out], { stdio: 'ignore' })
const o = size(out)
console.log(`${path.relative(ROOT, out)}(${o.w}×${o.h}px)を作成しました。画像を確認してからコミットしてください`)
