#!/usr/bin/env node
// 正式リリース(アップデートの実施)後に、お知らせ記事 2026-12-08-update を「実施済み」の文面に更新する。
//   node scripts/finalize-release-announcement.mjs --done-at 2026-12-09T00:05:00+09:00 [--updated-at <ISO>] [--out <ファイル>] [--check]
//
//   --done-at    実際にアップデート(本番反映)を実施した日時。必須(予定の時刻を推測で書かないため、既定値はない)
//   --updated-at 記事の更新日時(updatedAt)。省略時は実行した時刻。publishedAt より前・--done-at より前は不可
//   --out        出力先(省略時は src/content/announcements/2026-12-08-update.md を上書き)
//   --check      書き込まずに検査だけ行う
//
// 記事ID・publishedAt は変えない(既読の状態は記事IDで管理しているため維持される)。施行日は lib/legal.js の LEGAL_EFFECTIVE_LABEL。
// 出力した記事は、ビルド時と同じ検査(announcementSchema)と、文面の検査(予定の表現・特定のメッセージサービス名がないこと)を通す。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFrontMatter, validateAnnouncementMeta } from '../src/lib/announcementSchema.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATE = path.join(ROOT, 'docs/release/2026-12-08-update.post-release.md')
const TARGET = path.join(ROOT, 'src/content/announcements/2026-12-08-update.md')

const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const fail = (msg) => {
  console.error(`エラー: ${msg}`)
  process.exit(1)
}

const ISO_JST = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?\+09:00$/
const doneAt = opt('--done-at')
if (!doneAt) fail('--done-at(実際にアップデートを実施した日時。例: 2026-12-09T00:05:00+09:00)を指定してください')
if (!ISO_JST.test(doneAt)) fail('--done-at は 2026-12-09T00:05:00+09:00 の形(日本時間)で指定してください')
const doneMs = Date.parse(doneAt)

const jstParts = (ms) => {
  const d = new Date(ms + 9 * 3600 * 1000)
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }
}
const pad = (n) => String(n).padStart(2, '0')
const toIsoJst = (ms) => {
  const p = jstParts(ms)
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}+09:00`
}
const updatedAt = opt('--updated-at') ?? toIsoJst(Math.floor(Date.now() / 1000) * 1000)
if (!ISO_JST.test(updatedAt)) fail('--updated-at は 2026-12-09T00:10:00+09:00 の形(日本時間)で指定してください')
if (Date.parse(updatedAt) < doneMs) fail('--updated-at が --done-at より前です(実施前に「実施しました」の更新日時にはできません)')

const legal = fs.readFileSync(path.join(ROOT, 'src/lib/legal.js'), 'utf8')
const effective = legal.match(/export const LEGAL_EFFECTIVE_LABEL = '([^']+)'/)?.[1]
if (!effective) fail('src/lib/legal.js の LEGAL_EFFECTIVE_LABEL が見つかりません')

const p = jstParts(doneMs)
const doneDate = `${p.y}年${p.mo}月${p.d}日`
const doneLabel = `${doneDate}${p.h}:${pad(p.mi)}`
// 施行日(規約に表示する日)と実施日が異なる場合は止める(規約と記事で施行日が食い違わないようにする)
if (effective !== doneDate) fail(`実施日(${doneDate})と lib/legal.js の施行日(${effective})が異なります。施行日を実際の実施日に合わせてから実行してください`)

let text = fs.readFileSync(TEMPLATE, 'utf8').replace(/^<!--[\s\S]*?-->\n/, '')
text = text.replaceAll('{{DONE_LABEL}}', doneLabel).replaceAll('{{DONE_DATE}}', doneDate).replaceAll('{{UPDATED_AT}}', updatedAt).replaceAll('{{EFFECTIVE_DATE}}', effective)
if (/\{\{[A-Z_]+\}\}/.test(text)) fail('置き換えていない項目がテンプレートに残っています')

// 検査: ビルドと同じ Front Matter の検査
const { meta, body, errors } = parseFrontMatter(text)
const v = validateAnnouncementMeta(meta)
if (errors.length || !v.ok) fail(`記事の形式に誤りがあります: ${[...errors, ...v.errors].join(' / ')}`)
const current = parseFrontMatter(fs.readFileSync(TARGET, 'utf8')).meta
if (meta.id !== current.id || meta.publishedAt !== current.publishedAt) fail('記事ID・publishedAt が現在の記事と異なります(既読の状態を維持できないため変更しない)')
if (Date.parse(meta.updatedAt) < Date.parse(meta.publishedAt)) fail('updatedAt が publishedAt より前です')
// 検査: 実施済みの文面(予定の表現を残さない)
const prose = body.split('\n').filter((l) => !l.startsWith('|')).join('\n')
const futureWords = prose.match(/実施する予定|予定しているアップデート|アップデート後、|アップデートの実施後から|実施が遅れる場合|改定します。|行います。|登場します。/g)
if (futureWords) fail(`予定の表現が残っています: ${[...new Set(futureWords)].join('、')}`)
// 検査: 特定のメッセージサービス名を記載しない(比較表の法的な記載を除く)
const services = prose.match(/LINE|Instagram|Facebook|Slack|Discord|Twitter|WhatsApp|Messenger|Gmail/g)
if (services) fail(`特定のサービス名があります: ${[...new Set(services)].join('、')}`)
// 検査: 先行提供・アップグレードリクエストの説明を維持
// 施行する版(利用規約 2026-12-07・プライバシーポリシー 2026-12-07-3)のURLと、事前にお知らせした版(2026-12-07-2)へのリンク・変更の説明
for (const must of ['一部のチームに先行して提供しています', '開放リクエストのみ受け付けています', '](/terms/2026-12-07)', '](/privacy-policy/2026-12-07-3)', '](/privacy-policy/2026-12-07-2)', '未確定の記載']) {
  if (!text.includes(must)) fail(`必要な記載がありません: ${must}`)
}

if (args.includes('--check')) {
  console.log(`検査のみ: OK(実施日時 ${doneLabel}、updatedAt ${updatedAt}、施行日 ${effective})`)
  process.exit(0)
}
const out = opt('--out') ? path.resolve(opt('--out')) : TARGET
fs.writeFileSync(out, text)
console.log(`更新しました: ${path.relative(ROOT, out)}(実施日時 ${doneLabel}、updatedAt ${updatedAt}、施行日 ${effective})`)
