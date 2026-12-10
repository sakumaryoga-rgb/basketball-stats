// v23.4.1(リリース済み。main 8c9d937)のリリース前の静的な確認。本番には接続しない。
//   実行: node tests/release/v23.4.1/static_checks_release.mjs [比較する main。既定 origin/main]
//   v23.4.1 より後のブランチでは前提(main が 23.4.0 等)が成り立たないため、package.json の version が 23.4.1 でないときは
//   「対象外」と表示して終了する。v23.4.2 の確認は tests/release/static_checks_23_4_2.mjs
//   確認: 変更してはいけないもの(036〜045・041 の修復・既存の規約の版と本文・決済・PWA・依存関係・自動削除ジョブ)が main と同じこと、
//         Migration は 046(いいね)と 047(スケジュール共有)が別々であること、いいねは本番で既定で無効のままであること
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const MAIN = process.argv[2] ?? 'origin/main'
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' })
const read = (p) => readFileSync(p, 'utf8')
if (JSON.parse(read('package.json')).version !== '23.4.1') {
  console.log('対象外: v23.4.1 のリリース前の確認(リリース済み)。v23.4.2 の確認は node tests/release/static_checks_23_4_2.mjs')
  process.exit(0)
}
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)}`}`)
const changed = (paths) => git('diff', '--name-only', MAIN, '--', ...paths).trim().split('\n').filter(Boolean)

