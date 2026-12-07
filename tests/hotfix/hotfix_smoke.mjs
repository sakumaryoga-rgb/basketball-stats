// 先行リリース(v23.3.2 候補: 記録の秘密情報の伏せ字 + Preview からの記録の抑止)の確認。
// ローカルの PostgreSQL(Migration 036〜045 を適用)・PostgREST だけを使う(本番には接続しない)
//   前提: feature/practice-schedule の tests/billing/setup_stack.sh と 041〜045 をローカルのDBに適用しておく
//   実行: node tests/hotfix/hotfix_smoke.mjs
//   内容: 本番用・Preview 用の2つのビルドを作り、実際のブラウザで 起動・匿名認証・参加・招待URL・各画面・記録・同意・管理ダッシュボード・
//         Preview の記録の抑止(環境変数とホスト名の両方)・新機能が含まれないこと・PWA の通常の更新の設定 を確かめる
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8' }).trim()
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (c) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u({ ...c, exp: Math.floor(Date.now() / 1000) + 3600 }); return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)}`}`)
const info = (l, v) => results.push(`INFO | ${l}: ${v}`)
const { TERMS_VERSION, PRIVACY_VERSION } = await import(pathToFileURL(path.join(ROOT, 'src/lib/legal.js')).href)

const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const INVITE = 'Hf-_cdEFgh12-_ijKLmn34-_opQRst56-_uvWXyz78-'
const users = { member: 'f0000000-0000-0000-0000-0000000000a1', anonJoin: 'f0000000-0000-0000-0000-0000000000a2', invite: 'f0000000-0000-0000-0000-0000000000a3', consent: 'f0000000-0000-0000-0000-0000000000a4', pvMember: 'f0000000-0000-0000-0000-0000000000b1', pvConsent: 'f0000000-0000-0000-0000-0000000000b2', hostPv: 'f0000000-0000-0000-0000-0000000000c1', hostMain: 'f0000000-0000-0000-0000-0000000000c2', hostProd: 'f0000000-0000-0000-0000-0000000000c3' }
const ids = Object.values(users).map((u) => `'${u}'`).join(',')
const GAME_LIVE = 'aaaaaaaa-0000-0000-0000-00000000f001'
sql(`insert into auth.users(id) values ${Object.values(users).map((u) => `('${u}')`).join(',')} on conflict do nothing;
     delete from team_members where user_id in (${ids}); delete from page_views where user_id in (${ids}); delete from client_errors where user_id in (${ids}); delete from user_consents where user_id in (${ids});
     insert into team_members(team_id, user_id) select '${TEAM}', u from unnest(array['${users.member}','${users.pvMember}','${users.hostPv}','${users.hostMain}','${users.hostProd}']::uuid[]) u;
     update teams set share_token_hash = encode(extensions.digest('${INVITE}', 'sha256'), 'hex') where id = '${TEAM}';
     insert into games(id, team_id, game_type, tournament_id, opponent_name, status) values ('${GAME_LIVE}', '${TEAM}', 'official', 'aaaaaaaa-1111-0000-0000-000000000000', 'HOTFIX LIVE', 'in_progress') on conflict (id) do update set status = 'in_progress'`)
info('DB の状態', `044: ${sql(`select case when has_table_privilege('authenticated', 'public.page_views', 'SELECT') then '未適用' else '適用済み' end`)} / 045: ${sql(`select case when count(*) = 2 then '適用済み' else '未適用' end from pg_trigger where not tgisinternal and tgname = 'log_mask_on_insert'`)}`)
const counts = (u) => ({ pv: Number(sql(`select count(*) from page_views where user_id = '${u}'`)), ce: Number(sql(`select count(*) from client_errors where user_id = '${u}'`)), uc: Number(sql(`select count(*) from user_consents where user_id = '${u}'`)) })

