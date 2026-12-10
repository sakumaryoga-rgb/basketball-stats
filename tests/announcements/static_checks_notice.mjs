// お知らせ機能(feature/legal-change-notice)の静的な確認(main との差分・変更してはいけないファイル・改定後の規約の文面・記事の内容)
//   【事前周知(v23.3.3)用】main(06365c7)と b7cf3f9 の差分・v23.3.3 の変更範囲を確かめる。正式リリース用のブランチ(feature/practice-schedule)では
//   規約・Migration・画面がすべて変わっているため対象外(実行すると「対象外」と表示して終了する)。正式リリースの確認は tests/release/v23.4.0/static_checks_release.mjs
//   実行: node tests/announcements/static_checks_notice.mjs [比較元(既定: origin/main)] [改定後の規約の基準(既定: origin/feature/practice-schedule)]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const BASE = process.argv[2] ?? 'origin/main'
const FEATURE = process.argv[3] ?? 'origin/feature/practice-schedule'
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
const results = []
if (fs.readFileSync(path.join(ROOT, 'src/lib/legal.js'), 'utf8').includes("export const TERMS_VERSION = '2026-12-07'")) {
  console.log('対象外: このブランチは正式リリース用(規約の版数 2026-12-07)。事前周知(v23.3.3)用の確認は main で実行する。正式リリースの確認は tests/release/v23.4.0/static_checks_release.mjs')
  process.exit(0)
}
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
  /^src\/components\/legal\/RevisedLegalNotice\.jsx$/,
  /^src\/lib\/(announcements|announcementSchema|announcementReadState|legalRevised|logPath)\.js$/,
  /^src\/routes\/(Announcements|AnnouncementDetail|TermsRevised|PrivacyPolicyRevised)\.jsx$/,
  /^src\/content\/announcements\/[a-z0-9-]+\.md$/,
  /^src\/content\/announcements\/README\.md$/,
  /^public\/announcements\/.+$/,
  /^tests\/announcements\/.+$/,
  /^docs\/announcements\.md$/,
]
const unexpected = changed.filter((f) => !ALLOWED.some((re) => re.test(f)))
check('変更したファイルは、お知らせ機能・改定後の規約のページに必要なものだけ', unexpected.length === 0, unexpected)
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

