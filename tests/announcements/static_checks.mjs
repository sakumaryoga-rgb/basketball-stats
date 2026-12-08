// お知らせ機能(feature/legal-change-notice)の静的な確認(main との差分・変更してはいけないファイル・予告版の文面)
//   実行: node tests/announcements/static_checks.mjs [比較元(既定: origin/main)] [予告版の基準(既定: origin/feature/practice-schedule)]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const BASE = process.argv[2] ?? 'origin/main'
const FEATURE = process.argv[3] ?? 'origin/feature/practice-schedule'
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 500)}`}`)

// 作業ツリーを含めた main との差分(コミット前でも確認できるよう、未追跡のファイルも含める)
const changed = [...new Set([
  ...git('diff', '--name-only', BASE).split('\n'),
  ...git('ls-files', '--others', '--exclude-standard').split('\n'),
].filter(Boolean))].sort()

const ALLOWED = [
  /^package(-lock)?\.json$/,
  /^vite\.config\.js$/,
  /^vite-plugins\/announcements\.js$/,
  /^src\/App\.jsx$/,
  /^src\/components\/HamburgerMenu\.jsx$/,
  /^src\/components\/announcements\/[A-Za-z]+\.jsx$/,
  /^src\/components\/legal\/UpcomingLegalNotice\.jsx$/,
  /^src\/lib\/(announcements|announcementSchema|announcementReadState|legalUpcoming|logPath)\.js$/,
  /^src\/routes\/(Announcements|AnnouncementDetail|TermsUpcoming|PrivacyPolicyUpcoming)\.jsx$/,
  /^src\/content\/announcements\/[a-z0-9-]+\.md$/,
  /^src\/content\/announcements\/README\.md$/,
  /^public\/announcements\/.+$/,
  /^tests\/announcements\/.+$/,
  /^docs\/announcements\.md$/,
]
const unexpected = changed.filter((f) => !ALLOWED.some((re) => re.test(f)))
check('変更したファイルは、お知らせ機能・予告版に必要なものだけ', unexpected.length === 0, unexpected)
results.push(`INFO | 変更したファイル(${changed.length}件): ${changed.join(', ')}`)

const MUST_NOT_CHANGE = [
  'src/lib/legal.js', 'src/routes/Terms.jsx', 'src/routes/PrivacyPolicy.jsx', 'src/routes/Onboarding.jsx',
  'src/main.jsx', 'src/lib/swUpdate.js', 'src/components/UpdatePrompt.jsx', 'public/version.json',
  'src/hooks/usePageViewTracking.js', 'src/hooks/useErrorTracking.js', 'src/lib/deployEnv.js', 'src/lib/sanitizeErrorText.js',
  'src/lib/relatedSites.js', 'src/components/RelatedSitesList.jsx', 'src/routes/AdminDashboard.jsx',
  'vercel.json', 'index.html', 'invite.html', 'CLAUDE.md',
]
for (const f of MUST_NOT_CHANGE) check(`変更していない: ${f}`, !changed.includes(f))
check('変更していない: supabase/(Migration を追加・変更していない)', !changed.some((f) => f.startsWith('supabase/')))
check('変更していない: api/(サーバー側の処理)', !changed.some((f) => f.startsWith('api/')))
check('関連サイト(note へのリンク)を残している', fs.readFileSync(path.join(ROOT, 'src/lib/relatedSites.js'), 'utf8').includes('note.com') && fs.readFileSync(path.join(ROOT, 'src/components/HamburgerMenu.jsx'), 'utf8').includes('<RelatedSitesMenuItem />'))

// package.json: 依存関係の追加(react-markdown・remark-gfm)だけ。バージョンは main と同じ(本番反映のときに上げる)
{
  const before = JSON.parse(git('show', `${BASE}:package.json`))
  const after = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const added = Object.keys(after.dependencies).filter((k) => !(k in before.dependencies))
  const changedDeps = Object.keys(before.dependencies).filter((k) => before.dependencies[k] !== after.dependencies[k])
  check('package.json: 追加した依存関係は react-markdown・remark-gfm だけ', JSON.stringify(added.sort()) === '["react-markdown","remark-gfm"]' && changedDeps.length === 0, { added, changedDeps })
  check('package.json: devDependencies・scripts は変更なし', JSON.stringify(before.devDependencies) === JSON.stringify(after.devDependencies) && JSON.stringify(before.scripts) === JSON.stringify(after.scripts))
  check('package.json: バージョンは main と同じ(本番反映の承認後に上げる)', before.version === after.version, { before: before.version, after: after.version })
}