// ===== ビルド(本番用・Preview 用) =====
async function makeBuild(port, deployEnv) {
  const envDir = mkdtempSync(path.join(tmpdir(), 'hf-env-'))
  writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=http://localhost:${port}\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n${deployEnv ? `VITE_DEPLOY_ENV=${deployEnv}\n` : ''}`)
  const outDir = mkdtempSync(path.join(tmpdir(), 'hf-dist-'))
  await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), envDir, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  return outDir
}
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
function serve(dir, port) {
  return new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://localhost')
      let raw = ''
      for await (const c of req) raw += c
      if (u.pathname.startsWith('/rest/v1/')) {
        const headers = { ...req.headers }; delete headers.host; delete headers['content-length']
        const r = await realFetch(REST + u.pathname.replace(/^\/rest\/v1/, '') + u.search, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw })
        res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !['content-encoding', 'transfer-encoding', 'content-length'].includes(k))))
        res.end(Buffer.from(await r.arrayBuffer()))
        return
      }
      const h = handlers[u.pathname]
      if (h) {
        const vreq = { method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'https' }, query: Object.fromEntries(u.searchParams), body: raw ? JSON.parse(raw) : undefined }
        const vres = { statusCode: 200, h: {}, status(c) { this.statusCode = c; return this }, setHeader(k, v) { this.h[k] = v }, json(b) { res.writeHead(this.statusCode, { 'content-type': 'application/json', ...Object.fromEntries(Object.entries(this.h).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => x.replace('; Secure', '')) : String(v).replace('; Secure', '')])) }); res.end(JSON.stringify(b)) }, end(b) { res.writeHead(this.statusCode, this.h); res.end(b) } }
        await h(vreq, vres)
        return
      }
      const file = path.join(dir, u.pathname)
      try { const data = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }); res.end(data) } catch { res.writeHead(200, { 'content-type': 'text/html' }); res.end(await readFile(path.join(dir, 'index.html'))) }
    })
    s.listen(port, () => resolve(s))
  })
}

const PROD_PORT = 5391, PV_PORT = 5392
const distProd = await makeBuild(PROD_PORT, null)
const distPv = await makeBuild(PV_PORT, 'preview')
// 管理画面の API(hotfix の api/admin)の設定(ビルドのあとに設定する。VITE_ の環境変数はビルドの .env より優先されるため)
Object.assign(process.env, { VITE_SUPABASE_URL: 'http://supabase.local', SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role' }), ADMIN_STATS_SECRET: 'admin-pass' })
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url)
  if (u.origin === 'http://supabase.local') return realFetch(REST + u.pathname.replace(/^\/rest\/v1/, '') + u.search, init)
  return realFetch(url, init)
}
const handlers = {}
for (const f of ['login', 'logout', 'dashboard', 'series']) handlers[`/api/admin/${f}`] = (await import(pathToFileURL(path.join(ROOT, `api/admin/${f}.js`)).href)).default
const sProd = await serve(distProd, PROD_PORT)
const sPv = await serve(distPv, PV_PORT)
const PV_HOST = 'basketball-stats-git-hotfix-log-masking-candidate-sakumaryoga-rgbs-projects.vercel.app'
const PV_HOST2 = 'basketball-stats-abc123def-sakumaryoga-rgbs-projects.vercel.app'
const MAIN_HOST = 'basketball-stats-git-main-sakumaryoga-rgbs-projects.vercel.app'
const PROD_HOST = 'basketball-stats-mu.vercel.app'
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const consentRec = { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, agreedAt: new Date().toISOString() }
async function device(user, { team = null, consent = true, session = true, signup = false, storageKey = 'sb-localhost-auth-token' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const token = jwt({ role: 'authenticated', sub: user, aud: 'authenticated' })
  await ctx.addInitScript(({ token, user, team, consent, session, storageKey }) => {
    if (sessionStorage.getItem('__seeded')) return
    sessionStorage.setItem('__seeded', '1')
    if (session) localStorage.setItem(storageKey, JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    if (team) localStorage.setItem('activeTeamId', team)
    if (consent) localStorage.setItem('termsAndPrivacyConsent', JSON.stringify(consent))
  }, { token, user, team, consent: consent ? consentRec : null, session, storageKey })
  const authLog = []
  await ctx.route('**/auth/v1/user', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: user, aud: 'authenticated', role: 'authenticated' }) }))
  // ローカルには認証のサーバーがないため、匿名認証(signInAnonymously → POST /auth/v1/signup)は本物と同じ形の応答を返す
  await ctx.route('**/auth/v1/signup', (r) => { authLog.push('signup'); return signup ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'local', user: { id: user, aud: 'authenticated', role: 'authenticated', is_anonymous: true } }) }) : r.abort() })
  const page = await ctx.newPage()
  const logs = []
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text().slice(0, 200)}`))
  const pageErrors = []
  page.on('pageerror', (e) => { if (!/HOTFIX TEST/.test(String(e))) pageErrors.push(String(e).slice(0, 200)) })
  return { ctx, page, logs, authLog, pageErrors }
}
async function agree(page) {
  await page.getByRole('alertdialog').waitFor({ timeout: 15000 })
  await page.evaluate(({ t, p }) => { sessionStorage.setItem('viewedTermsVersion', t); sessionStorage.setItem('viewedPrivacyVersion', p) }, { t: TERMS_VERSION, p: PRIVACY_VERSION })
  await page.reload()
  await page.getByRole('alertdialog').getByRole('checkbox').waitFor({ timeout: 15000 })
  await page.getByRole('alertdialog').getByRole('checkbox').tap()
  await page.getByRole('alertdialog').getByRole('button', { name: /同意/ }).tap()
  await sleep(2500)
}
const NAV = [['/games', 'GAMES'], [`/games/${GAME_LIVE}`, 'LIVE'], ['/practice', 'PRACTICE'], ['/players', 'PLAYERS'], ['/team', 'TEAM']]
const PROD = `http://localhost:${PROD_PORT}`, PV = `http://localhost:${PV_PORT}`

