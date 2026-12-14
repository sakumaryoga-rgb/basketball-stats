// v23.4.2(リリース済み。main 8db4437。共有リンクのカレンダー形式の回答方法の変更)の静的な確認。本番には接続しない。
//   実行: node tests/release/v23.4.2/static_checks_release.mjs [比較する main。v23.4.1 の main(8c9d937)]
//   package.json の version が 23.4.2 でないときは「対象外」と表示して終了する。v23.4.3 の確認は tests/release/static_checks_23_4_3.mjs
//   確認: DB(Migration・切り戻し・確認SQL)・PWA の更新・規約とプライバシーポリシー・いいね・お知らせ・決済・依存関係を変更していないこと、
//         バージョンが 23.4.2 で package-lock と一致すること
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const MAIN = process.argv[2] ?? 'origin/main'
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' })
const read = (p) => readFileSync(p, 'utf8')
if (JSON.parse(read('package.json')).version !== '23.4.2') {
  console.log('対象外: v23.4.2 のリリース前の確認(リリース済み)。v23.4.3 の確認は node tests/release/static_checks_23_4_3.mjs')
  process.exit(0)
}
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)}`}`)
const changed = (paths) => git('diff', '--name-only', MAIN, '--', ...paths).trim().split('\n').filter(Boolean)

const pkg = JSON.parse(read('package.json'))
const pkgMain = JSON.parse(git('show', `${MAIN}:package.json`))
check('バージョン: 23.4.2・package-lock と一致(main は 23.4.1)', pkg.version === '23.4.2' && JSON.parse(read('package-lock.json')).version === '23.4.2' && pkgMain.version === '23.4.1')
check('DB: Migration・切り戻し・確認SQL・運用SQL は main から変更なし(048 の再適用・DB変更なし)', changed(['supabase']).length === 0, changed(['supabase']))
check('PWA: Service Worker・更新の画面・version.json は main から変更なし', changed(['vite.config.js', 'src/main.jsx', 'src/lib/swUpdate.js', 'src/components/UpdatePrompt.jsx', 'public/version.json']).length === 0)
check('規約・プライバシーポリシー(新版 2026-12-10-1 の公開状態を含む)は main から変更なし', changed(['src/lib/legal.js', 'src/lib/legalNext.js', 'src/lib/legalRevised.js', 'src/routes/PrivacyPolicy.jsx', 'src/routes/PrivacyPolicyNext.jsx', 'src/routes/PrivacyPolicyRevised.jsx', 'src/routes/PrivacyPolicyAnnounced.jsx', 'src/routes/Terms.jsx', 'src/routes/TermsRevised.jsx', 'src/App.jsx']).length === 0)
check('いいね・お知らせ(追記は下書きのまま)・決済は main から変更なし', changed(['src/content', 'src/lib/announcementSchema.js', 'src/lib/featureFlags.js', 'api', 'scripts']).length === 0 && /status: "draft"/.test(read('src/content/announcements/2026-12-08-update/addenda/likes-privacy.md')))
check('依存関係は main から変更なし(バージョン以外)', JSON.stringify({ ...pkg, version: null }) === JSON.stringify({ ...pkgMain, version: null }))
const src = changed(['src']).sort()
const allowed = ['src/components/schedule/AllDayAnswerSheet.jsx', 'src/components/schedule/PersonalSchedule.jsx', 'src/components/schedule/WeekGrid.jsx', 'src/lib/availabilityAnswers.js', 'src/routes/SharedSchedule.jsx']
check('アプリの変更は、カレンダー形式の回答の選択に関わるファイルだけ', src.every((f) => allowed.includes(f)), src)

console.log(results.join('\n'))
console.log(`TOTAL: ${results.filter((r) => r.startsWith('PASS')).length}/${results.length} PASS`)
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0)