// vite.config.js: お知らせのプラグインを追加しただけ(PWA の設定は変更なし)
{
  const diff = git('diff', BASE, '--', 'vite.config.js').split('\n').filter((l) => /^[+-](?![+-])/.test(l))
  const allowed = diff.every((l) => /^\+.*(announcementsPlugin|お知らせの記事)/.test(l))
  check('vite.config.js: お知らせのプラグインの追加だけ(PWA の設定は変更なし)', allowed && diff.length === 3, diff)
  const cfg = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8')
  check('PWA: registerType は prompt のまま・skipWaiting を設定していない', cfg.includes("registerType: 'prompt'") && !/skipWaiting\s*:\s*true/.test(cfg))
}

// 新しく追加した画面・処理は、本番DB(Supabase)にアクセスしない
{
  const files = changed.filter((f) => /^src\/(lib\/(announcement|legalUpcoming)|routes\/(Announcement|TermsUpcoming|PrivacyPolicyUpcoming)|components\/(announcements|legal))/.test(f))
  // コメントを除いたソース(説明の文中の語に反応しないように)
  const code = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
  const touching = files.filter((f) => /supabase|fetch\(|XMLHttpRequest|user_consents|page_views|client_errors/.test(code(f)))
  check('新しい画面・処理は Supabase・通信を使わない(本番DBへのアクセスなし)', touching.length === 0 && files.length >= 9, { touching, files })
  const consentTouch = files.filter((f) => /sessionStorage|viewedTermsVersion|viewedPrivacyVersion|termsAndPrivacyConsent|\bTERMS_VERSION|\bPRIVACY_VERSION|@\/lib\/legal'/.test(code(f)))
  check('予告版・お知らせは同意の判定(sessionStorage の確認済みの印・同意の保存・現行の版数)に触れない', consentTouch.length === 0, consentTouch)
  const html = files.filter((f) => /dangerouslySetInnerHTML|rehype-raw|innerHTML|allowDangerousHtml/.test(code(f)))
  check('HTML をそのまま差し込む処理(dangerouslySetInnerHTML・rehype-raw)を使わない', html.length === 0, html)
}

// 予告版の文面が、feature/practice-schedule のレビュー済みの文面と同じ(表示の枠・案内の部分を除く)
for (const [upcoming, original] of [['src/routes/TermsUpcoming.jsx', 'src/routes/Terms.jsx'], ['src/routes/PrivacyPolicyUpcoming.jsx', 'src/routes/PrivacyPolicy.jsx']]) {
  const body = (s) => s.slice(s.indexOf('<Section title="'), s.lastIndexOf('</div>'))
  const a = body(fs.readFileSync(path.join(ROOT, upcoming), 'utf8'))
  const b = body(git('show', `${FEATURE}:${original}`))
  check(`予告版の本文が ${FEATURE} の ${original} と同じ`, a === b && a.length > 3000, { a: a.length, b: b.length })
}
check('現行の規約の本文は main のまま(予告版と別)', git('show', `${BASE}:src/routes/Terms.jsx`) === fs.readFileSync(path.join(ROOT, 'src/routes/Terms.jsx'), 'utf8'))

// 初回の記事
{
  const md = fs.readFileSync(path.join(ROOT, 'src/content/announcements/2026-12-08-update.md'), 'utf8')
  check('初回記事: 公開状態・UPDATE・タイトル', /status: "published"/.test(md) && /category: "UPDATE"/.test(md) && /title: "アプリアップデートのお知らせ"/.test(md))
  check('初回記事: 予告版へのリンク(利用規約・プライバシーポリシー)', md.includes('](/terms/upcoming)') && md.includes('](/privacy-policy/upcoming)'))
  check('初回記事: 予告版がまだ効力のないこと・現行の規約が適用されることを記載', md.includes('効力が発生します') && md.includes('現行の利用規約・プライバシーポリシーが適用されます'))
  check('初回記事: 料金の記載(無料機能は引き続き無料・課金なし)', md.includes('引き続き無料') && md.includes('課金はございません'))
  check('初回記事: 価格・金額を記載していない', !/[¥￥]\s*\d|\d+\s*円/.test(md))
  const real = fs.readdirSync(path.join(ROOT, 'src/content/announcements')).filter((f) => f.endsWith('.md') && f !== 'README.md')
  check('公開用のフォルダにテスト記事がない', real.every((f) => !f.startsWith('test-')) && real.every((f) => !fs.readFileSync(path.join(ROOT, 'src/content/announcements', f), 'utf8').includes('テスト記事')), real)
}

for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL: ${results.length - fail}/${results.length} PASS`)
process.exit(fail ? 1 : 0)
