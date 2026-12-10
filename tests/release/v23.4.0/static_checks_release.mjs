// 正式リリース(feature/practice-schedule → main、v23.4.0 候補)の静的な確認。
//   実行: node tests/release/v23.4.0/static_checks_release.mjs [main の参照(既定: origin/main)]
//   v23.4.0(リリース済み。main 51363ff)のリリース前の確認。比較の対象は v23.4.0 の前の main(v23.3.3 = 06365c7)。
//   v23.4.0 より後のブランチでは前提(main が v23.3.3・Migration は 046 まで・規約の本文が main と同じ等)が成り立たないため、
//   package.json の version が 23.4.0 でないときは「対象外」と表示して終了する。v23.4.1 の確認は tests/release/v23.4.1/static_checks_release.mjs
//   事前周知(v23.3.3)用の確認は tests/announcements/static_checks_notice.mjs(main と b7cf3f9 の差分の確認。このブランチでは使わない)。
//
//   確認すること: Migration 036〜045 の不変性(本番適用済みの内容)/ Migration 046 は存在するが、いいねは既定で無効 /
//   共有機能(正規URL・キャンセル・OGP)/ 規約の版数と本文の整合性・公開済みの版別文書を上書きしていない・施行日の表示 /
//   再同意の処理 / 既存の画面(ルート)の維持 / PWA の更新方式の維持 / 決済が無効のまま / 依存関係 / 記事 / 自動削除の運用SQL
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..')
const MAIN = process.argv[2] ?? 'origin/main'
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
// git grep は一致がないと終了コード 1 になるため、その場合は空文字を返す
const grep = (...a) => { try { return git('grep', ...a) } catch (e) { if (e.status === 1) return ''; throw e } }
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const exists = (p) => fs.existsSync(path.join(ROOT, p))
if (JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version !== '23.4.0') {
  console.log('対象外: v23.4.0 のリリース前の確認(リリース済み)。v23.4.1 の確認は node tests/release/v23.4.1/static_checks_release.mjs')
  process.exit(0)
}
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 500)}`}`)
const sha256 = (p) => createHash('sha256').update(fs.readFileSync(path.join(ROOT, p))).digest('hex')

