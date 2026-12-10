#!/usr/bin/env node
// 既存のお知らせ記事の追記(src/content/announcements/<記事ID>/addenda/<キー>.md)を公開する。
//   node scripts/publish-announcement-addendum.mjs <記事ID> <追記のキー> --published-at 2026-12-20T10:00:00+09:00 [--check]
//
//   --published-at 追記の公開日時(実際に公開する日時。見出し「追記（日付）」・記事の更新日時・未読の再表示に使う)。必須
//                  (予定の日付を推測で書かないため既定値はない)。この日時より前は、追記を表示しない
//   --check        書き込まずに検査だけ行う
//
// 記事の本文・タイトル・ID・publishedAt・カバー画像は変更しない(このスクリプトは追記のファイルの status と publishedAt だけを書き換える)。
// requires に privacy-next がある追記は、lib/legalNext.js の施行日(NEXT_PRIVACY_EFFECTIVE_LABEL)が決まっていて、
// 公開日時が施行日以降のときだけ公開できる(施行の前に「改定しました」と表示しないため。ビルドでも同じ検査をする)。
// 表示されるのは、requires の条件を満たすビルド(VITE_PRIVACY_NEXT=enabled・VITE_ANNOUNCEMENT_LIKES=enabled)だけ。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ANNOUNCEMENT_ID_PATTERN, ADDENDUM_KEY_PATTERN, parseFrontMatter, validateAddendumMeta } from '../src/lib/announcementSchema.js'
import { NEXT_PRIVACY_EFFECTIVE_LABEL } from '../src/lib/legalNext.js'
import { parseJaDateLabel } from '../vite-plugins/announcements.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const fail = (msg) => {
  console.error(`エラー: ${msg}`)
  process.exit(1)
}

const [id, key] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--published-at'))
if (!ANNOUNCEMENT_ID_PATTERN.test(id ?? '')) fail('記事ID を指定してください(例: 2026-12-08-update)')
if (!ADDENDUM_KEY_PATTERN.test(key ?? '')) fail('追記のキー(ファイル名から .md を除いたもの)を指定してください')
const publishedAt = opt('--published-at')
if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?\+09:00$/.test(publishedAt ?? '')) fail('--published-at は 2026-12-20T10:00:00+09:00 の形(日本時間)で指定してください')

const file = path.join(ROOT, 'src/content/announcements', id, 'addenda', `${key}.md`)
if (!fs.existsSync(file)) fail(`追記のファイルがありません: ${path.relative(ROOT, file)}`)
const text = fs.readFileSync(file, 'utf8')
const { meta, errors } = parseFrontMatter(text)
if (errors.length) fail(errors.join(' / '))
const head = /^---\n[\s\S]*?\n---/.exec(text)[0]
const nextHead = head
  .replace(/^status:.*$/m, 'status: "published"')
  .replace(/^publishedAt:.*$/m, `publishedAt: "${publishedAt}"`)
const out = text.replace(head, nextHead)
const { meta: nextMeta } = parseFrontMatter(out)
const v = validateAddendumMeta(nextMeta)
if (!v.ok) fail(v.errors.join(' / '))
if (nextMeta.publishedAt !== publishedAt || nextMeta.status !== 'published') fail('status・publishedAt の行が見つかりません(追記のメタデータに status と publishedAt の行を置いてください)')
if (v.value.requires.includes('privacy-next')) {
  const effective = parseJaDateLabel(NEXT_PRIVACY_EFFECTIVE_LABEL)
  if (effective == null) fail('プライバシーポリシーの新版の施行日(lib/legalNext.js の NEXT_PRIVACY_EFFECTIVE_LABEL)が未定です。施行日を決めてから公開してください')
  if (Date.parse(publishedAt) < effective) fail(`公開日時が施行日(${NEXT_PRIVACY_EFFECTIVE_LABEL})より前です`)
}
if (meta.status === 'published' && meta.publishedAt !== publishedAt) console.warn(`注意: 公開済みの追記の公開日時を変更します(${meta.publishedAt} → ${publishedAt})。未読の再表示は追記のキーで判定するため、変わりません`)

if (args.includes('--check')) {
  console.log(`検査のみ: OK(${id} の追記 ${key}、公開日時 ${publishedAt}、表示の条件 ${JSON.stringify(v.value.requires)})`)
  process.exit(0)
}
fs.writeFileSync(file, out)
console.log(`更新しました: ${path.relative(ROOT, file)}(公開日時 ${publishedAt}、表示の条件 ${JSON.stringify(v.value.requires)})`)
