// v23.4.3(練習・大会の予定の判定・PRACTICE のカレンダーの参加可能人数)の静的な確認。本番には接続しない。
//   実行: node tests/release/static_checks_23_4_3.mjs [比較する main。既定 origin/main(v23.4.2)]
//   確認: DB(Migration・切り戻し・確認SQL)・PWA の更新・規約とプライバシーポリシー・いいね・お知らせ・決済・依存関係を変更していないこと、
//         バージョンが 23.4.2 で package-lock と一致すること
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const MAIN = process.argv[2] ?? 'origin/main'
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' })
const read = (p) => readFileSync(p, 'utf8')
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)}`}`)
const changed = (paths) => git('diff', '--name-only', MAIN, '--', ...paths).trim().split('\n').filter(Boolean)

const pkg = JSON.parse(read('package.json'))
const pkgMain = JSON.parse(git('show', `${MAIN}:package.json`))
check('バージョン: 23.4.3・package-lock と一致(main は 23.4.2)', pkg.version === '23.4.3' && JSON.parse(read('package-lock.json')).version === '23.4.3' && pkgMain.version === '23.4.2')
check('DB: Migration・RPC・RLS・確認SQL・運用SQL は main から変更なし(DB変更なし)', changed(['supabase']).length === 0, changed(['supabase']))
check('PWA: Service Worker・更新の画面・version.json は main から変更なし', changed(['vite.config.js', 'src/main.jsx', 'src/lib/swUpdate.js', 'src/components/UpdatePrompt.jsx', 'public/version.json']).length === 0)
check('規約・プライバシーポリシー(新版 2026-12-10-1 の公開状態を含む)は main から変更なし', changed(['src/lib/legal.js', 'src/lib/legalNext.js', 'src/lib/legalRevised.js', 'src/routes/PrivacyPolicy.jsx', 'src/routes/PrivacyPolicyNext.jsx', 'src/routes/PrivacyPolicyRevised.jsx', 'src/routes/PrivacyPolicyAnnounced.jsx', 'src/routes/Terms.jsx', 'src/routes/TermsRevised.jsx', 'src/App.jsx']).length === 0)
check('いいね・お知らせ(追記は下書きのまま)・決済は main から変更なし', changed(['src/content', 'src/lib/announcementSchema.js', 'src/lib/featureFlags.js', 'api', 'scripts']).length === 0 && /status: "draft"/.test(read('src/content/announcements/2026-12-08-update/addenda/likes-privacy.md')))
check('依存関係は main から変更なし(バージョン以外)', JSON.stringify({ ...pkg, version: null }) === JSON.stringify({ ...pkgMain, version: null }))
const src = changed(['src']).sort()
const allowed = ['src/components/fun/PracticeHeatmap.jsx', 'src/components/practice/PracticeSessionCard.jsx', 'src/hooks/useToday.js', 'src/lib/practiceSessions.js', 'src/lib/schedule.js', 'src/routes/Practice.jsx', 'src/routes/PracticeSessionDetail.jsx', 'src/routes/TournamentGames.jsx', 'src/routes/Tournaments.jsx']
check('アプリの変更は、予定の判定・カレンダーの人数バッジに関わるファイルだけ', src.every((f) => allowed.includes(f)), src)

console.log(results.join('\n'))
console.log(`TOTAL: ${results.filter((r) => r.startsWith('PASS')).length}/${results.length} PASS`)
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0)