try {
  // ===== 1. Migration =====
  // 本番に適用済み(2026-12-07〜08、運営者が SQL Editor で実行)の 036〜045。内容(SHA-256)と、最後に変更したコミット以降に変更がないこと
  const APPLIED = [
    ['036_practice_schedule.sql', '3c95610ea01d8697357f19800dc7d3c653565f124a8e9371127ed0bccba6fbe1', '99ecfa5'],
    ['037_paid_features.sql', 'f14221510f0b807c4e842686e91e56786af03ce22bdc7e835cbfac6ef8dee0fc', 'ef57b4b'],
    ['038_schedule_retention.sql', '4d81c28dcb147c800f7ad0ed3c626977c6168653771774b3af4360f701a6aa26', '1db33e3'],
    ['039_schedule_share.sql', '83fa30274f151891bee17874e167cd22ade976de7ac9264bbabd99f93333957a', '423c99a'],
    ['040_practice_sessions.sql', '3a6550b96415d6e91afc9c593ee52d8b6f08feae109d396e8f839e0d861e7bfe', 'b9b89a8'],
    ['041_tournament_schedule_attendance.sql', '16866805f3468b42f4a6c79703590c061cb0b74ee1762b71483b152ed84e07fa', 'd6969e7'],
    ['042_pro_unlock_requests.sql', '3897feb2d083afea8e3f34392c3e48006a28db578863ee60a5db5b9e6392a54d', 'd6969e7'],
    ['043_attendance_notes.sql', '81d28da5e6877b49788c270bb5be01251f95021ef18dc6f3c809d4e750a4760a', 'a7a6dc2'],
    ['044_log_tables_least_privilege.sql', '41428943485297c5f4c53affb00a430c778d3af638a3b6843d3dc63afddead4b', '2e56149'],
    ['045_log_insert_masking.sql', '7942a9f5a40147a7172cebcf43cc35672f61f92cf29591e4bbb3d3e949dfce0a', '894183e'],
  ]
  const changedHash = APPLIED.filter(([f, h]) => sha256(`supabase/migrations/${f}`) !== h).map(([f]) => f)
  check('Migration 036〜045: 本番適用済みの内容(SHA-256)から変更していない', changedHash.length === 0, changedHash)
  const changedSince = APPLIED.filter(([f, , c]) => git('diff', '--name-only', c, '--', `supabase/migrations/${f}`).trim() !== '').map(([f]) => f)
  check('Migration 036〜045: 最後に変更したコミット以降、作業ツリーを含めて変更がない', changedSince.length === 0, changedSince)
  const migs = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => /^\d{3}_/.test(f))
  const after045 = migs.filter((f) => Number(f.slice(0, 3)) > 45)
  check('Migration: 045 より後は 046_announcement_likes.sql だけ(正式リリースで新しい Migration を追加しない)', JSON.stringify(after045) === '["046_announcement_likes.sql"]', after045)
  check('Migration: 035 以前は main と同じ', migs.filter((f) => Number(f.slice(0, 3)) <= 35).every((f) => git('diff', '--name-only', MAIN, '--', `supabase/migrations/${f}`).trim() === ''))

  // ===== 2. いいね(Migration 046)は無効 =====
  const flags = read('src/lib/featureFlags.js')
  check('いいね: 既定で無効(VITE_ANNOUNCEMENT_LIKES=enabled のビルドだけ有効)', /export const ANNOUNCEMENT_LIKES_ENABLED = import\.meta\.env\.VITE_ANNOUNCEMENT_LIKES === 'enabled'/.test(flags))
  const envFiles = git('ls-files').split('\n').filter((f) => /(^|\/)\.env/.test(f) || f === 'vercel.json')
  check('いいね: リポジトリの .env・vercel.json で有効にしていない', envFiles.every((f) => !read(f).includes('VITE_ANNOUNCEMENT_LIKES')), envFiles)
  const likesLib = read('src/lib/announcementLikes.js')
  const fnBodies = [...likesLib.matchAll(/export async function (\w+)\([^)]*\) \{\n([^\n]*)/g)].map((m) => [m[1], m[2]])
  check('いいね: RPC を呼ぶ関数はすべて、最初に無効の判定をして RPC を呼ばない', fnBodies.length === 4 && fnBodies.every(([, first]) => first.includes('!ANNOUNCEMENT_LIKES_ENABLED')), fnBodies)
  // 画面: 取得(一覧・詳細で共通の lib/announcementLikeStore.js)・ハート(AnnouncementLikeButton)・一覧のカードは、すべて無効の判定で止める
  const store = read('src/lib/announcementLikeStore.js')
  const likeButton = read('src/components/announcements/AnnouncementLikeButton.jsx')
  const listPage = read('src/routes/Announcements.jsx')
  check('いいね: 画面は無効のとき取得しない・ハートを表示しない(一覧・詳細とも)',
    /export async function loadAnnouncementLikes\(ids\) \{\n  if \(!ANNOUNCEMENT_LIKES_ENABLED/.test(store) &&
    /export async function toggleAnnouncementLike\(id\) \{\n[^\n]*\n  if \(!ANNOUNCEMENT_LIKES_ENABLED/.test(store) &&
    /if \(!ANNOUNCEMENT_LIKES_ENABLED \|\| !key\) return/.test(store) &&
    /if \(!ANNOUNCEMENT_LIKES_ENABLED \|\| \(like\.status/.test(likeButton) &&
    /useLoadAnnouncementLikes\(ANNOUNCEMENT_LIKES_ENABLED \?/.test(listPage) && /\{ANNOUNCEMENT_LIKES_ENABLED && \(\n\s*<AnnouncementLikeButton/.test(listPage))
  check('いいね: いいねの RPC を呼ぶのは announcementLikes.js だけ', grep('-l', '_announcement_like', '--', 'src').trim() === 'src/lib/announcementLikes.js')

  // ===== 3. 共有 =====
  const share = read('src/lib/announcementShare.js')
  check('共有: URL は本番の正規のURL + 記事ID(現在のURL・クエリを使わない)', share.includes("CANONICAL_ORIGIN = 'https://basketball-stats-mu.vercel.app'") && share.includes('`${CANONICAL_ORIGIN}/announcements/${encodeURIComponent(announcementId)}`') && !/location|search|hash/.test(share.replace(/\/\/.*$/gm, '')))
  check('共有: キャンセル(AbortError)はエラーにしない・非対応はコピー', share.includes("err?.name === 'AbortError'") && share.includes("return 'cancelled'") && share.includes('copyText(url)'))
  const plugin = read('vite-plugins/announcements.js')
  check('OGP: 記事ごとの HTML は公開済みの本番用の記事だけ(下書き・テスト記事・公開前を除く)', /it\.status === 'draft' \|\| !path\.resolve\(root, it\.source\)\.startsWith\(contentRoot\) \|\| !\(it\.publishedTime <= now\)/.test(plugin))
  check('OGP: vercel.json は main から変更なし(書き換え・ヘッダー・robots の設定を維持)', git('diff', '--name-only', MAIN, '--', 'vercel.json', 'public/robots.txt').trim() === '')
  check('OGP: 記事の OGP 画像(カバー画像と同じ名前の JPEG)がある', exists('public/announcements/2026-12-08-update/cover.jpg'))

  // ===== 4. 規約 =====
  const legal = read('src/lib/legal.js')
  const revised = read('src/lib/legalRevised.js')
  check("規約の版数(再同意の対象): 利用規約 2026-12-07・プライバシーポリシー 2026-12-07-3", legal.includes("export const TERMS_VERSION = '2026-12-07'") && legal.includes("export const PRIVACY_VERSION = '2026-12-07-3'"))
  check('規約の版数: 版ごとのURLの版数(施行する版)が再同意の対象の版数と一致・事前にお知らせした版は 2026-12-07-2', revised.includes("REVISED_TERMS_VERSION = '2026-12-07'") && revised.includes("REVISED_PRIVACY_VERSION = '2026-12-07-3'") && revised.includes("ANNOUNCED_PRIVACY_VERSION = '2026-12-07-2'"))
  check('規約の版数: 最終更新日はプライバシーポリシー 2026年12月8日(2026-12-07-3 の更新日)・利用規約 2026年12月7日', legal.includes("export const PRIVACY_UPDATED_LABEL = '2026年12月8日'") && legal.includes("export const TERMS_UPDATED_LABEL = '2026年12月7日'"))
  // 本文(最初の Section から最後まで)を比べる。表示の枠(見出し・案内)は除く
  const body = (src) => src.slice(src.indexOf('<Section'), src.lastIndexOf('</Section>')).replace(/\s+/g, ' ')
  const tBody = body(read('src/routes/Terms.jsx')), tRev = body(read('src/routes/TermsRevised.jsx'))
  const pBody = body(read('src/routes/PrivacyPolicy.jsx')), pRev = body(read('src/routes/PrivacyPolicyRevised.jsx')), pAnn = body(read('src/routes/PrivacyPolicyAnnounced.jsx'))
  check('規約の本文: /terms と /terms/2026-12-07 の本文が同じ', tBody === tRev && tBody.length > 3000, { a: tBody.length, b: tRev.length })
  check('規約の本文: /privacy-policy と /privacy-policy/2026-12-07-3 の本文が同じ', pBody === pRev && pBody.length > 3000, { a: pBody.length, b: pRev.length })
  check('規約の本文: 2026-12-07-3 は決済(有料機能の契約者の情報・Stripe)の記載と「確定前の案」の注記を含まない', !/Stripe|決済|有料機能の契約|確定前/.test(read('src/routes/PrivacyPolicy.jsx')) && !/Stripe|決済|有料機能の契約|確定前/.test(read('src/routes/PrivacyPolicyRevised.jsx')))
  check('規約の本文: 2026-12-07-3 はいいね機能の情報の取得を追加していない', !/いいね/.test(read('src/routes/PrivacyPolicy.jsx')))
  const pubT = body(git('show', `${MAIN}:src/routes/TermsRevised.jsx`)), pubP = body(git('show', `${MAIN}:src/routes/PrivacyPolicyRevised.jsx`))
  check('規約の本文: 公開済みの版別文書(本番 main の /terms/2026-12-07)を上書きしていない', tRev === pubT)
  check('規約の本文: 公開済みの版別文書(本番 main の /privacy-policy/2026-12-07-2)を上書きしていない(PrivacyPolicyAnnounced.jsx の本文が main と同じ)', pAnn === pubP && pAnn.length > 3000)
  check('規約: /privacy-policy/2026-12-07-2 のURLを維持(App.jsx のルート)・施行されていない版である旨と施行した版へのリンクを表示', read('src/App.jsx').includes('<Route path={ANNOUNCED_PRIVACY_PATH} element={<LazyPage component={PrivacyPolicyAnnounced} />} />') && revised.includes('ANNOUNCED_PRIVACY_PATH = `/privacy-policy/${ANNOUNCED_PRIVACY_VERSION}`') && /superseded \/>/.test(read('src/routes/PrivacyPolicyAnnounced.jsx')) && read('src/components/legal/RevisedLegalNotice.jsx').includes('to={REVISED_PRIVACY_PATH}'))
  check('施行日: 最終更新日と施行日を区別して表示(施行日 2026年12月9日)', legal.includes("export const LEGAL_EFFECTIVE_LABEL = '2026年12月9日'") && /最終更新日: \{TERMS_UPDATED_LABEL\} ・ 施行日: \{LEGAL_EFFECTIVE_LABEL\}/.test(read('src/routes/Terms.jsx')) && /最終更新日: \{PRIVACY_UPDATED_LABEL\} ・ 施行日: \{LEGAL_EFFECTIVE_LABEL\}/.test(read('src/routes/PrivacyPolicy.jsx')))
  const notice = read('src/components/legal/RevisedLegalNotice.jsx') + revised + read('src/routes/TermsRevised.jsx') + read('src/routes/PrivacyPolicyRevised.jsx') + read('src/routes/PrivacyPolicyAnnounced.jsx')
  const noticeCode = notice.replace(/\/\/.*$/gm, '')
  check('版ごとのページ: 正式リリース後に「適用前」の案内が残らない', !/アップデート実施後から適用|予定しているアップデート|実施前までは|適用開始:/.test(noticeCode) && revised.includes('REVISED_EFFECTIVE_LABEL = LEGAL_EFFECTIVE_LABEL'))
  // 2026-12-07-3 は採用候補として組み込んだ(施行は運営者の承認後の正式リリース)。記事のテンプレートも同じ版に合わせる
  const tpl = read('docs/release/2026-12-08-update.post-release.md')
  check('記事(正式リリース後のテンプレート): リンクは施行する版(/privacy-policy/2026-12-07-3)と事前にお知らせした版・比較表に決済の行がない', tpl.includes('"url": "/privacy-policy/2026-12-07-3"') && tpl.includes('](/privacy-policy/2026-12-07-3)') && tpl.includes('](/privacy-policy/2026-12-07-2)') && !/Stripe|有料機能の契約者の情報|契約管理・決済/.test(tpl.split('\n').filter((l) => l.startsWith('|')).join('\n')) && !/Stripe/.test(tpl))

  // ===== 5. 再同意 =====
  const gate = read('src/components/legal/ReconsentGate.jsx')
  const exempt = read('src/lib/reconsentExempt.js')
  check('再同意: 同意の判定は現在の版数(hasCurrentConsent)のまま', gate.includes('hasCurrentConsent(userId)') && /termsVersion === TERMS_VERSION && main\.privacyVersion === PRIVACY_VERSION/.test(read('src/lib/consent.js')))
  check('再同意: 除外は文書・お問い合わせ・運用元・オンボーディング・招待URL・お知らせ・版ごとの規約だけ', exempt.includes("const EXEMPT = ['/terms', '/privacy-policy', '/contact', '/operator', '/onboarding']") && exempt.includes("const EXEMPT_PREFIXES = ['/t/', '/announcements', '/terms/', '/privacy-policy/']"))
  check('再同意: チームに所属している利用者に出す(App.jsx)', /\{activeTeam && <ReconsentGate userId=\{session\?\.user\?\.id\} \/>\}/.test(read('src/App.jsx')))

  // ===== 6. 既存の画面 =====
  const routes = (src) => [...src.matchAll(/path="([^"]+)"/g)].map((m) => m[1])
  const mainRoutes = routes(git('show', `${MAIN}:src/App.jsx`)), featRoutes = routes(read('src/App.jsx'))
  const missing = mainRoutes.filter((r) => !featRoutes.includes(r))
  check('既存の画面: main のルートをすべて維持', missing.length === 0 && mainRoutes.length >= 15, missing)
  check('既存の画面: お知らせ・版ごとの規約のルートはチームへの所属が不要な位置', /<Route path="\/announcements\/:id"[\s\S]*?\{activeTeam && \(/.test(read('src/App.jsx')))

  // ===== 7. PWA =====
  const pwaFiles = ['src/main.jsx', 'src/lib/swUpdate.js', 'src/components/UpdatePrompt.jsx', 'public/version.json']
  check('PWA: Service Worker・更新の画面・version.json は main から変更なし', pwaFiles.every((f) => git('diff', '--name-only', MAIN, '--', f).trim() === ''), pwaFiles.filter((f) => git('diff', '--name-only', MAIN, '--', f).trim() !== ''))
  const vite = read('vite.config.js'), viteMain = git('show', `${MAIN}:vite.config.js`)
  const pwaBlock = (s) => s.slice(s.indexOf('VitePWA({'), s.indexOf('manifest:'))
  check('PWA: registerType prompt・clientsClaim・Workbox の設定は main と同じ(強制更新なし)', pwaBlock(vite) === pwaBlock(viteMain) && vite.includes("registerType: 'prompt'") && !/skipWaiting\s*:\s*true/.test(vite))

  // ===== 8. 決済は無効 =====
  check('決済: 有料機能利用規約・プライバシーポリシーの有料機能の記載は確定前(final = false)', /PAID_TERMS_STATUS = \{ final: false \}/.test(legal) && /PRIVACY_PAID_SECTION_STATUS = \{ final: false \}/.test(legal))
  const readiness = read('api/_lib/billing-readiness.js')
  check('決済: サーバーは規約が確定するまで新規の受付を拒否する(billing-readiness)', readiness.includes('PAID_TERMS_STATUS.final === true') && readiness.includes('PRIVACY_PAID_SECTION_STATUS.final === true'))
  check('未確定の文書: 有料機能利用規約・特定商取引法に基づく表記は既定で非公開(フラグ・ルート・メニュー・リンク)', /export const PAID_LEGAL_DOCS_PUBLIC = import\.meta\.env\.VITE_PAID_LEGAL_DOCS === 'public'/.test(read('src/lib/featureFlags.js'))
    && read('src/App.jsx').includes("const PAID_LEGAL_DOCS_PUBLIC_BUILD = import.meta.env.VITE_PAID_LEGAL_DOCS === 'public'") && !/^import \{ (PaidTerms|Tokushoho) \}/m.test(read('src/App.jsx'))
    && read('src/components/HamburgerMenu.jsx').includes('{PAID_LEGAL_DOCS_PUBLIC && <MenuLink icon={Info} label="特定商取引法に基づく表記"') && read('src/routes/Billing.jsx').includes('{PAID_LEGAL_DOCS_PUBLIC && <Link to="/legal/paid-terms"'))
  check('未確定の文書: 文書の原本(src/routes/legal/)は開発資料として残す', exists('src/routes/legal/PaidTerms.jsx') && exists('src/routes/legal/Tokushoho.jsx'))
  check('未確定の文書: リポジトリの .env・vercel.json で公開にしていない', envFiles.every((f) => !read(f).includes('VITE_PAID_LEGAL_DOCS')))
  const leaked = grep('-nE', '(sk|rk)_(live|test)_[0-9A-Za-z]{10,}|whsec_[0-9A-Za-z]{10,}', '--', '.', ':!tests', ':!docs').trim()
  check('決済: Stripe の秘密鍵・Webhook の署名鍵をリポジトリに含めない', leaked === '', leaked)

  // ===== 9. 依存関係・バージョン =====
  const pkg = JSON.parse(read('package.json')), pkgMain = JSON.parse(git('show', `${MAIN}:package.json`))
  check('バージョン: 23.4.x(23.4.0 の正式リリース以降)・package-lock と一致', /^23\.4\.\d+$/.test(pkg.version) && JSON.parse(read('package-lock.json')).version === pkg.version)
  check('依存関係: dependencies は main と同じ(無関係なライブラリ更新なし)', JSON.stringify(pkg.dependencies) === JSON.stringify(pkgMain.dependencies))
  const devDiff = Object.keys({ ...pkg.devDependencies, ...pkgMain.devDependencies }).filter((k) => pkg.devDependencies?.[k] !== pkgMain.devDependencies?.[k])
  check('依存関係: devDependencies の差はテスト用の playwright-core だけ', JSON.stringify(devDiff) === '["playwright-core"]', devDiff)

  // ===== 10. 記事 =====
  const md = read('src/content/announcements/2026-12-08-update.md')
  const prose = md.split('\n').filter((l) => !l.startsWith('|')).join('\n')
  check('記事: 本文に特定のメッセージサービス名がない', !/LINE|Instagram|Facebook|Slack|Discord|Twitter|WhatsApp|Messenger/.test(prose))
  check('記事: 正式リリース後の文面(テンプレート)と反映スクリプトがある', exists('docs/release/2026-12-08-update.post-release.md') && exists('scripts/finalize-release-announcement.mjs'))

  // ===== 11. 自動削除の運用SQL =====
  const rfiles = ['R01_applied_status_final.sql', 'R04_function_privilege_cron_status.sql', 'R05_expired_counts_readonly.sql', 'R06_dry_run.sql', 'R07_integrity_snapshot.sql', 'R08a_pre_enable_guard.sql', 'R09_post_enable_check.sql']
  check('自動削除: 運用SQL(R01・R04〜R07・R08a・R09)がある', rfiles.every((f) => exists(`supabase/ops/retention/${f}`)))
  const readOnly = rfiles.filter((f) => f !== 'R09_post_enable_check.sql').concat(['R09_post_enable_check.sql']).every((f) => !/\b(delete|update|insert|truncate|drop|alter|create|grant|revoke)\b|cron\.schedule|purge_expired_schedule_data\(\s*\)/i.test(read(`supabase/ops/retention/${f}`).replace(/--.*$/gm, '').replace(/'[^']*'/g, "''")))
  check('自動削除: 確認・dry_run の SQL は読み取りのみ(削除・変更・ジョブの登録・削除関数の実行をしない)', readOnly)
  check('自動削除: Migration・アプリに自動削除ジョブの登録がない(有効化は運用SQLだけ)', grep('-lE', 'cron\\.schedule', '--', 'supabase/migrations', 'src', 'api').trim() === '')
} catch (e) {
  check('テストが最後まで実行できる', false, String(e?.stack ?? e).slice(0, 500))
}
for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL: ${results.length - fail}/${results.length} PASS`)
process.exit(fail ? 1 : 0)