try {
  // ===== 1. 本番用のビルド =====
  {
    const { ctx, page, pageErrors } = await device(users.anonJoin, { session: false, signup: true })
    await page.goto(`${PROD}/`)
    await page.getByText('チームに参加する').waitFor({ timeout: 20000 })
    check('起動: アプリが起動し、初めての端末は参加・作成の画面を表示する', true)
    await page.getByText('チームに参加する').tap()
    await page.getByPlaceholder('共有URLを貼り付け、または参加済みのチーム名を入力').fill(`${PROD}/t/${INVITE}`)
    await page.getByRole('button', { name: /参加/ }).last().tap()
    await page.waitForURL(/\/games/, { timeout: 20000 })
    check('匿名認証・既存チームへの参加: 匿名アカウントを作成し、共有URLの入力で既存のチームに参加する', sql(`select count(*) from team_members where team_id = '${TEAM}' and user_id = '${users.anonJoin}'`) === '1' && pageErrors.length === 0, pageErrors)
    await ctx.close()
  }
  {
    const { ctx, page, pageErrors } = await device(users.invite, { session: false, signup: true })
    await page.goto(`${PROD}/t/${INVITE}`)
    await page.waitForURL(/\/games/, { timeout: 20000 })
    check('招待URLからの参加: /t/<トークン> を開くとチームに参加し、GAMES に移る', sql(`select count(*) from team_members where team_id = '${TEAM}' and user_id = '${users.invite}'`) === '1' && pageErrors.length === 0, pageErrors)
    const pv = sql(`select string_agg(distinct path, ',') from page_views where user_id = '${users.invite}'`)
    check('招待URLの画面の表示の記録は /t/:token(トークンを残さない)', pv.includes('/t/:token') && !pv.includes(INVITE), pv)
    await ctx.close()
  }
  {
    const { ctx, page, logs, pageErrors } = await device(users.member, { team: TEAM })
    const seen = []
    for (const [u, label] of NAV) {
      await page.goto(PROD + u)
      try { await page.getByText(label, { exact: true }).first().waitFor({ timeout: 15000 }); seen.push(label) } catch { /* 表示されない */ }
      await sleep(800)
    }
    check('GAMES・LIVE(進行中の試合)・PRACTICE・PLAYERS・TEAM の各画面を表示できる', seen.length === NAV.length && pageErrors.length === 0, { seen, pageErrors })
    await sleep(1000)
    const c = counts(users.member)
    const paths = sql(`select string_agg(distinct path, ',' order by path) from page_views where user_id = '${users.member}'`)
    check('ページ表示ログ(page_views)を登録する(画面の種別のパス)', c.pv >= NAV.length && paths.includes('/games/:id') && !paths.includes(GAME_LIVE), { c, paths })
    // 無効な招待URL(画面に留まる)でのエラー。トークンは本物と同じ形式(base64url 43文字)
    const BAD = 'Zz-_not-a-valid-invite-token_for-hotfix-001'
    await page.goto(`${PROD}/t/${BAD}`)
    await sleep(2500)
    await page.evaluate((t) => setTimeout(() => { throw new Error(`HOTFIX TEST ${location.origin}/t/${t}?t=${t} Bearer abc.def.ghi password="pass phrase"`) }), BAD)
    await sleep(1500)
    const row = sql(`select path || ' | ' || message from client_errors where user_id = '${users.member}' order by created_at desc limit 1`)
    check('エラーログ(client_errors)を登録し、招待URLの画面でも招待トークン・Bearer・パスワードを残さない', row.includes('HOTFIX TEST') && !row.includes(BAD) && !row.includes('abc.def') && !row.includes('pass phrase') && row.startsWith('/t/:token'), row.replaceAll(BAD, '<token>'))
    check('本番用のビルドでは Preview の抑止のメッセージを出さない', !logs.some((l) => l.includes('[preview]')), logs.filter((l) => l.includes('[preview]')))
    await ctx.close()
  }
  {
    const { ctx, page, logs } = await device(users.consent, { consent: false })
    await page.goto(`${PROD}/onboarding`)
    await agree(page)
    check('同意履歴(user_consents)を登録する', counts(users.consent).uc === 1 && !logs.some((l) => /同意記録のサーバー保存に失敗/.test(l)), { c: counts(users.consent), logs: logs.filter((l) => /同意/.test(l)) })
    await ctx.close()
  }
  {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await page.goto(`${PROD}/admin`)
    await page.getByLabel('パスワード').fill('admin-pass')
    await page.getByRole('button', { name: 'ログイン' }).click()
    await page.getByText('PV総数').first().waitFor({ timeout: 20000 })
    const r = await page.evaluate(async () => (await fetch('/api/admin/dashboard', { credentials: 'include' })).json())
    const txt = JSON.stringify(r)
    check('管理ダッシュボード: ログインして集計(PV・エラー数)を表示し、記録の表を読める(044 の後も service_role で集計)', /PV総数|pv/i.test(txt) && !/失敗|permission denied/.test(txt), txt.slice(0, 300))
    await ctx.close()
  }

  // ===== 2. Preview(VITE_DEPLOY_ENV=preview のビルド) =====
  {
    const { ctx, page, logs, pageErrors } = await device(users.pvMember, { team: TEAM })
    for (const [u] of NAV) { await page.goto(PV + u); await sleep(1000) }
    await page.evaluate(() => setTimeout(() => { throw new Error('HOTFIX TEST preview') }))
    await sleep(1500)
    const c = counts(users.pvMember)
    check('Preview(環境変数): page_views・client_errors を本番DBへ書き込まない(画面は通常どおり)', c.pv === 0 && c.ce === 0 && pageErrors.length === 0, { c, pageErrors })
    check('Preview(環境変数): 記録しないことをコンソールに表示する', logs.some((l) => l.includes('[preview] page_views')) && logs.some((l) => l.includes('[preview] client_errors')), logs.filter((l) => l.includes('[preview]')))
    await ctx.close()
  }
  {
    const { ctx, page, logs } = await device(users.pvConsent, { consent: false })
    await page.goto(`${PV}/onboarding`)
    await agree(page)
    const stored = await page.evaluate(() => localStorage.getItem('termsAndPrivacyConsent'))
    check('Preview(環境変数): user_consents を本番DBへ書き込まない(端末への同意の記録は従来どおり)', counts(users.pvConsent).uc === 0 && !!stored && logs.some((l) => l.includes('[preview] user_consents')), { c: counts(users.pvConsent), stored: !!stored })
    await ctx.close()
  }
} catch (e) {
  check('操作が最後まで完了する', false, String(e).slice(0, 400))
} finally {
  await browser.close()
  sProd.close(); sPv.close()
}

