// 044(記録のテーブルの権限の最小化)の後に、指定したソース(現行 main・先行リリース候補・feature)のアプリが記録・同意を登録できるかの確認。
// ローカルの PostgREST・DB だけを使う(本番には接続しない)
//   実行: node tests/db/compat_044_smoke.mjs <アプリのソースのディレクトリ> <ラベル> <port>
import { mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

const [root, label = 'app', port = '5330'] = process.argv.slice(2)
const { TERMS_VERSION, PRIVACY_VERSION } = await import(pathToFileURL(path.join(root, 'src/lib/legal.js')).href)
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const BASE = `http://localhost:${port}`
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000'
const PSQL = '/opt/homebrew/opt/postgresql@17/bin/psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8' }).trim()
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (c) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u({ ...c, exp: Math.floor(Date.now() / 1000) + 3600 }); return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | [${label}] ${l}${ok ? '' : ` | ${JSON.stringify(d)}`}`)
const info = (l, v) => results.push(`INFO | [${label}] ${l}: ${v}`)
const tag = { main: 'a', hotfix: 'b', feature: 'c' }[label] ?? 'd'
const U = `00000000-0000-0000-0000-00000000${tag}0e1`
const UO = `00000000-0000-0000-0000-00000000${tag}0e2`
sql(`insert into auth.users(id) values ('${U}'), ('${UO}') on conflict do nothing; insert into team_members(team_id, user_id) values ('${TEAM}', '${U}') on conflict do nothing; delete from team_members where user_id = '${UO}'; delete from user_consents where user_id in ('${U}', '${UO}'); delete from page_views where user_id in ('${U}', '${UO}'); delete from client_errors where user_id in ('${U}', '${UO}')`)
info('044 の適用', sql(`select case when has_table_privilege('authenticated', 'public.page_views', 'SELECT') then '適用前' else '適用後' end`))
const with045 = sql(`select count(*) from pg_trigger where not tgisinternal and tgname = 'log_mask_on_insert'`) === '2'
info('045 の適用', with045 ? '適用後' : '適用前')

const envDir = mkdtempSync(path.join(tmpdir(), 'compat-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=${BASE}\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n`)
const vite = await createServer({ root, configFile: path.join(root, 'vite.config.js'), envDir, logLevel: 'error', server: { port: Number(port), strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } } })
await vite.listen()
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const consent = { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, agreedAt: new Date().toISOString() }
async function device(user, team, withConsent) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await ctx.addInitScript(({ token, user, team, consent, vk }) => {
    if (localStorage.getItem('__seeded')) return
    localStorage.setItem('__seeded', '1')
    localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    if (team) localStorage.setItem('activeTeamId', team)
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
    if (consent) { localStorage.setItem('termsAndPrivacyConsent', JSON.stringify(consent)); localStorage.setItem(vk, JSON.stringify({ agreedAt: consent.agreedAt, userId: user })) }
  }, { token: jwt({ role: 'authenticated', sub: user, aud: 'authenticated' }), user, team, consent: withConsent ? consent : null, vk: `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}` })
  await ctx.route('**/auth/v1/user', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: user, aud: 'authenticated', role: 'authenticated' }) }))
  const page = await ctx.newPage()
  const failed = []
  page.on('console', (m) => { if (m.type() === 'error' && /記録に失敗|PVの記録|同意記録/.test(m.text())) failed.push(m.text().slice(0, 160)) })
  return { ctx, page, failed }
}
try {
  {
    const { ctx, page, failed } = await device(U, TEAM, true)
    for (const u of ['/games', '/players', '/team', '/practice']) { await page.goto(BASE + u); await sleep(1500) }
    check('画面の表示の記録(page_views)を登録できる', Number(sql(`select count(*) from page_views where user_id = '${U}'`)) >= 4 && failed.length === 0, { n: sql(`select count(*) from page_views where user_id = '${U}'`), failed })
    await page.evaluate(() => setTimeout(() => { throw new Error('COMPAT044 test error') }))
    await sleep(1500)
    check('エラーの記録(client_errors)を登録できる', sql(`select count(*) from client_errors where user_id = '${U}'`) === '1' && failed.length === 0, failed)
    await ctx.close()
  }
  {
    // 招待URLの画面のエラー(無効なリンクで画面に留まる)
    const BAD = 'Zz-_not-a-valid-invite-token_for-compat-01'
    const { ctx, page } = await device(U, TEAM, true)
    await page.goto(`${BASE}/t/${BAD}`)
    await sleep(3000)
    await page.evaluate((b) => setTimeout(() => { throw new Error(`COMPAT044 ${location.origin}/t/${b}`) }), BAD)
    await sleep(1500)
    const row = sql(`select path || ' | ' || message from client_errors where user_id = '${U}' and message like '%COMPAT044 http%' order by created_at desc limit 1`)
    info('招待URLの画面のエラーの記録(path | message)', row.replace(BAD, '<平文のトークン>').replace(BAD, '<平文のトークン>'))
    if (label !== 'main' || with045) check(label === 'main' ? '現行 main: 045 の適用後は、修正前のクライアントの記録も DB 側で伏せられる' : '招待URLの画面のエラーの記録に、招待トークンを残さない', row !== '' && !row.includes(BAD) && row.startsWith('/t/:token'), row)
    else check('現行 main: 招待URLの画面のエラーの記録に招待トークンが残る(修正前の動作の再現。先行リリースの対象)', row.includes(BAD), row)
    await ctx.close()
  }
  {
    // 同意の登録(オンボーディング。チーム未参加・セッションあり)
    const { ctx, page, failed } = await device(UO, null, false)
    await page.goto(`${BASE}/onboarding`)
    await page.getByRole('alertdialog').waitFor({ timeout: 15000 })
    await page.evaluate(({ t, p }) => { sessionStorage.setItem('viewedTermsVersion', t); sessionStorage.setItem('viewedPrivacyVersion', p) }, { t: TERMS_VERSION, p: PRIVACY_VERSION })
    await page.reload()
    await page.getByRole('alertdialog').getByRole('checkbox').waitFor({ timeout: 15000 })
    await page.getByRole('alertdialog').getByRole('checkbox').tap()
    await page.getByRole('alertdialog').getByRole('button', { name: /同意/ }).tap()
    await sleep(2500)
    check('同意の記録(user_consents)を登録できる', sql(`select count(*) from user_consents where user_id = '${UO}' and terms_version = '${TERMS_VERSION}'`) === '1' && failed.length === 0, { r: sql(`select count(*) from user_consents where user_id = '${UO}'`), failed })
    await ctx.close()
  }
} catch (e) {
  check('操作が最後まで完了する', false, String(e).slice(0, 300))
} finally {
  await browser.close()
  await vite.close()
}
for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
console.log(`TOTAL ${results.filter((r) => !r.startsWith('INFO')).length} / FAIL ${fail}`)
process.exit(fail ? 1 : 0)