// package.json: 依存関係の追加(react-markdown・remark-gfm)だけ。バージョンはリリースする 23.3.3
{
  const before = JSON.parse(git('show', `${BASE}:package.json`))
  const after = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const added = Object.keys(after.dependencies).filter((k) => !(k in before.dependencies))
  const changedDeps = Object.keys(before.dependencies).filter((k) => before.dependencies[k] !== after.dependencies[k])
  check('package.json: 追加した依存関係は react-markdown・remark-gfm だけ', JSON.stringify(added.sort()) === '["react-markdown","remark-gfm"]' && changedDeps.length === 0, { added, changedDeps })
  check('package.json: devDependencies・scripts は変更なし', JSON.stringify(before.devDependencies) === JSON.stringify(after.devDependencies) && JSON.stringify(before.scripts) === JSON.stringify(after.scripts))
  // リリースするバージョン。リリース前(main が 23.3.2)・リリース後(main が 23.3.3)のどちらで実行しても正しく判定する
  const RELEASE_VERSION = '23.3.3'
  const PREVIOUS_VERSION = '23.3.2'
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'))
  check(`package.json: バージョンは ${RELEASE_VERSION}(main が ${PREVIOUS_VERSION} または ${RELEASE_VERSION})`, after.version === RELEASE_VERSION && [PREVIOUS_VERSION, RELEASE_VERSION].includes(before.version), { before: before.version, after: after.version })
  check('package-lock.json: バージョンが package.json と一致', lock.version === after.version && lock.packages?.['']?.version === after.version, { lock: lock.version, root: lock.packages?.['']?.version })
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
  const files = changed.filter((f) => /^src\/(lib\/(announcement|legalRevised)|routes\/(Announcement|TermsRevised|PrivacyPolicyRevised)|components\/(announcements|legal))/.test(f))
  // コメントを除いたソース(説明の文中の語に反応しないように)
  const code = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
  const touching = files.filter((f) => /supabase|fetch\(|XMLHttpRequest|user_consents|page_views|client_errors/.test(code(f)))
  check('新しい画面・処理は Supabase・通信を使わない(本番DBへのアクセスなし)', touching.length === 0 && files.length >= 9, { touching, files })
  const consentTouch = files.filter((f) => /sessionStorage|viewedTermsVersion|viewedPrivacyVersion|termsAndPrivacyConsent|\bTERMS_VERSION|\bPRIVACY_VERSION|@\/lib\/legal'/.test(code(f)))
  check('改定後の規約のページ・お知らせは同意の判定(sessionStorage の確認済みの印・同意の保存・現行の版数)に触れない', consentTouch.length === 0, consentTouch)
  const html = files.filter((f) => /dangerouslySetInnerHTML|rehype-raw|innerHTML|allowDangerousHtml/.test(code(f)))
  check('HTML をそのまま差し込む処理(dangerouslySetInnerHTML・rehype-raw)を使わない', html.length === 0, html)
}

// 改定後の規約のページの文面が、feature/practice-schedule のレビュー済みの文面と同じ(表示の枠・案内の部分を除く)
for (const [upcoming, original] of [['src/routes/TermsRevised.jsx', 'src/routes/Terms.jsx'], ['src/routes/PrivacyPolicyRevised.jsx', 'src/routes/PrivacyPolicy.jsx']]) {
  const body = (s) => s.slice(s.indexOf('<Section title="'), s.lastIndexOf('</div>'))
  const a = body(fs.readFileSync(path.join(ROOT, upcoming), 'utf8'))
  const b = body(git('show', `${FEATURE}:${original}`))
  check(`改定後の規約のページの本文が ${FEATURE} の ${original} と同じ`, a === b && a.length > 3000, { a: a.length, b: b.length })
}
for (const f of ['src/routes/Terms.jsx', 'src/routes/PrivacyPolicy.jsx', 'src/lib/legal.js']) check(`現行の ${f} は main のまま(改定後のページとは別)`, git('show', `${BASE}:${f}`) === fs.readFileSync(path.join(ROOT, f), 'utf8'))
{
  const all = changed.filter((f) => fs.existsSync(path.join(ROOT, f)) && /\.(jsx?|md|mjs)$/.test(f) && !f.startsWith('tests/'))
  const left = all.filter((f) => /予告版|\/terms\/upcoming|\/privacy-policy\/upcoming|legalUpcoming|Upcoming/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')))
  check('「予告版」の表記・/terms/upcoming などの旧URL・旧ファイル名が残っていない(テスト以外)', left.length === 0, left)
  const revised = fs.readFileSync(path.join(ROOT, 'src/lib/legalRevised.js'), 'utf8')
  check('改定後の規約のURLは版ごと(/terms/2026-12-07・/privacy-policy/2026-12-07-2)', revised.includes("REVISED_TERMS_VERSION = '2026-12-07'") && revised.includes("REVISED_PRIVACY_VERSION = '2026-12-07-2'") && revised.includes('`/terms/${REVISED_TERMS_VERSION}`') && revised.includes('`/privacy-policy/${REVISED_PRIVACY_VERSION}`'))
  const legalFeature = git('show', `${FEATURE}:src/lib/legal.js`)
  check('改定後の規約の版数が feature/practice-schedule の版数と一致', legalFeature.includes("TERMS_VERSION = '2026-12-07'") && legalFeature.includes("PRIVACY_VERSION = '2026-12-07-2'"))
}

// 記事(プロ版リリースおよびアプリアップデートのお知らせ)
{
  const md = fs.readFileSync(path.join(ROOT, 'src/content/announcements/2026-12-08-update.md'), 'utf8')
  const body = md.slice(md.indexOf('\n---', 4) + 4)
  check('記事: 公開状態・UPDATE・タイトル', /status: "published"/.test(md) && /category: "UPDATE"/.test(md) && /title: "プロ版リリースおよびアプリアップデートのお知らせ"/.test(md))
  const H2 = ['アップデート実施日時', 'プロ版のリリースについて', '第一弾：スケジュール管理・出欠確認機能', '機能紹介のビジュアル', 'プロ版の先行利用・アップグレードリクエストについて', '今後の機能拡張予定', 'セキュリティの強化', '利用規約・プライバシーポリシーの改定', 'ご利用料金について']
  const h2 = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1])
  check('記事: 見出し(h2)が指定の順番', JSON.stringify(h2) === JSON.stringify(H2), h2)
  check('記事: h1 を本文に使わない(見出しの階層)', !/^# /m.test(body))

  // 日時(現行は12/8 23:59まで・新は12/9 0:00から。曖昧な表現なし)
  check('日時: 現行バージョンは2026年12月8日23:59まで・新バージョンは2026年12月9日0:00から', body.includes('| 現行バージョン | 2026年12月8日23:59まで |') && body.includes('| 新バージョン | 2026年12月9日0:00から |'))
  check('日時: 「本日夜」「今夜」「本日中」などの曖昧な表現がない', !/本日夜|今夜|本日中|夜に|深夜|近日/.test(md))
  const dates = [...body.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})日(\d{1,2}:\d{2})?/g)].map((m) => m[0])
  check('日時: 記載した日付は 12/8 23:59 と 12/9 0:00 だけ', dates.length >= 4 && dates.every((d) => ['2026年12月8日23:59', '2026年12月9日0:00'].includes(d)), dates)
  check('日時: アップデートが遅れた場合は実施まで現行の規約が適用されることを記載', body.includes('アップデートの実施が遅れる場合は、実際にアップデートを実施するまで現行の利用規約およびプライバシーポリシーが適用されます'))
  const SENTENCE = '改定後の利用規約およびプライバシーポリシーは、2026年12月9日0:00に予定しているアップデートの実施後から適用されます。アップデート実施前までは、現行の利用規約およびプライバシーポリシーが適用されます。'
  check('規約: 指定の文言をそのまま記載', body.includes(SENTENCE))
  check('規約: 改定後のページの案内にも同じ文言', fs.readFileSync(path.join(ROOT, 'src/lib/legalRevised.js'), 'utf8').includes(SENTENCE))
  check('規約: アップデート後に改定後の規約への同意が必要になることを記載', body.includes('アップデートの実施後、アプリを開いたときに、改定後の利用規約およびプライバシーポリシーへの同意をお願いします'))
  check('規約: 改定後の利用規約・プライバシーポリシー(版ごとのURL)へのリンク', body.includes('[改定後の利用規約](/terms/2026-12-07)') && body.includes('[改定後のプライバシーポリシー](/privacy-policy/2026-12-07-2)'))

  // プロ版の提供状況(誤認させない)
  check('プロ版: 一部のチームへの先行提供であることを記載', (body.match(/運営者が利用を許可した一部のチームに先行して提供/g) ?? []).length >= 2)
  check('プロ版: リクエストは契約・申し込みではなく、すぐに使えるものではないことを記載', body.includes('**契約やお申し込みではありません**') && body.includes('プロ版がすぐに使えるようになるものではありません'))
  check('プロ版: 料金・一般提供の時期は未定', body.includes('料金や一般提供の開始時期は決まっていません') && body.includes('プロ版の料金や一般提供の開始時期は、決まり次第お知らせします'))
  check('プロ版: 誰でも今すぐ使えるような表現がない', !/(すべての|全ての|どなたでも|誰でも)(チーム|方|利用者)?(が|で)?.{0,6}(プロ版|スケジュール).{0,10}(利用|使え)/.test(body) && !/今すぐ(プロ版|ご利用)/.test(body))
  check('料金: 課金なし・無料機能に新たな制限なし', body.includes('今回のアップデートで、料金の請求やお支払いが発生することはありません') && (body.match(/無料でご利用いただいている機能に新たな制限が加わることはありません/g) ?? []).length >= 2)
  check('料金: 価格・金額を記載していない', !/[¥￥]\s*\d|\d+\s*円|月額|年額/.test(md))
  const roadmap = body.slice(body.indexOf('## 今後の機能拡張予定'), body.indexOf('## セキュリティの強化'))
  check('今後の予定: 4項目(戦術・スタッツ分析・スコアシート出力・試合数)を予定として記載し、時期を約束しない', ['戦術機能', 'スタッツ分析', 'スコアシート出力', '試合数の無制限化'].every((w) => roadmap.includes(w)) && roadmap.includes('内容や提供時期は決まっていません') && !/\d{4}年|\d+月|春|夏|秋|冬|予定日/.test(roadmap.replace('今回のアップデート', '')), roadmap.length)
  check('今後の予定: スコアシート出力を「新機能」としていない(既存機能の統合・見直し)', roadmap.includes('すでにご利用いただいているスコアシートの出力機能') && !/スコアシート[^\n]*新(機能|しく追加)/.test(roadmap))
  const sec = body.slice(body.indexOf('## セキュリティの強化'), body.indexOf('## 利用規約・プライバシーポリシーの改定'))
  check('セキュリティ: テーブル名・関数名・内部の設定名を書かない', !/[a-z]+_[a-z_]+|RLS|SECURITY DEFINER|service_role|Supabase|PostgREST|Migration|\(\)/.test(sec), sec.match(/[a-z]+_[a-z_]+|RLS|Supabase/g))
  check('セキュリティ: 「リスクがなくなった」「完全に安全」などの断定がない', !/(リスク|危険|脆弱性)(が|は)(なくな|解消|ゼロ)|完全に安全|絶対に/.test(sec))

  // 機能の説明と実装(feature/practice-schedule)の対応
  const featureFiles = git('ls-tree', '-r', '--name-only', FEATURE, 'src').split('\n')
  const has = (f) => featureFiles.includes(f)
  const fsrc = (f) => git('show', `${FEATURE}:${f}`)
  check('実装: 練習の予定(日付・時間・場所)', has('src/components/practice/PracticeSessionCard.jsx') && /session_date[\s\S]*start_time[\s\S]*end_time[\s\S]*location/.test(fsrc('src/lib/scheduleApi.js') + fsrc('src/components/practice/PracticeSessionCard.jsx')))
  check('実装: 練習・公式戦・大会の出欠(参加・未定・不参加)', /'practice'/.test(fsrc('src/lib/scheduleApi.js')) && has('src/components/schedule/OfficialGameAttendance.jsx') && /tournament/.test(fsrc('src/lib/scheduleApi.js')) && /yes[\s\S]*maybe[\s\S]*no/.test(fsrc('src/lib/schedule.js')))
  check('実装: チーム全体の参加状況(時間帯ごとの人数)と、その日に練習を作成', has('src/components/schedule/WeekGrid.jsx') && fsrc('src/components/schedule/WeekGrid.jsx').length > 0 && git('grep', '-c', 'この日に練習を作成', FEATURE, '--', 'src').trim().length > 0)
  check('実装: 予定の共有リンク(期間・内容・回答期限の設定、無効化)', has('src/components/schedule/ScheduleShareSheet.jsx') && /validateShare\(\{ start, end, kinds, deadline \}/.test(fsrc('src/lib/scheduleShare.js')) && /発行済みのリンク/.test(git('grep', '-h', '発行済みのリンク', FEATURE, '--', 'src')))
  const featureSec = body.slice(body.indexOf('## 第一弾'), body.indexOf('## 機能紹介のビジュアル'))
  check('実装: 出欠のメモは練習・大会だけ(公式戦は対象外)', /export function noteAllowed\(event\) \{\s*return event\?\.kind === 'practice' \|\| event\?\.kind === 'tournament'/.test(fsrc('src/lib/schedule.js')) && featureSec.includes('練習と大会の出欠の回答には') && !/公式戦[^\n。]*メモ/.test(featureSec))
  check('実装: 開放リクエストは1チーム1回・契約にならない(プロ版の画面の文言と一致)', /1チームにつき1回/.test(fsrc('src/components/pro/ProRequestPanel.jsx')) && /契約・お支払いは発生せず/.test(fsrc('src/components/pro/ProRequestPanel.jsx')) && /to="\/pro"/.test(fsrc('src/routes/TeamSettings.jsx')))
  check('実装: スコアシートの出力は既存の機能(main にある)', git('ls-tree', '-r', '--name-only', BASE, 'src/routes').includes('ScoreSheet.jsx'))

  // 新旧比較表: 表に載せた条項は実際に変わっていて、変わった条項はすべて表に載っている
  const sections = (src) => {
    const out = {}
    const re = /<Section title="([^"]+)">([\s\S]*?)<\/Section>/g
    let m
    while ((m = re.exec(src))) out[m[1]] = m[2].replace(/\s+/g, ' ')
    return out
  }
  const num = (title) => title.match(/^(第\d+条(?:の\d+)?|\d+)/)?.[1]
  for (const [doc, file, label] of [['利用規約', 'src/routes/Terms.jsx', '### 利用規約の主な改定内容'], ['プライバシーポリシー', 'src/routes/PrivacyPolicy.jsx', '### プライバシーポリシーの主な改定内容']]) {
    const before = sections(git('show', `${BASE}:${file}`))
    const after = sections(git('show', `${FEATURE}:${file}`))
    const changedNums = Object.keys(after).filter((t) => before[t] !== after[t]).map(num)
    const table = body.slice(body.indexOf(label)).split('\n\n')[1]
    const rows = table.split('\n').slice(2).map((l) => l.split('|').map((c) => c.trim()).filter(Boolean))
    const rowNums = rows.map((r) => r[0].match(/\((第\d+条(?:の\d+)?|第(\d+)項)/)).map((m) => m?.[2] ?? m?.[1])
    check(`比較表(${doc}): 列は 改定項目・改定前・改定後`, table.startsWith('| 改定項目 | 改定前 | 改定後 |') && rows.every((r) => r.length === 3), rows.map((r) => r.length))
    check(`比較表(${doc}): すべての行に条項の番号`, rowNums.every(Boolean), rowNums)
    check(`比較表(${doc}): 表の条項はすべて実際に変更されている(変更のない条項を載せない)`, rowNums.every((n) => changedNums.includes(n)), { rowNums, changedNums })
    check(`比較表(${doc}): 変更された条項はすべて表に載っている`, changedNums.every((n) => rowNums.includes(n)), { rowNums, changedNums })
    const unchanged = Object.keys(after).filter((t) => before[t] === after[t]).map(num)
    check(`比較表(${doc}): 変更のない条項(規約の変更の定めなど)を変更として載せていない`, unchanged.every((n) => !rowNums.includes(n)) && unchanged.includes(doc === '利用規約' ? '第8条' : '9'), unchanged)
    // 「定めなし」とした行は、改定前の文書に該当する語がない
    const NEW_TERMS = { 利用規約: ['スケジュール共有リンク', '利用条件のある機能', 'プロ版', '有料機能利用規約', '無料での利用の許可'], プライバシーポリシー: ['同意した利用規約・プライバシーポリシーの版', 'アプリで表示した画面のURLのパス', 'スケジュール機能', 'リンクのハッシュ値', '有料機能の契約者', '出欠のメモ'] }[doc]
    const beforeText = Object.values(before).join(' ')
    const afterText = Object.values(after).join(' ')
    check(`比較表(${doc}): 「定めなし」の行の内容は改定前の文書になく、改定後の文書にある`, NEW_TERMS.every((w) => !beforeText.includes(w) && afterText.includes(w)), NEW_TERMS.filter((w) => beforeText.includes(w) || !afterText.includes(w)))
  }
  // 利用者に不利になりうる変更も載せている
  const priv = body.slice(body.indexOf('### プライバシーポリシーの主な改定内容'))
  check('比較表: 利用者に不利になりうる変更(記録の紐付け・入力内容がエラーに含まれる・自動削除・リンクの転送・許可の終了)を載せている', ['匿名化された情報ではありません', '入力した情報の一部が含まれる場合があります', '毎日自動で削除します', '転送先の方も利用できます'].every((w) => priv.includes(w)) && body.includes('終了すると、そのチームはその機能を利用できなくなります'))
  check('比較表: 改定前の外部サービス・利用目的が main の記載と一致', ['Supabase', 'Vercel', 'Notion', 'Anthropic API'].every((w) => git('show', `${BASE}:src/routes/PrivacyPolicy.jsx`).includes(w)) && /目安として30日以内/.test(git('show', `${BASE}:src/routes/PrivacyPolicy.jsx`)))
  check('比較表: 保存期間(1年)・共有リンクの期限(最長120日・30日後に削除)が改定後の文書と一致', /1年を経過したもの/.test(git('show', `${FEATURE}:src/routes/PrivacyPolicy.jsx`)) && /発行から最長120日/.test(git('show', `${FEATURE}:src/routes/PrivacyPolicy.jsx`)) && /30日を経過したリンクの設定・ハッシュ値/.test(git('show', `${FEATURE}:src/routes/PrivacyPolicy.jsx`)))

  check('比較表(第6項): 1年の保存期間の対象・対象外・共有リンクの削除・利用できなくなった場合の扱いが改定後のポリシーと一致', (() => {
    const pp = git('show', `${FEATURE}:src/routes/PrivacyPolicy.jsx`)
    return priv.includes('この1年の保存期間はこれらの情報に限ったもので、練習予定、試合・練習・シューティングの記録、スタッツ、選手情報、チーム情報その他の情報には適用されません')
      && pp.includes('練習予定、試合・練習・シューティングの記録(開催日・時刻・場所を含みます)、スタッツ、選手情報、チーム情報その他の情報には適用されません')
      && priv.includes('有効期限切れまたは無効化から30日を経過したリンクの設定・ハッシュ値を削除します') && pp.includes('有効期限切れまたは無効化から30日を経過したリンクの設定・ハッシュ値は、毎日自動で削除します')
      && priv.includes('閲覧・編集できなくなりますが、直ちには削除せず') && pp.includes('閲覧・編集できなくなりますが、利用できなくなったことを理由として直ちに削除することはなく')
  })())
  check('セキュリティ: 機密情報の保護の説明は指定の文言', body.includes('認証情報や招待リンクなどの機密情報が、ログにそのまま記録されることを防ぐための保護処理を強化しました。') && !body.includes('秘密の鍵の管理'))
  // 画像
  const imgs = [...md.matchAll(/\/announcements\/[A-Za-z0-9/_.-]+\.(?:webp|png|jpe?g)/g)].map((m) => m[0])
  check('画像: カバー画像(WebP)と機能紹介の画像4枚を設定', md.includes('coverImage: "/announcements/2026-12-08-update/cover.webp"') && /coverAlt: "[^"]{5,}"/.test(md) && new Set(imgs).size === 5, imgs)
  check('画像: すべて WebP・public にある・400KB 以下', [...new Set(imgs)].every((p) => p.endsWith('.webp') && fs.existsSync(path.join(ROOT, 'public', p)) && fs.statSync(path.join(ROOT, 'public', p)).size <= 400 * 1024))
  const figs = [...body.matchAll(/!\[([^\]]+)\]\(([^ )]+) "([^"]+)"\)/g)]
  check('画像: 本文の画像はすべて代替テキストとキャプション(開発中の画面イメージ)付き', figs.length === 4 && figs.every((m) => m[1].length >= 10 && m[3].includes('開発中の画面イメージ')), figs.length)
  check('画像: 架空のサンプルであることを記載', body.includes('表示しているチーム名・選手名・予定はすべて架空のサンプルです'))
  const real = fs.readdirSync(path.join(ROOT, 'src/content/announcements')).filter((f) => f.endsWith('.md') && f !== 'README.md')
  check('公開用のフォルダにテスト記事がない', real.every((f) => !f.startsWith('test-')) && real.every((f) => !fs.readFileSync(path.join(ROOT, 'src/content/announcements', f), 'utf8').includes('テスト記事')), real)
}

for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
const total = results.filter((r) => !r.startsWith('INFO')).length
const pass = results.filter((r) => r.startsWith('PASS')).length
console.log(`TOTAL: ${pass}/${total} PASS(FAIL ${fail}件。INFO の行は件数に含めない)`)
process.exit(fail ? 1 : 0)