// ===== 3. ホスト名による判定(VITE_DEPLOY_ENV がない場合。vercel.app は HSTS のためブラウザで http のまま開けないので、
//          実際の deployEnv.js を Vite で読み込み、ホスト名だけを差し替えて確かめる) =====
{
  const { createServer } = await import('vite')
  const v = await createServer({ root: ROOT, configFile: false, logLevel: 'error', resolve: { alias: { '@': path.join(ROOT, 'src') } }, server: { middlewareMode: true }, envDir: mkdtempSync(path.join(tmpdir(), 'hf-noenv-')) })
  const { isPreviewDeployment } = await v.ssrLoadModule('/src/lib/deployEnv.js')
  const judge = (host) => { globalThis.window = { location: { hostname: host } }; const r = isPreviewDeployment(); delete globalThis.window; return r }
  const cases = [[PV_HOST, true], [PV_HOST2, true], [MAIN_HOST, false], [PROD_HOST, false], ['basketball-stats.vercel.app', false], ['localhost', false], ['evil-basketball-stats-x-sakumaryoga-rgbs-projects.vercel.app.example.com', false]]
  const got = cases.map(([h, want]) => [h, judge(h), want])
  check('ホスト名による判定: ブランチ・デプロイごとの Preview の URL は Preview、main の URL・本番の URL・ローカル・似た名前の別のドメインは Preview ではない', got.every(([, g, w]) => g === w), got)
  await v.close()
}