const migs = git('ls-files', 'supabase/migrations').trim().split('\n').map((p) => p.split('/').pop())
check('Migration: 045 より後は 046_announcement_likes.sql・047_schedule_share_dates.sql・048_availability_undecided.sql の3つだけ(いいねと共有を分ける)', JSON.stringify(migs.filter((m) => m >= '046')) === JSON.stringify(['046_announcement_likes.sql', '047_schedule_share_dates.sql', '048_availability_undecided.sql']), migs.filter((m) => m >= '046'))
check('Migration: 036〜045 を変更していない', changed(['supabase/migrations/03[6-9]_*', 'supabase/migrations/04[0-5]_*']).length === 0, changed(['supabase/migrations/03[6-9]_*', 'supabase/migrations/04[0-5]_*']))
check('041 の修復SQL(supabase/ops/repair_041)を変更していない', changed(['supabase/ops/repair_041']).length === 0)
const m047 = read('supabase/migrations/047_schedule_share_dates.sql')
check('047 は 046 のオブジェクトを参照しない(046 を前提にしない)', !/announcement_/.test(m047))
const m046 = read('supabase/migrations/046_announcement_likes.sql')
check('046 は 047 のオブジェクトを参照しない', !/selected_dates|availability_dates|create_schedule_share_dates/.test(m046))
check('047 は全体を1つのトランザクションで実行し、ロックの待ち時間を区切る', /^begin;/m.test(m047) && /^commit;/m.test(m047) && m047.includes("set local lock_timeout = '5s'"))
check('047 の新しい関数: SECURITY DEFINER・search_path = ""・PUBLIC/anon/service_role から実行権限を外す', /create or replace function public\.create_schedule_share_dates[\s\S]*?security definer set search_path = ''/.test(m047) && m047.includes('revoke all on function public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date) from public, anon, authenticated, service_role;'))
check('047 は既存の発行の関数(create_schedule_share)を変更しない', !/create or replace function public\.create_schedule_share\(/.test(m047))
check('047 は既存の一覧の関数(list_schedule_shares)を変更しない', !/function public\.list_schedule_shares\(/.test(m047))
check('047 は適用前に置き換える関数の本体の MD5・所有者・実行権限を確かめ、違えば中断する', m047.includes("raise exception '047 の前提: % の定義・所有者・実行権限が想定と異なります") && ['af13e382776dabb0ef1f76a2f4f23820', 'c956c6ed3a569192d6749dca9b0d13f2', 'c4c8f2abb24ddfd090ecd7ea1a9dd1b1'].every((h) => m047.includes(h)))
const rb047 = read('supabase/rollbacks/047_schedule_share_dates_rollback.sql')
check('047 の切り戻し: テーブルをロックしてから無効化・削除し、未適用・想定外の状態では例外で中断する(NOTICE だけで続けない)', rb047.includes('lock table public.schedule_shares in access exclusive mode;') && rb047.indexOf('lock table public.schedule_shares') < rb047.indexOf('update public.schedule_shares set revoked_at') && rb047.includes("raise exception '047 は適用されていません") && !/raise notice/.test(rb047))
check('046: 適用直後は受付を停止(writes_enabled の既定値 false)・拒否の理由は戻り値で返す(回数の記録を取り消さない)', m046.includes('writes_enabled boolean not null default false') && m046.includes('returns table (like_count bigint, liked boolean, status text)') && !/raise exception '短い時間に多くの操作/.test(m046))
check('自動削除ジョブ(pg_cron)を登録・変更しない(046・047)', !/cron\./i.test(m046 + m047))
check('規約: 既存の版の本文(2026-12-07 の利用規約・2026-12-07-3/-2 のプライバシーポリシー)と版ごとの設定を変更していない', changed(['src/lib/legalRevised.js', 'src/routes/PrivacyPolicy.jsx', 'src/routes/PrivacyPolicyRevised.jsx', 'src/routes/PrivacyPolicyAnnounced.jsx', 'src/routes/Terms.jsx', 'src/routes/TermsRevised.jsx']).length === 0)
const legalDiff = git('diff', MAIN, '--', 'src/lib/legal.js').split('\n').filter((l) => /^[+-][^+-]/.test(l))
check('規約: legal.js の変更は、プライバシーポリシーの新版の切り替え(VITE_PRIVACY_NEXT)だけ。利用規約の版・表示の日付は変えない', legalDiff.every((l) => l === "-export const PRIVACY_VERSION = '2026-12-07-3'" || /PRIVACY_NEXT_ENABLED|NEXT_PRIVACY_VERSION|^\+\s*\/\//.test(l)) && read('src/lib/legal.js').includes("export const TERMS_VERSION = '2026-12-07'"), legalDiff)
const legalDefault = execFileSync(process.execPath, ['-e', "import('./src/lib/legal.js').then((m) => console.log(m.PRIVACY_VERSION + '|' + m.TERMS_VERSION))"], { encoding: 'utf8', env: { ...process.env, VITE_PRIVACY_NEXT: '' } }).trim()
check('規約: 既定のビルド(VITE_PRIVACY_NEXT 未設定)の版は 2026-12-07 / 2026-12-07-3 のまま(再同意を求めない)', legalDefault === '2026-12-07-3|2026-12-07', legalDefault)
const app = read('src/App.jsx')
check('プライバシーポリシーの新版: VITE_PRIVACY_NEXT=enabled のビルドだけで読み込む(ビルド時の値を直接比べ、未設定のビルドには本文を含めない)', app.includes("const PRIVACY_NEXT_BUILD = import.meta.env.VITE_PRIVACY_NEXT === 'enabled'") && /PrivacyPolicyNext = PRIVACY_NEXT_BUILD \? lazy\(/.test(app) && !/^import .*PrivacyPolicyNext/m.test(app))
check('プライバシーポリシーの新版: 版 2026-12-10-1・施行日 2026年12月10日 に確定(運営者の決定 2026-12-10)', read('src/lib/legalNext.js').includes("export const NEXT_PRIVACY_VERSION = '2026-12-10-1'") && read('src/lib/legalNext.js').includes("export const NEXT_PRIVACY_EFFECTIVE_LABEL = '2026年12月10日'"))
check('決済・有料の文書: 変更していない(api・課金の画面・有料の文書の公開設定)', changed(['api', 'src/lib/billing.js', 'src/components/billing', 'src/routes/Billing.jsx', 'src/lib/featureFlags.js']).length === 0, changed(['api', 'src/lib/billing.js', 'src/components/billing', 'src/routes/Billing.jsx', 'src/lib/featureFlags.js']))
check('いいね: 本番の既定では無効(VITE_ANNOUNCEMENT_LIKES=enabled のときだけ有効)', read('src/lib/featureFlags.js').includes("ANNOUNCEMENT_LIKES_ENABLED = import.meta.env.VITE_ANNOUNCEMENT_LIKES === 'enabled'"))
const pwa = ['vite.config.js', 'src/main.jsx', 'src/lib/swUpdate.js', 'src/components/UpdatePrompt.jsx', 'public/version.json']
check('PWA: Service Worker・更新の画面・version.json は main から変更なし', changed(pwa).length === 0, changed(pwa))
const pkg = JSON.parse(read('package.json'))
const pkgMain = JSON.parse(git('show', `${MAIN}:package.json`))
check('依存関係: dependencies・devDependencies を変更していない', JSON.stringify(pkg.dependencies) === JSON.stringify(pkgMain.dependencies) && JSON.stringify(pkg.devDependencies) === JSON.stringify(pkgMain.devDependencies))
check('バージョン: 23.4.1・package-lock と一致(main は 23.4.0)', pkg.version === '23.4.1' && JSON.parse(read('package-lock.json')).version === '23.4.1' && pkgMain.version === '23.4.0')
check('横方向のスクロール: 共有のカレンダーはタッチ操作をカレンダーの中だけで扱う(アプリ全体の touch-action を変えない)', read('src/components/schedule/ShareCalendar.jsx').includes('touch-pan-y') && changed(['src/index.css', 'src/components/PullToRefresh.jsx']).length === 0)
check('共有URL: 本番では正規のURL(basketball-stats-mu.vercel.app)を使う', read('src/lib/scheduleShare.js').includes('CANONICAL_ORIGIN') && read('src/lib/announcementShare.js').includes("CANONICAL_ORIGIN = 'https://basketball-stats-mu.vercel.app'"))
check('共有シート: メッセージの編集欄・共有内容のチップを削除', !/<textarea/.test(read('src/components/schedule/ScheduleShareSheet.jsx')) && !/SHARE_KINDS/.test(read('src/components/schedule/ScheduleShareSheet.jsx')))

for (const r of results) console.log(r)
const fails = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL: ${results.length - fails}/${results.length} PASS`)
process.exit(fails ? 1 : 0)