// ===== 4. 新機能が含まれないこと・PWA の通常の更新 =====
const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' }).trim()
const changed = git('diff', '--name-only', '907f7d5', 'HEAD').split('\n').filter(Boolean)
const allowed = ['src/hooks/useErrorTracking.js', 'src/hooks/usePageViewTracking.js', 'src/lib/logPath.js', 'src/lib/sanitizeErrorText.js', 'src/lib/deployEnv.js', 'src/routes/Onboarding.jsx', 'tests/schedule/log_mask.mjs', 'tests/hotfix/hotfix_smoke.mjs', 'package.json', 'package-lock.json']
check('main(907f7d5)からの変更は記録の伏せ字・Preview の抑止・テストだけ', changed.every((f) => allowed.includes(f)), changed)
check('supabase/migrations・規約(legal.js・Terms・PrivacyPolicy)・App.jsx(画面の構成)・api・vercel.json は main と同じ', git('diff', '--stat', '907f7d5', 'HEAD', '--', 'supabase', 'src/lib/legal.js', 'src/routes/Terms.jsx', 'src/routes/PrivacyPolicy.jsx', 'src/App.jsx', 'vercel.json', 'api') === '')
const onb = git('diff', '907f7d5', 'HEAD', '--', 'src/routes/Onboarding.jsx')
check('Onboarding.jsx の変更は Preview での同意のサーバー記録の抑止だけ(参加・同意の順序は main のまま)', onb.split('\n').filter((l) => /^[+-][^+-]/.test(l)).every((l) => /isPreviewDeployment|Preview|preview|console\.debug|return|^\+\s*\}$/.test(l)), onb)
const js = readdirSync(path.join(distProd, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(distProd, 'assets', f), 'utf8')).join('\n')
const markers = ['schedule_shares', 'get_team_entitlements', 'practice_attendance', 'attendance_notes', 'player_availability', 'redeem_schedule', 'ReconsentGate', 'schedule_purge', '/api/billing', 'reconsent']
const found = markers.filter((m) => js.includes(m))
check('ビルドに新機能(スケジュール・出欠・出欠メモ・共有リンク・プロ版・再同意・自動削除)の処理が含まれない', found.length === 0, found)
const verOnly = git('diff', '-U0', '907f7d5', 'HEAD', '--', 'package.json', 'package-lock.json').split('\n').filter((l) => /^[+-]\s/.test(l))
check('package.json・package-lock.json の main との差分はバージョンの番号だけ(依存関係・スクリプトは同じ)', verOnly.every((l) => /^[+-]\s+"version": "23\.3\.[12]",$/.test(l)), verOnly)
check('規約・プライバシーポリシーの版は main と同じ', git('show', '907f7d5:src/lib/legal.js') === readFileSync(path.join(ROOT, 'src/lib/legal.js'), 'utf8').trim())
const sw = readFileSync(path.join(distProd, 'sw.js'), 'utf8')
check('PWA: vite.config.js・更新の案内の処理は main と同じ(registerType: prompt。強制更新しない)', git('diff', '--stat', '907f7d5', 'HEAD', '--', 'vite.config.js', 'src/main.jsx', 'src/components') === '' && /registerType:\s*'prompt'/.test(readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8')))
check('PWA: 生成された sw.js は待機中の更新を自動で有効化しない(案内からの操作で更新する通常の動作)', !/self\.skipWaiting\(\)\s*[,;]?\s*[a-z.]*clientsClaim/.test(sw) && /SKIP_WAITING/.test(sw), sw.slice(0, 200))
sql(`delete from team_members where user_id in (${ids}); delete from page_views where user_id in (${ids}); delete from client_errors where user_id in (${ids}); delete from user_consents where user_id in (${ids}); delete from games where id = '${GAME_LIVE}'`)
for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL ${results.filter((r) => !r.startsWith('INFO')).length} / FAIL ${fail}`)
process.exit(fail ? 1 : 0)
