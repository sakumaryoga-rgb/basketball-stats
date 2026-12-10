// 利用規約・プライバシーポリシーの改定(版数の更新)に伴う同意・再同意と、料金表示の削除・メモの注意書き・共有リンクからの規約の表示を、
// 実際のアプリとローカルのDB(PostgREST)で確認する。本番には接続しない。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh の後に、041・042・043 をローカルのDB(stack)に適用する
//   実行: node tests/schedule/consent.mjs
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { PRIVACY_VERSION, TERMS_VERSION } from '../../src/lib/legal.js'

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PGPORT = process.env.PGPORT || '55432'
const PORT = 5318
const BASE = `http://localhost:${PORT}`
const TEAM = 'aaaaaaaa-0000-0000-0000-000000000000' // 無料開放のチーム(テスト用)
const TEAM_B = 'bbbbbbbb-0000-0000-0000-000000000000' // 一般のチーム(利用権限なし)
const U1 = '00000000-0000-0000-0000-0000000000a1'
const UB2 = '00000000-0000-0000-0000-0000000000b2'
const P1 = 'aaaaaaaa-0000-0000-0000-0000000000a1'
const OLD = '2026-09-08-2' // 改定前の版
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const p = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`
}
const SERVICE = jwt({ role: 'service_role' })
const tokenOf = (sub) => jwt({ role: 'authenticated', sub, aud: 'authenticated' })
const rest = async (p, init = {}, token = SERVICE) => {
  const r = await fetch(REST + p, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', prefer: 'return=representation', ...(init.headers ?? {}) } })
  const text = await r.text()
  return { status: r.status, data: text ? JSON.parse(text) : null }
}
const PSQL = process.env.PSQL || (existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql')
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', PGPORT, '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8', env: { ...process.env, PGTZ: 'Asia/Tokyo' } }).trim()
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const jst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const D1 = addDays(jst(), 1)

// テスト用データ: TEAM A は無料開放(developer)、TEAM B は利用権限なし。明日の練習
await rest('/team_feature_grants', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, feature_key: 'schedule', grant_type: 'developer', reason: '同意のテスト' }]) })
const S1 = (await rest('/practice_sessions', { method: 'POST', body: JSON.stringify([{ team_id: TEAM, session_date: D1, start_time: '19:00', end_time: '21:00', location: '区民体育館' }]) })).data[0].id
const consents = (user) => sql(`select count(*) || '|' || coalesce(string_agg(distinct terms_version || '/' || privacy_version, ','), '') from user_consents where user_id = '${user}'`)
const membership = () => sql(`select string_agg(team_id::text || ':' || user_id::text, ',' order by team_id, user_id) from team_members`)
const grants = () => sql(`select string_agg(team_id::text || ':' || grant_type, ',' order by team_id) from team_feature_grants where revoked_at is null`)
const gamesCount = () => sql('select count(*) from games')
const MEMBERSHIP0 = membership()
const GRANTS0 = grants()
const GAMES0 = gamesCount()

const envDir = mkdtempSync(path.join(tmpdir(), 'consent-env-'))
writeFileSync(path.join(envDir, '.env'), `VITE_SUPABASE_URL=${BASE}\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n`)
const vite = await createServer({
  envDir,
  logLevel: 'error',
  server: { port: PORT, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } },
})
await vite.listen()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const paidRequests = []
// session: チームに参加済みの端末(ログイン情報・表示中のチーム)。consent: 端末に残っている同意の記録
async function device({ user = null, team = null, consent = null, base = BASE } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await ctx.addInitScript(({ token, user, team, consent }) => {
    if (sessionStorage.getItem('__seeded')) return
    sessionStorage.setItem('__seeded', '1')
    if (localStorage.getItem('__seeded')) return
    localStorage.setItem('__seeded', '1')
    if (token) localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } }))
    if (team) localStorage.setItem('activeTeamId', team)
    localStorage.setItem('scheduleDataNoticeSeen:v3', '1')
    localStorage.setItem('scheduleDemoOff', '1')
    if (consent) localStorage.setItem('termsAndPrivacyConsent', JSON.stringify(consent))
  }, { token: user ? tokenOf(user) : null, user, team, consent })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('request', (r) => { if (/\/api\/billing|checkout|stripe/i.test(r.url())) paidRequests.push(r.url()) })
  page.__base = base
  return { ctx, page }
}
// CONSENT_SHOTS を指定すると、表示の確認用の画面の画像を保存する(スマートフォンの幅)
const shot = (page, name) => (process.env.CONSENT_SHOTS ? page.screenshot({ path: path.join(process.env.CONSENT_SHOTS, `${name}.png`) }).catch(() => {}) : null)
const dialog = (page) => page.getByRole('alertdialog')
const dialogOpen = async (page) => (await dialog(page).count()) > 0 && (await dialog(page).first().isVisible().catch(() => false))
async function viewDocsAndAgree(page) {
  await dialog(page).getByText('利用規約を確認する').tap()
  await page.getByRole('heading', { name: '利用規約', exact: true }).waitFor({ timeout: 10000 })
  await page.goBack()
  await dialog(page).getByText('プライバシーポリシーを確認する').waitFor({ timeout: 10000 })
  await dialog(page).getByText('プライバシーポリシーを確認する').tap()
  await page.getByRole('heading', { name: 'プライバシーポリシー', exact: true }).waitFor({ timeout: 10000 })
  await page.goBack()
  await dialog(page).getByRole('checkbox').waitFor({ timeout: 10000 })
  await dialog(page).getByRole('checkbox').tap()
  await dialog(page).getByRole('button', { name: /同意して/ }).tap()
  await sleep(800)
}

try {
  // ===== 1. 新規の利用者(チーム未参加・同意の記録なし) =====
  {
    const { ctx, page } = await device()
    await page.goto(`${BASE}/onboarding`)
    await dialog(page).waitFor({ timeout: 15000 })
    const text = await dialog(page).textContent()
    check('新規: 初回の同意の画面(最新版)を表示する', text.includes('利用規約・プライバシーポリシーへの同意') && !text.includes('改定'), text.slice(0, 120))
    check('新規: 2つの文書を開くまで同意のチェックを入れられない', await dialog(page).getByRole('checkbox').isDisabled())
    await viewDocsAndAgree(page)
    const stored = await page.evaluate(() => ({ main: localStorage.getItem('termsAndPrivacyConsent'), keys: Object.keys(localStorage).filter((k) => k.startsWith('termsAndPrivacyConsent:')) }))
    check('新規: 同意すると画面を閉じ、端末に最新版への同意を記録する', !(await dialogOpen(page)) && JSON.parse(stored.main).termsVersion === TERMS_VERSION && JSON.parse(stored.main).privacyVersion === PRIVACY_VERSION && stored.keys.includes(`termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`), stored)
    await page.reload()
    await sleep(1500)
    check('新規: 再読み込みしても同意の画面を繰り返し出さない', !(await dialogOpen(page)))
    check('新規: 有料機能利用規約への同意・メールアドレスの登録を求めない', !(await page.getByText('有料機能利用規約').count()) && !(await page.getByText('メールアドレス').count()))
    await ctx.close()
  }

  // ===== 2. 旧版に同意済みのチームの利用者(改定による再同意) =====
  sql(`delete from user_consents where user_id = '${U1}'`)
  const old = { termsVersion: OLD, privacyVersion: OLD, agreedAt: '2026-09-10T00:00:00.000Z' }
  {
    const { ctx, page } = await device({ user: U1, team: TEAM, consent: old })
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    const text = await dialog(page).textContent()
    await shot(page, '1_再同意の画面')
    check('既存: 旧版に同意済みの利用者に、改定の再同意を求める', text.includes('改定') && text.includes('同意して利用を続ける'), text.slice(0, 160))
    check('既存: 再同意はプロ版の申し込み・有料の契約・お支払いへの同意ではないと示す', text.includes('プロ版のお申し込みや有料の契約・お支払いへの同意ではありません'))
    check('既存: 文書を開くまで同意のチェックを入れられない', await dialog(page).getByRole('checkbox').isDisabled())
    await dialog(page).getByText('利用規約を確認する').tap()
    await page.getByRole('heading', { name: '利用規約', exact: true }).waitFor({ timeout: 10000 })
    await sleep(500)
    check('既存: 利用規約の画面では同意の画面を出さず、全文を確認できる(第5条の2を含む)', !(await dialogOpen(page)) && (await page.getByText('第5条の2(利用条件のある機能)').count()) === 1)
    await page.goBack()
    await dialog(page).getByText('プライバシーポリシーを確認する').tap()
    await page.getByRole('heading', { name: 'プライバシーポリシー', exact: true }).waitFor({ timeout: 10000 })
    await sleep(500)
    check('既存: プライバシーポリシーの画面でも同意の画面を出さない', !(await dialogOpen(page)))
    await page.goBack()
    await dialog(page).getByRole('checkbox').waitFor({ timeout: 10000 })
    check('既存: 2つの文書を確認すると同意のチェックを入れられる', !(await dialog(page).getByRole('checkbox').isDisabled()))
    await dialog(page).getByRole('checkbox').tap()
    await dialog(page).getByRole('button', { name: '同意して利用を続ける' }).tap()
    await sleep(1500)
    check('既存: 同意すると通常どおり利用できる(画面を閉じ、GAMESを表示)', !(await dialogOpen(page)) && new URL(page.url()).pathname === '/games', page.url())
    check('既存: 最新版への同意をサーバーの同意の記録(追記)に残す', consents(U1) === `1|${TERMS_VERSION}/${PRIVACY_VERSION}`, consents(U1))
    await page.reload()
    await sleep(2000)
    check('既存: 再読み込みしても再同意を繰り返し求めない', !(await dialogOpen(page)))
    await page.goto(`${BASE}/practice/schedule?date=${D1}`)
    await sleep(2000)
    check('既存: 別の画面へ移っても再同意を求めない', !(await dialogOpen(page)))
    // 旧版のアプリ(PWAの更新前)が端末の同意の記録を旧版の値で上書きした場合
    await page.evaluate((old) => localStorage.setItem('termsAndPrivacyConsent', JSON.stringify(old)), old)
    await page.reload()
    await sleep(2000)
    check('旧版のアプリとの混在: 旧版が同意の記録を上書きしても、最新版で同意済みの端末に再同意を求めない', !(await dialogOpen(page)))
    // 新しい版のアプリ(PWAの更新)への切り替え: 端末の記録が旧版だけのときは求める(上の1回だけ)。同意の記録は増えない
    check('既存: 同じ端末で同意の記録が重複しない', consents(U1) === `1|${TERMS_VERSION}/${PRIVACY_VERSION}`, consents(U1))
    check('既存: 有料の申し込み・決済の通信をしない', paidRequests.length === 0, paidRequests)
    await ctx.close()
  }

  // ===== 3. 複数の端末(同じ利用者の別の端末に、旧版の同意だけが残っている) =====
  {
    const { ctx, page } = await device({ user: U1, team: TEAM, consent: old })
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    check('複数の端末: 別の端末では、その端末で1回だけ再同意を求める', await dialogOpen(page))
    await viewDocsAndAgree(page)
    check('複数の端末: 同意すると利用できる。同じアカウント・同じ版の同意がサーバーにあれば、重ねて記録しない', !(await dialogOpen(page)) && consents(U1) === `1|${TERMS_VERSION}/${PRIVACY_VERSION}`, consents(U1))
    await ctx.close()
  }
  check('同意: チームの所属・利用権限・試合データは変わらない', membership() === MEMBERSHIP0 && grants() === GRANTS0 && gamesCount() === GAMES0, { m: membership(), g: grants() })

  // ===== 4. 同意の記録のない利用者(以前の版でも同意していない)がチームに参加済み =====
  {
    const { ctx, page } = await device({ user: UB2, team: TEAM_B })
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    check('同意の記録がない参加済みの利用者にも同意を求める(チームの退出・匿名アカウントの作り直しはしない)', await dialogOpen(page))
    await viewDocsAndAgree(page)
    check('同意後、チームBのまま利用できる', !(await dialogOpen(page)) && (await page.evaluate(() => localStorage.getItem('activeTeamId'))) === TEAM_B)

    // ===== 5. 利用権限のないチーム: 料金を表示しない(機能を公開した場合の表示も確認) =====
    sql(`update paid_features set is_public = true where key = 'schedule'`)
    await page.goto(`${BASE}/practice`)
    await page.getByText('SCHEDULE').first().waitFor({ timeout: 15000 })
    await sleep(1000)
    const practiceText = await page.locator('main').textContent()
    check('一般チーム(PRACTICE): 旧料金の表示がない(「プロ版」とだけ表示)', !/円|月額|¥/.test(practiceText) && practiceText.includes('プロ版'), practiceText.slice(0, 300))
    await page.goto(`${BASE}/practice/schedule`)
    await page.getByTestId('paid-intro-coming-soon').waitFor({ timeout: 15000 })
    await shot(page, '2_一般チームのSCHEDULE')
    const introText = await page.locator('main').textContent()
    check('一般チーム(SCHEDULE): 料金を表示せず「COMING SOON」「料金や提供開始の時期は決まり次第」と案内する', !/¥|円|月額|1チームあたり|契約すれば/.test(introText) && introText.includes('COMING SOON') && introText.includes('料金や提供開始の時期は決まり次第お知らせします'), introText.slice(0, 400))
    check('一般チーム(SCHEDULE): 申し込みはできない(ボタンは無効)', await page.getByRole('button', { name: '現在お申し込みを受け付けていません' }).isDisabled())
    check('一般チーム(SCHEDULE): 受付前は有料機能利用規約・特定商取引法に基づく表記へのリンクを出さない', (await page.getByRole('link', { name: '有料機能利用規約' }).count()) === 0 && (await page.getByRole('link', { name: '特定商取引法に基づく表記' }).count()) === 0)
    check('一般チーム: 利用権限は付与されない(スケジュールの画面は表示されない)', (await page.getByText('スケジュール・出欠で保存する情報について').count()) === 0 && (await page.getByText('入力した参加できる日時').count()) === 0 && grants() === GRANTS0)
    sql(`update paid_features set is_public = false where key = 'schedule'`)
    await page.goto(`${BASE}/pro`)
    await page.getByText('COMING SOON').first().waitFor({ timeout: 15000 })
    await page.getByTestId('pro-request').waitFor({ timeout: 15000 })
    await shot(page, '3_プロ版の画面')
    const proText = await page.locator('main').textContent()
    check('プロ版の画面: 料金を表示せず「料金や提供開始の時期は決まり次第」と案内する', !/¥|円|月額/.test(proText) && proText.includes('料金や提供開始の時期は決まり次第お知らせします'), proText.slice(0, 300))
    check('プロ版の画面: 開放リクエストを維持し、契約・お支払い・自動的な契約にならないことを示す', proText.includes('開放をリクエストする') && proText.includes('契約・お支払いは発生せず') && proText.includes('自動的に契約されることはありません'))
    await page.getByTestId('pro-request-button').tap()
    await page.getByText('リクエスト済み').first().waitFor({ timeout: 10000 })
    check('プロ版の画面: 開放リクエストを送信でき、利用権限は変わらない', sql(`select count(*) from pro_unlock_requests where team_id = '${TEAM_B}'`) === '1' && grants() === GRANTS0)
    await ctx.close()
  }

  // ===== 6. 規約・表記の画面(ログイン不要の画面を含む) =====
  {
    const { ctx, page } = await device()
    // 有料機能利用規約・特定商取引法に基づく表記は、決済の提供開始まで非公開(lib/featureFlags.js の PAID_LEGAL_DOCS_PUBLIC。既定のビルド)
    for (const [url, heading] of [['/legal/paid-terms', '有料機能利用規約'], ['/legal/tokushoho', '特定商取引法に基づく表記']]) {
      await page.goto(BASE + url)
      await page.getByRole('heading', { name: 'このページは現在公開していません' }).waitFor({ timeout: 15000 })
      const t = await page.locator('body').textContent()
      check(`${heading}(未確定の文書): URL を直接開いても本文を表示しない・公開していない旨と利用規約・プライバシーポリシーへのリンク`, !t.includes('確定前') && !t.includes('月額') && !t.includes('販売') && t.includes('現在公開していません') && (await page.locator('a[href="/terms"]').count()) >= 1, t.slice(0, 300))
      check(`${heading}(未確定の文書): 開いても匿名アカウントを作らない`, !(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('sb-')))))
    }
    await page.goto(`${BASE}/legal/terms`)
    await page.getByRole('heading', { name: '利用規約', exact: true }).waitFor({ timeout: 15000 })
    const terms = await page.locator('body').textContent()
    check('利用規約(ログイン不要の画面): 表示でき、利用条件のある機能・共有リンク・料金が発生しないことを記載', terms.includes('第5条の2(利用条件のある機能)') && terms.includes('スケジュール共有リンク') && terms.includes('現時点で、利用条件のある機能の利用に料金は発生しません') && !terms.includes('戻る'))
    check('利用規約(ログイン不要の画面): 匿名アカウントを作らない', !(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('sb-')))))
    await page.goto(`${BASE}/legal/privacy`)
    await page.getByRole('heading', { name: 'プライバシーポリシー', exact: true }).waitFor({ timeout: 15000 })
    const pp = await page.locator('body').textContent()
    check('プライバシーポリシー: メモ・公式戦・大会・共有リンクの範囲・ページの表示の記録・保存期間を記載', ['出欠に付けるメモ', '公式戦の日時・場所・対戦相手名', '大会の日時・場所・大会名', '本人確認ではない', '自動的には広がりません', '匿名化された情報ではありません', '永続的な保存を保証するものではありません'].every((k) => pp.includes(k)))
    check('プライバシーポリシー: 旧料金の表示がない', !/200円|月額200/.test(pp))
    await ctx.close()
  }

  // ===== 7. 共有リンク: 同意の画面を出さず、規約・注意書きを確認できる =====
  {
    const owner = tokenOf(U1)
    const created = await rest('/rpc/create_schedule_share', { method: 'POST', body: JSON.stringify({ p_team_id: TEAM, p_kinds: ['attendance'], p_start: jst(), p_end: addDays(jst(), 6), p_event_ids: null, p_title: '', p_deadline: null }) }, owner)
    const tok = created.data?.token ?? created.data?.[0]?.token
    const { ctx, page } = await device()
    await page.goto(`${BASE}/s#${tok}`)
    const pick = page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
    await pick.waitFor({ timeout: 20000 })
    check('共有リンク: 規約の同意の画面を出さない(アカウント・チームへの参加・同意を求めない)', (await page.getByRole('alertdialog').count()) === 0 && !(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('sb-')))))
    await pick.getByText('A選手', { exact: true }).tap()
    const card = page.locator(`#shared-event-${S1}`)
    await card.getByTestId('attendance-note').waitFor({ timeout: 15000 })
    await card.scrollIntoViewIfNeeded()
    await shot(page, '4_共有リンクのメモの注意書き')
    const caution = await card.getByTestId('attendance-note-caution').textContent()
    check('共有リンク: メモの入力欄に、チーム内で共有され、リンクを知っている方も閲覧・変更できることと、入力を控える情報の注意書きを表示する', caution.includes('チーム内で共有され') && caution.includes('このリンクを知っている方') && caution.includes('健康状態や連絡先'), caution)
    check('共有リンク: 画面の下に利用規約・プライバシーポリシーへのリンクがある', (await page.getByRole('link', { name: '利用規約' }).count()) === 1 && (await page.getByRole('link', { name: 'プライバシーポリシー' }).count()) === 1)
    await ctx.close()
    // 通常の出欠の回答(チームの画面)
    const app = await device({ user: U1, team: TEAM, consent: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION } })
    await app.page.goto(`${BASE}/practice/sessions/${S1}`)
    const openBar = app.page.getByTestId('answer-open-bar')
    await openBar.waitFor({ timeout: 20000 })
    await openBar.getByRole('button').tap()
    const picker = app.page.getByRole('dialog').filter({ hasText: 'WHO ARE YOU?' })
    await picker.waitFor({ timeout: 10000 })
    await picker.getByText('A選手', { exact: true }).tap()
    const sheet = app.page.getByRole('dialog').filter({ hasText: 'ATTENDANCE' })
    await sheet.getByTestId('attendance-note').waitFor({ timeout: 15000 })
    await shot(app.page, '5_出欠の回答のメモの注意書き')
    const c2 = await sheet.getByTestId('attendance-note-caution').textContent()
    check('通常の出欠の回答: メモの入力欄に、チーム内で共有されることと入力を控える情報の注意書きを表示する(リンクの案内は出さない)', c2.includes('メモはチーム内で共有されます') && c2.includes('健康状態や連絡先') && !c2.includes('リンク'), c2)
    await sheet.getByRole('button', { name: /: 参加$/ }).tap()
    await sheet.getByTestId('attendance-note').locator('textarea').fill('10分遅れます')
    await sheet.getByTestId('answer-submit-bar').getByRole('button').tap()
    await app.page.getByText('出欠状況を回答しました。').waitFor({ timeout: 10000 }).catch(() => {})
    check('通常の出欠の回答: 回答とメモを保存できる(注意書きの追加で操作は変わらない)', sql(`select response || '|' || note from event_attendance where event_id = '${S1}' and player_id = '${P1}'`) === 'yes|10分遅れます')
    await app.ctx.close()
  }

  // ===== 8. サーバーへの同意の記録の失敗・再試行・重複の防止 =====
  const NEWU = ['00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-0000000000d6', '00000000-0000-0000-0000-0000000000d7', '00000000-0000-0000-0000-0000000000d8', '00000000-0000-0000-0000-0000000000d9']
  const [U4, U5, U6, U7, U8, U9] = NEWU
  sql(`insert into auth.users(id) values ${NEWU.map((u) => `('${u}')`).join(',')} on conflict do nothing; insert into team_members(team_id, user_id) values ${NEWU.map((u) => `('${TEAM}', '${u}')`).join(',')} on conflict do nothing`)
  const rows = (u) => sql(`select count(*) from user_consents where user_id = '${u}' and terms_version = '${TERMS_VERSION}' and privacy_version = '${PRIVACY_VERSION}'`)
  const pending = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('termsAndPrivacyConsentPending') || '[]'))
  const blockConsents = (ctx) => ctx.route('**/rest/v1/user_consents**', (r) => r.abort('internetdisconnected'))
  const unblockConsents = (ctx) => ctx.unroute('**/rest/v1/user_consents**')
  const agreeFast = async (page) => {
    // 文書の確認済みの印を付け、同意の画面を開き直す(確認の流れは 1〜4 で確かめている)
    await page.evaluate(({ t, p }) => { sessionStorage.setItem('viewedTermsVersion', t); sessionStorage.setItem('viewedPrivacyVersion', p) }, { t: TERMS_VERSION, p: PRIVACY_VERSION })
    await page.goto(`${page.__base}/games`)
    await dialog(page).getByRole('checkbox').waitFor({ timeout: 15000 })
    await dialog(page).getByRole('checkbox').tap()
  }
  {
    // 通信の失敗 → 次回の起動で記録し直す
    const { ctx, page } = await device({ user: U4, team: TEAM, consent: old })
    await blockConsents(ctx)
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    await agreeFast(page)
    await dialog(page).getByRole('button', { name: /同意して/ }).tap()
    await sleep(1500)
    const pend = await pending(page)
    check('通信の失敗: 同意の画面は閉じて利用でき、サーバーには記録されず、未記録の同意として端末に残る', !(await dialogOpen(page)) && rows(U4) === '0' && pend.length === 1 && pend[0].userId === U4 && pend[0].terms === TERMS_VERSION && pend[0].privacy === PRIVACY_VERSION, { r: rows(U4), pend })
    await page.reload()
    await sleep(2000)
    check('通信の失敗: 記録に失敗しても、同じ版への同意をもう一度求めない', !(await dialogOpen(page)) && rows(U4) === '0')
    await unblockConsents(ctx)
    await page.reload()
    await sleep(2500)
    check('次回の起動: 未記録の同意をサーバーに記録し直し、未記録の印を消す', rows(U4) === '1' && (await pending(page)).length === 0, { r: rows(U4), p: await pending(page) })
    await page.reload()
    await sleep(2000)
    check('次回の起動: 記録済みの同意を重ねて記録しない', rows(U4) === '1', rows(U4))
    await ctx.close()
  }
  {
    // 通信の復旧(online)で記録し直す
    const { ctx, page } = await device({ user: U5, team: TEAM, consent: old })
    await blockConsents(ctx)
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    await agreeFast(page)
    // 同意のボタンの連続した操作
    await dialog(page).getByRole('button', { name: /同意して/ }).evaluate((b) => { b.click(); b.click(); b.click() })
    await sleep(1500)
    check('連続した操作: 未記録の同意は1件だけ', (await pending(page)).length === 1 && rows(U5) === '0')
    await unblockConsents(ctx)
    await page.evaluate(() => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('online')) })
    await sleep(2500)
    check('通信の復旧: 再読み込みをしなくても記録し直す(連続した呼び出しでも1件)', rows(U5) === '1' && (await pending(page)).length === 0, rows(U5))
    await ctx.close()
  }
  {
    // 同じ端末の複数のタブ
    const { ctx, page } = await device({ user: U6, team: TEAM, consent: old })
    await blockConsents(ctx)
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    const tab2 = await ctx.newPage()
    tab2.on('pageerror', (e) => errors.push(String(e)))
    tab2.__base = BASE
    await tab2.goto(`${BASE}/practice`)
    await dialog(tab2).waitFor({ timeout: 15000 })
    await agreeFast(page)
    await dialog(page).getByRole('button', { name: /同意して/ }).tap()
    await sleep(1500)
    check('複数のタブ: 1つのタブで同意すると、もう1つのタブの同意の画面も閉じる', !(await dialogOpen(page)) && !(await dialogOpen(tab2)))
    await unblockConsents(ctx)
    await Promise.all([page.evaluate(() => window.dispatchEvent(new Event('online'))), tab2.evaluate(() => window.dispatchEvent(new Event('online')))])
    await sleep(3000)
    check('複数のタブ: 2つのタブで同時に記録し直しても、記録は1件', rows(U6) === '1', rows(U6))
    await ctx.close()
  }
  {
    // 匿名アカウントが変わった場合: 前のアカウントの未記録の同意を、新しいアカウントで記録しない
    const { ctx, page } = await device({ user: U7, team: TEAM, consent: old })
    await blockConsents(ctx)
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    await agreeFast(page)
    await dialog(page).getByRole('button', { name: /同意して/ }).tap()
    await sleep(1000)
    await unblockConsents(ctx)
    await page.evaluate(({ token, user }) => localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: token, refresh_token: 'local', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, aud: 'authenticated', role: 'authenticated' } })), { token: tokenOf(U9), user: U9 })
    await page.reload()
    await dialog(page).waitFor({ timeout: 15000 }).catch(() => {})
    await sleep(1500)
    const pend = await pending(page)
    check('匿名アカウントの変更: 前のアカウント(U7)で同意した記録を、新しいアカウント(U9)の同意として扱わず、同意を求める', (await dialogOpen(page)) && rows(U9) === '0', rows(U9))
    check('匿名アカウントの変更: 前のアカウントの未記録の同意は、新しいアカウントで記録しない(端末に残す)', rows(U7) === '0' && pend.some((e) => e.userId === U7), { r7: rows(U7), pend })
    await agreeFast(page)
    await dialog(page).getByRole('button', { name: /同意して/ }).tap()
    await sleep(2000)
    check('匿名アカウントの変更: 新しいアカウントで同意すると、そのアカウントの同意だけを記録する', rows(U9) === '1' && rows(U7) === '0', { r9: rows(U9), r7: rows(U7) })
    await ctx.close()
  }
  {
    // 再同意の画面の背後で、データを変更する通信をしない / 必要な画面には同意の画面を出さない
    const { ctx, page } = await device({ user: U8, team: TEAM, consent: old })
    const writesBehind = []
    page.on('request', (r) => { if (r.method() !== 'GET' && r.method() !== 'HEAD' && /\/rest\/v1\//.test(r.url()) && !/page_views|client_errors|user_consents|\/rpc\/(get_|list_)/.test(r.url())) writesBehind.push(`${r.method()} ${new URL(r.url()).pathname}`) })
    for (const u of [`/practice/schedule?date=${D1}`, `/practice/sessions/${S1}`, '/team', '/games']) {
      await page.goto(BASE + u)
      await dialog(page).waitFor({ timeout: 15000 })
      await sleep(1200)
    }
    check('再同意の画面の背後: データを変更する通信をしない(読み取りの関数・画面の表示の記録を除く)', writesBehind.length === 0, writesBehind)
    for (const [u, h] of [['/contact', 'お問い合わせ'], ['/operator', '運用元情報']]) {
      await page.goto(BASE + u)
      await sleep(1500)
      check(`必要な画面: ${h}の画面では同意の画面を出さない`, !(await dialogOpen(page)))
    }
    await ctx.close()
  }

  // ===== 9. Preview: 同意・再同意の流れは端末の中で確かめられ、サーバー(本番DB)には記録しない =====
  {
    process.env.VERCEL_ENV = 'preview'
    const PREVIEW = 'http://localhost:5322'
    const envP = mkdtempSync(path.join(tmpdir(), 'consent-preview-env-'))
    writeFileSync(path.join(envP, '.env'), `VITE_SUPABASE_URL=${PREVIEW}\nVITE_SUPABASE_ANON_KEY=${jwt({ role: 'anon' })}\n`)
    const pv = await createServer({ envDir: envP, logLevel: 'error', server: { port: 5322, strictPort: true, proxy: { '/rest/v1': { target: REST, rewrite: (p) => p.replace(/^\/rest\/v1/, '') } } } })
    await pv.listen()
    delete process.env.VERCEL_ENV
    try {
      const PU = '00000000-0000-0000-0000-0000000000da'
      sql(`insert into auth.users(id) values ('${PU}') on conflict do nothing; insert into team_members(team_id, user_id) values ('${TEAM}', '${PU}') on conflict do nothing`)
      const { ctx, page } = await device({ user: PU, team: TEAM, consent: old, base: PREVIEW })
      const consentPosts = []
      const logPosts = []
      page.on('request', (r) => { if (/user_consents/.test(r.url())) consentPosts.push(`${r.method()} ${r.url()}`) })
      page.on('request', (r) => { if (/page_views|client_errors/.test(r.url())) logPosts.push(`${r.method()} ${new URL(r.url()).pathname}`) })
      const pvBefore = sql(`select count(*) from page_views where user_id = '${PU}'`)
      await page.goto(`${PREVIEW}/games`)
      await dialog(page).waitFor({ timeout: 20000 })
      check('Preview(既存の利用者): 改定の再同意の画面を表示できる', (await dialog(page).textContent()).includes('改定'))
      await viewDocsAndAgree(page)
      await page.reload()
      await sleep(2000)
      check('Preview(既存の利用者): 同意すると端末に記録され、繰り返し求めない', !(await dialogOpen(page)))
      check('Preview(既存の利用者): サーバーの同意の記録(本番DBに相当)へ書き込まない・未記録として残さない', consentPosts.length === 0 && rows(PU) === '0' && (await pending(page)).length === 0, { consentPosts, r: rows(PU) })
      const debugLogs = []
      page.on('console', (m) => { if (m.text().includes('[preview]')) debugLogs.push(m.text()) })
      await page.goto(`${PREVIEW}/practice/sessions/${S1}`)
      await page.getByText('区民体育館').first().waitFor({ timeout: 15000 }).catch(() => {})
      await page.evaluate(() => setTimeout(() => { throw new Error('LOGTEST preview error') }))
      await page.evaluate(() => { Promise.reject(new Error('LOGTEST preview rejection')) })
      await sleep(1500)
      check('Preview: 画面の表示の記録(page_views)・エラーの記録(client_errors)を本番DBに相当するサーバーへ書き込まない', logPosts.length === 0 && sql(`select count(*) from page_views where user_id = '${PU}'`) === pvBefore && sql(`select count(*) from client_errors where user_id = '${PU}'`) === '0', logPosts)
      check('Preview: 記録しない内容は、ブラウザのコンソールで確かめられる', debugLogs.some((t) => t.includes('page_views')) && debugLogs.some((t) => t.includes('client_errors')), debugLogs.slice(0, 3))
      check('Preview: 通常の画面(練習予定の詳細)は従来どおり表示できる(利用権限は変わらない)', (await page.getByText('区民体育館').count()) > 0 && grants() === GRANTS0)
      await ctx.close()
      const fresh = await device({ base: PREVIEW })
      fresh.page.on('request', (r) => { if (/user_consents/.test(r.url())) consentPosts.push(`${r.method()} ${r.url()}`) })
      await fresh.page.goto(`${PREVIEW}/onboarding`)
      await dialog(fresh.page).waitFor({ timeout: 20000 })
      await viewDocsAndAgree(fresh.page)
      check('Preview(新規の利用者): 初回の同意の流れを確かめられ、サーバーへ書き込まない', !(await dialogOpen(fresh.page)) && consentPosts.length === 0 && (await pending(fresh.page)).length === 0, consentPosts)
      await fresh.ctx.close()
    } finally {
      await pv.close()
    }
  }

  // ===== 10. チームの招待URL: 未同意の場合は同意のあとに参加する(同意済みの場合は従来どおり自動で参加する) =====
  const INVITE = 'Lc-_invite-token-for-consent-test_0001-Ab'
  sql(`update teams set share_token_hash = encode(extensions.digest('${INVITE}', 'sha256'), 'hex') where id = '${TEAM_B}'`)
  const IU = ['c3', 'c4', 'c5', 'c6', 'c7', 'c8'].map((x) => `00000000-0000-0000-0000-0000000000${x}`)
  const [UC3, UC4, UC5, UC6, UC7, UC8] = IU
  sql(`insert into auth.users(id) values ${IU.map((u) => `('${u}')`).join(',')} on conflict do nothing; delete from team_members where user_id in (${IU.map((u) => `'${u}'`).join(',')}); delete from user_consents where user_id in (${IU.map((u) => `'${u}'`).join(',')})`)
  const joinedB = (u) => sql(`select count(*) from team_members where user_id = '${u}' and team_id = '${TEAM_B}'`)
  // ローカルには認証のサーバーがないため、端末のセッションの確認(GET /auth/v1/user)だけを本物と同じ形で返す
  const mockAuthUser = (ctx, u) => ctx.route('**/auth/v1/user', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: u, aud: 'authenticated', role: 'authenticated' }) }))
  const watchJoin = (page) => {
    const log = []
    page.on('request', (r) => {
      if (/\/rpc\/redeem_share_token/.test(r.url())) log.push('redeem')
      if (/\/auth\/v1\/signup|\/auth\/v1\/token\?grant_type=anonymous/.test(r.url())) log.push('signup')
    })
    return log
  }
  const markViewed = (page) => page.evaluate(({ t, p }) => { sessionStorage.setItem('viewedTermsVersion', t); sessionStorage.setItem('viewedPrivacyVersion', p) }, { t: TERMS_VERSION, p: PRIVACY_VERSION })
  const current = { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, agreedAt: new Date().toISOString() }
  {
    // 未同意(匿名アカウントあり): 同意の画面 → 文書の確認から戻っても招待情報は残る → 同意のあとに参加
    const { ctx, page } = await device({ user: UC3 })
    await mockAuthUser(ctx, UC3)
    const log = watchJoin(page)
    await page.goto(`${BASE}/t/${INVITE}`)
    await dialog(page).waitFor({ timeout: 15000 })
    await sleep(1500)
    const text = (await dialog(page).textContent()) ?? ''
    check('招待URL(未同意): 同意の画面を表示し、同意の前にチームへの参加の処理(redeem_share_token)をしない', log.length === 0 && joinedB(UC3) === '0' && page.url().endsWith(`/t/${INVITE}`), { log, j: joinedB(UC3) })
    check('招待URL(未同意): 初めての利用者には「改定」ではなく初回の同意の文言を表示する', text.includes('利用規約・プライバシーポリシーへの同意') && !text.includes('改定'), text.slice(0, 120))
    await shot(page, '10_invite_consent')
    await viewDocsAndAgree(page) // 利用規約・プライバシーポリシーを開いて戻る(招待URLに戻る)
    await page.waitForURL('**/games', { timeout: 20000 }).catch(() => {})
    await sleep(1500)
    check('招待URL(未同意): 文書を確認して戻っても招待情報は失われず、同意のあとに参加して GAMES へ進む', joinedB(UC3) === '1' && page.url().includes('/games') && !(await dialogOpen(page)), { j: joinedB(UC3), url: page.url() })
    check('招待URL(未同意): 参加の処理は1回だけ・参加したアカウントの同意として記録する', log.filter((x) => x === 'redeem').length === 1 && rows(UC3) === '1', { log, r: rows(UC3) })
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
    check('招待URL(未同意): 同意を待つ間に、招待トークンを端末の保存領域に残さない(参加後の控え shareUrls を除く)', !JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(stored)).filter(([k]) => !/shareUrl/i.test(k)))).includes(INVITE))
    await ctx.close()
  }
  {
    // 未同意(匿名アカウントなし=新しい端末): 同意の前に匿名アカウントを作らない
    const { ctx, page } = await device()
    const log = watchJoin(page)
    await page.goto(`${BASE}/t/${INVITE}`)
    await dialog(page).waitFor({ timeout: 15000 })
    await sleep(1500)
    check('招待URL(新しい端末・未同意): 同意の前に匿名アカウントの作成・参加の処理をしない', log.length === 0, log)
    await markViewed(page)
    await page.reload()
    await dialog(page).getByRole('checkbox').waitFor({ timeout: 15000 })
    await dialog(page).getByRole('checkbox').tap()
    await dialog(page).getByRole('button', { name: /同意して/ }).tap()
    await sleep(2500)
    check('招待URL(新しい端末): 同意のあとに匿名アカウントの作成を始める(ローカルには認証のサーバーがないため、作成の開始までを確認)', log[0] === 'signup' && !log.includes('redeem'), log)
    await ctx.close()
  }
  {
    // 同意のボタンの連続した操作でも参加の処理は1回
    const { ctx, page } = await device({ user: UC4 })
    await mockAuthUser(ctx, UC4)
    const log = watchJoin(page)
    await page.goto(`${BASE}/t/${INVITE}`)
    await dialog(page).waitFor({ timeout: 15000 })
    await markViewed(page)
    await page.reload()
    await dialog(page).getByRole('checkbox').waitFor({ timeout: 15000 })
    await dialog(page).getByRole('checkbox').tap()
    await dialog(page).getByRole('button', { name: /同意して/ }).evaluate((b) => { b.click(); b.click(); b.click() })
    await page.waitForURL('**/games', { timeout: 20000 }).catch(() => {})
    await sleep(1500)
    check('招待URL: 同意のボタンの連続した操作でも、参加の処理・同意の記録は1回', log.filter((x) => x === 'redeem').length === 1 && joinedB(UC4) === '1' && rows(UC4) === '1', { log, r: rows(UC4) })
    await ctx.close()
  }
  {
    // ?t= 経由(アクティブなチームがない状態で ?t= 付きで開いた場合)
    const { ctx, page } = await device({ user: UC5 })
    await mockAuthUser(ctx, UC5)
    const log = watchJoin(page)
    await page.goto(`${BASE}/onboarding?t=${INVITE}`)
    await dialog(page).waitFor({ timeout: 15000 })
    await sleep(1200)
    check('招待(?t= 経由・未同意): 同意の前に参加の処理をしない', log.length === 0 && joinedB(UC5) === '0', log)
    await markViewed(page)
    await page.reload()
    await dialog(page).getByRole('checkbox').waitFor({ timeout: 15000 })
    await dialog(page).getByRole('checkbox').tap()
    await dialog(page).getByRole('button', { name: /同意して/ }).tap()
    await page.waitForURL('**/games', { timeout: 20000 }).catch(() => {})
    await sleep(1200)
    check('招待(?t= 経由): 同意のあとに参加して GAMES へ進む', joinedB(UC5) === '1' && page.url().includes('/games') && log.filter((x) => x === 'redeem').length === 1, { log, url: page.url() })
    await ctx.close()
  }
  {
    // 最新の版に同意済み: 従来どおり確認なしで自動で参加する
    const { ctx, page } = await device({ user: UC6, consent: current })
    await mockAuthUser(ctx, UC6)
    let shown = false
    page.on('framenavigated', async () => { if (await dialogOpen(page).catch(() => false)) shown = true })
    await page.goto(`${BASE}/t/${INVITE}`)
    await page.waitForURL('**/games', { timeout: 20000 }).catch(() => {})
    await sleep(1500)
    check('招待URL(同意済み): 同意の画面・追加の操作なしで自動で参加し、GAMES へ進む', joinedB(UC6) === '1' && page.url().includes('/games') && !shown && !(await dialogOpen(page)), { j: joinedB(UC6), url: page.url() })
    await ctx.close()
  }
  {
    // 別の匿名アカウントで同意した記録は流用しない
    const { ctx, page } = await device({ user: UC7, consent: current })
    await ctx.addInitScript(({ k, other }) => { if (!sessionStorage.getItem('__bound')) { sessionStorage.setItem('__bound', '1'); localStorage.setItem(k, JSON.stringify({ agreedAt: new Date().toISOString(), userId: other })) } }, { k: `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`, other: U1 })
    await mockAuthUser(ctx, UC7)
    const log = watchJoin(page)
    await page.goto(`${BASE}/t/${INVITE}`)
    await dialog(page).waitFor({ timeout: 15000 }).catch(() => {})
    await sleep(1500)
    check('招待URL: 別の匿名アカウントで同意した記録は流用せず、このアカウントで同意を求める(参加はしない)', (await dialogOpen(page)) && log.length === 0 && joinedB(UC7) === '0', { log })
    await ctx.close()
  }

  const seedPending = (ctx, list, extra = {}) => ctx.addInitScript(({ list, extra }) => {
    if (sessionStorage.getItem('__pend')) return
    sessionStorage.setItem('__pend', '1')
    if (localStorage.getItem('__pend')) return
    localStorage.setItem('__pend', '1')
    localStorage.setItem('termsAndPrivacyConsentPending', JSON.stringify(list))
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v)
  }, { list, extra })
  // ===== 10b. 同意処理の残確認(第3版レビュー) =====
  {
    // セッションがない(以前の匿名アカウントのセッションが失われた)端末で、以前のアカウントの同意を流用しない
    const OLDU = '00000000-0000-0000-0000-0000000000cf'
    const { ctx, page } = await device({ consent: current })
    await ctx.addInitScript(({ k, u }) => { if (!sessionStorage.getItem('__old')) { sessionStorage.setItem('__old', '1'); localStorage.setItem(k, JSON.stringify({ agreedAt: new Date().toISOString(), userId: u })) } }, { k: `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`, u: OLDU })
    const log = watchJoin(page)
    await page.goto(`${BASE}/t/${INVITE}`)
    await dialog(page).waitFor({ timeout: 15000 }).catch(() => {})
    await sleep(2000)
    check('残確認: セッションがない端末では、以前の匿名アカウントで同意した記録を流用せず同意を求める(匿名アカウントの作成・参加をしない)', (await dialogOpen(page)) && log.length === 0, { log, open: await dialogOpen(page) })
    await page.goto(`${BASE}/onboarding`)
    await dialog(page).waitFor({ timeout: 15000 }).catch(() => {})
    check('残確認: セッションがない端末のオンボーディングでも、以前のアカウントの同意を流用しない', await dialogOpen(page))
    await ctx.close()
  }
  {
    // 同じアカウント・同じ版なら繰り返し求めない(仕様の維持)
    const { ctx, page } = await device({ user: U1, team: TEAM, consent: current })
    await ctx.addInitScript(({ k, u }) => localStorage.setItem(k, JSON.stringify({ agreedAt: new Date().toISOString(), userId: u })), { k: `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`, u: U1 })
    await page.goto(`${BASE}/games`)
    await sleep(2000)
    await page.goto(`${BASE}/onboarding?add=1`)
    await sleep(1500)
    check('残確認: 同じ端末・同じアカウント・同じ版では、同意の画面を繰り返し表示しない(GAMES・オンボーディング)', !(await dialogOpen(page)))
    await ctx.close()
  }
  {
    // claimUnbound: 別の匿名アカウントに結び付いた未記録の同意を、ログイン中のアカウントに付け替えない。アカウントのない時点の同意だけを結び付ける
    const OLDU = '00000000-0000-0000-0000-0000000000ce'
    const NEWU2 = '00000000-0000-0000-0000-0000000000cd'
    sql(`insert into auth.users(id) values ('${NEWU2}') on conflict do nothing; delete from user_consents where user_id in ('${OLDU}', '${NEWU2}')`)
    const { ctx, page } = await device({ user: NEWU2, team: TEAM, consent: current })
    await seedPending(ctx, [
      { userId: OLDU, terms: TERMS_VERSION, privacy: PRIVACY_VERSION, agreedAt: '2026-12-07T00:00:00.000Z' },
      { userId: null, terms: TERMS_VERSION, privacy: PRIVACY_VERSION, agreedAt: '2026-12-07T00:00:01.000Z' },
    ], { [`termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`]: JSON.stringify({ agreedAt: '2026-12-07T00:00:01.000Z', userId: null }) })
    await page.goto(`${BASE}/games`)
    await sleep(3000)
    const pend = await pending(page)
    check('残確認(claimUnbound): 以前のアカウントの未記録の同意は付け替えず、そのアカウントでも記録しない(端末に残す)', pend.length === 1 && pend[0].userId === OLDU && sql(`select count(*) from user_consents where user_id = '${OLDU}'`) === '0', pend)
    check('残確認(claimUnbound): アカウントのない時点の同意だけを、ログイン中のアカウントに結び付けて1件記録する', rows(NEWU2) === '1', rows(NEWU2))
    await ctx.close()
  }

  // ===== 11. 記録(page_views・client_errors)の秘密情報の伏せ字(ローカル=本番と同じ扱いで記録する) =====
  {
    // 無効な招待リンク: 従来どおりエラーを表示し、その画面で起きたエラーの記録に招待トークンを残さない
    const BAD = 'Zz-_not-a-valid-invite-token_for-test-9999'
    const { ctx, page } = await device({ user: UC8, consent: current })
    await mockAuthUser(ctx, UC8)
    await page.goto(`${BASE}/t/${BAD}`)
    await page.getByText('このリンクは無効です').waitFor({ timeout: 15000 }).catch(() => {})
    check('無効な招待リンク: 従来どおりエラーを表示し、参加しない', (await page.getByText('このリンクは無効です').count()) > 0 && sql(`select count(*) from team_members where user_id = '${UC8}'`) === '0')
    await page.evaluate(({ bad, share }) => {
      setTimeout(() => { throw new Error(`LOGTEST Failed to fetch ${location.origin}/t/${bad}?t=${bad} ${location.origin}/s#${share} user@example.com "入力された秘密のメモ"`) })
      Promise.reject(Object.assign(new Error(`LOGTEST duplicate key value "入力された秘密のメモ"`), { code: '23505', details: 'Key (name)=(入力された秘密のメモ) already exists.', hint: null }))
    }, { bad: BAD, share: 'Sh-_schedule-share-token-for-test_0000001' })
    await sleep(2000)
    const errRows = sql(`select path || ' || ' || message || ' || ' || coalesce(stack, '') from client_errors where user_id = '${UC8}' order by created_at`)
    check('エラーの記録: 招待URLの画面で起きたエラーも記録する(エラーの記録は無効にしない)', sql(`select count(*) from client_errors where user_id = '${UC8}'`) === '2', errRows.slice(0, 300))
    check('エラーの記録: 画面のパスは /t/:token(招待トークンを残さない)', sql(`select string_agg(distinct path, ',') from client_errors where user_id = '${UC8}'`) === '/t/:token')
    check('エラーの記録: 本文・スタックに招待トークン・?t=・スケジュール共有トークン・メールアドレス・入力値を残さない', !errRows.includes('Zz-_not') && !errRows.includes('Sh-_schedule') && !errRows.includes('user@example.com') && !errRows.includes('秘密'), errRows.slice(0, 400))
    check('エラーの記録: DB のエラーはコードと本文だけ(details などの生の応答は送らない)', errRows.includes('[DB 23505]') && !errRows.includes('already exists'), errRows.slice(0, 400))
    await ctx.close()
  }
  {
    // 通常のエラーの記録は維持(画面の種別・エラーの種類・スタック)
    const { ctx, page } = await device({ user: U1, team: TEAM, consent: current })
    await ctx.addInitScript(({ k, u }) => localStorage.setItem(k, JSON.stringify({ agreedAt: new Date().toISOString(), userId: u })), { k: `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`, u: U1 })
    await page.goto(`${BASE}/practice/sessions/${S1}`)
    await page.getByText('区民体育館').first().waitFor({ timeout: 15000 }).catch(() => {})
    await page.evaluate(() => setTimeout(() => { throw new TypeError("LOGTEST Cannot read properties of undefined (reading 'name')") }))
    await sleep(1500)
    const row = sql(`select path || ' || ' || message || ' || ' || (stack is not null)::text from client_errors where user_id = '${U1}' order by created_at desc limit 1`)
    check('エラーの記録: 通常のエラーは画面の種別・エラーの本文・スタックを記録する(練習予定のIDは伏せる)', row === "/practice/sessions/:id || Uncaught TypeError: LOGTEST Cannot read properties of undefined (reading 'name') || true", row)
    check('画面の表示の記録: 練習予定の詳細は /practice/sessions/:id で記録する(IDを残さない)', sql(`select count(*) from page_views where user_id = '${U1}' and path = '/practice/sessions/:id'`) !== '0')
    check('画面の表示の記録: 招待URLのトークン・個別のIDを含むパスがない(このテストで記録した分)', sql(`select count(*) from page_views where (path like '/t/%' and path <> '/t/:token') or path ~ '[0-9a-f]{8}-[0-9a-f]{4}-'`) === '0' && sql(`select count(*) from client_errors where (path like '/t/%' and path <> '/t/:token') or path ~ '[0-9a-f]{8}-[0-9a-f]{4}-'`) === '0')
    await ctx.close()
  }

  // ===== 12. 未記録の同意の保全と、複数のタブの競合 =====
  const WU = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7'].map((x) => `00000000-0000-0000-0000-0000000000${x}`)
  const [W1, W2, W3, W4, W5, W6, W7] = WU
  sql(`insert into auth.users(id) values ${WU.map((u) => `('${u}')`).join(',')} on conflict do nothing; insert into team_members(team_id, user_id) values ${WU.map((u) => `('${TEAM}', '${u}')`).join(',')} on conflict do nothing`)
  const allRows = (u) => sql(`select count(*) from user_consents where user_id = '${u}'`)
  const openGate = async (page) => {
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    await markViewed(page)
    await page.reload()
    await dialog(page).getByRole('checkbox').waitFor({ timeout: 15000 })
    await dialog(page).getByRole('checkbox').tap()
  }
  const agreeBtn = (page) => dialog(page).getByRole('button', { name: /同意して/ })
  {
    // 複数のタブで同時に同意する
    const { ctx, page } = await device({ user: W1, team: TEAM, consent: old })
    await blockConsents(ctx)
    const tab2 = await ctx.newPage()
    tab2.on('pageerror', (e) => errors.push(String(e)))
    await openGate(page)
    await openGate(tab2)
    // 同意のボタンを2つのタブで同時に押す(先に押した方の同意で、もう一方の画面は閉じることがあるため、ボタンを先に取得して同時に押す)。
    // あわせて、未記録の一覧への追加(saveConsent)も2つのタブから同時に実行する
    const [h1, h2] = [await agreeBtn(page).elementHandle(), await agreeBtn(tab2).elementHandle()]
    await Promise.all([h1.evaluate((b) => b.click()), h2.evaluate((b) => b.click()), ...[page, tab2].map((t) => t.evaluate(async (u) => { const m = await import('/src/lib/consent.js'); await Promise.all([m.saveConsent(u), m.saveConsent(u)]) }, W1))])
    await sleep(1500)
    const pend = await pending(page)
    check('複数のタブで同時に同意: 未記録の同意は1件(上書き・消失・重複なし)', pend.length === 1 && pend[0].userId === W1, pend)
    await unblockConsents(ctx)
    await Promise.all([page.evaluate(() => window.dispatchEvent(new Event('online'))), tab2.evaluate(() => window.dispatchEvent(new Event('online')))])
    await sleep(3000)
    check('複数のタブで同時に同意: 記録し直しても1件', rows(W1) === '1' && (await pending(page)).length === 0, rows(W1))
    await ctx.close()
  }
  {
    // 未記録の同意の記録中に、別のタブで新しい同意を記録する
    const { ctx, page } = await device({ user: W2, team: TEAM, consent: old })
    await seedPending(ctx, [{ userId: W2, terms: 'test-old-t', privacy: 'test-old-p', agreedAt: '2026-01-01T00:00:00.000Z' }])
    let slowed = 0
    await ctx.route('**/rest/v1/user_consents**', async (r) => {
      if (r.request().method() === 'POST' && slowed++ === 0) await sleep(3000)
      await r.continue()
    })
    await page.goto(`${BASE}/games`) // 起動時の記録し直し(古い版の未記録の同意。通信を遅くしている)
    await dialog(page).waitFor({ timeout: 15000 })
    const tab2 = await ctx.newPage()
    tab2.on('pageerror', (e) => errors.push(String(e)))
    await openGate(tab2)
    await agreeBtn(tab2).tap() // 記録の通信中に、別のタブで最新の版に同意
    await sleep(6000)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await sleep(2000)
    check('記録の通信中に別のタブで同意: どちらの同意も失われずに記録される', allRows(W2) === '2' && rows(W2) === '1' && (await pending(page)).length === 0, { all: allRows(W2), p: await pending(page) })
    await ctx.close()
  }
  {
    // アカウントがない時点の同意の、匿名アカウントへの結び付けが複数のタブで同時に実行される
    const { ctx, page } = await device({ user: W3, team: TEAM, consent: current })
    const vk = `termsAndPrivacyConsent:${TERMS_VERSION}|${PRIVACY_VERSION}`
    await seedPending(ctx, [{ userId: null, terms: TERMS_VERSION, privacy: PRIVACY_VERSION, agreedAt: '2026-12-07T00:00:00.000Z' }], { [vk]: JSON.stringify({ agreedAt: '2026-12-07T00:00:00.000Z', userId: null }) })
    await blockConsents(ctx)
    const tab2 = await ctx.newPage()
    await Promise.all([page.goto(`${BASE}/games`), tab2.goto(`${BASE}/team`)])
    await sleep(2500)
    const pend = await pending(page)
    const rec = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), vk)
    check('結び付けの同時実行: 未記録の同意は1件だけで、ログイン中のアカウントに結び付く', pend.length === 1 && pend[0].userId === W3 && rec.userId === W3, { pend, rec })
    await unblockConsents(ctx)
    await Promise.all([page.evaluate(() => window.dispatchEvent(new Event('online'))), tab2.evaluate(() => window.dispatchEvent(new Event('online')))])
    await sleep(3000)
    check('結び付けの同時実行: 記録は1件', rows(W3) === '1' && (await pending(page)).length === 0, rows(W3))
    await ctx.close()
  }
  {
    // 記録の途中で匿名アカウントが変わった場合: 別のアカウントの同意を記録しない
    const { ctx, page } = await device({ user: W4, team: TEAM, consent: current })
    await seedPending(ctx, [{ userId: U9, terms: TERMS_VERSION, privacy: PRIVACY_VERSION, agreedAt: '2026-12-07T00:00:00.000Z' }])
    await page.goto(`${BASE}/games`)
    await sleep(1500)
    // ログイン中のアカウント(W4)と違うアカウント(U9)の記録を直接求めても、記録しない(端末に残す)
    const r9before = allRows(U9)
    await page.evaluate(async (u) => { const m = await import('/src/lib/consent.js'); await m.syncPendingConsents(u) }, U9)
    await sleep(1000)
    check('アカウントの変更: ログイン中でないアカウントの未記録の同意は、記録の処理を呼ばれても記録せず端末に残す', allRows(U9) === r9before && (await pending(page)).some((e) => e.userId === U9))
    await ctx.close()
  }
  {
    // 未記録の同意が10件を超える
    const { ctx, page } = await device({ user: W5, team: TEAM, consent: old })
    const many = Array.from({ length: 12 }, (_, i) => ({ userId: W5, terms: `test-t-${i}`, privacy: `test-p-${i}`, agreedAt: '2026-01-01T00:00:00.000Z' }))
    await seedPending(ctx, many)
    await blockConsents(ctx)
    await openGate(page)
    await agreeBtn(page).tap()
    await sleep(1500)
    check('10件を超える未記録の同意: 件数を理由に切り捨てない(13件)', (await pending(page)).length === 13, (await pending(page)).length)
    await unblockConsents(ctx)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await sleep(5000)
    check('10件を超える未記録の同意: 通信の復旧ですべて記録し、記録できたものだけを消す', allRows(W5) === '13' && (await pending(page)).length === 0, { all: allRows(W5), p: (await pending(page)).length })
    await ctx.close()
  }
  {
    // 端末への保存に失敗する(未記録の一覧を保存できない)
    const { ctx, page } = await device({ user: W6, team: TEAM, consent: old })
    await ctx.addInitScript(() => {
      const orig = Storage.prototype.setItem
      Storage.prototype.setItem = function (k, v) {
        if (k === 'termsAndPrivacyConsentPending') throw new DOMException('QuotaExceededError', 'QuotaExceededError')
        return orig.call(this, k, v)
      }
    })
    const warns = []
    page.on('console', (m) => { if (m.type() === 'warning') warns.push(m.text()) })
    await blockConsents(ctx)
    await openGate(page)
    await agreeBtn(page).tap()
    await sleep(1500)
    check('端末への保存の失敗: 同意の画面は閉じて利用でき、記録が保証されないことを警告する', !(await dialogOpen(page)) && warns.some((t) => t.includes('保証されません')) && (await pending(page)).length === 0, warns)
    await unblockConsents(ctx)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await sleep(2500)
    check('端末への保存の失敗: 画面を開いている間に通信が戻れば、タブの中の控えから記録する', rows(W6) === '1', rows(W6))
    await ctx.close()
  }
  {
    // Web Locks を利用できない環境
    const { ctx, page } = await device({ user: W7, team: TEAM, consent: old })
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined, configurable: true }))
    await blockConsents(ctx)
    const tab2 = await ctx.newPage()
    tab2.on('pageerror', (e) => errors.push(String(e)))
    await openGate(page)
    await openGate(tab2)
    // 同意のボタンを2つのタブで同時に押す(先に押した方の同意で、もう一方の画面は閉じることがあるため、ボタンを先に取得して同時に押す)。
    // あわせて、未記録の一覧への追加(saveConsent)も2つのタブから同時に実行する
    const [h1, h2] = [await agreeBtn(page).elementHandle(), await agreeBtn(tab2).elementHandle()]
    await Promise.all([h1.evaluate((b) => b.click()), h2.evaluate((b) => b.click()), ...[page, tab2].map((t) => t.evaluate(async (u) => { const m = await import('/src/lib/consent.js'); await Promise.all([m.saveConsent(u), m.saveConsent(u)]) }, W7))])
    await sleep(1500)
    const noLocks = await page.evaluate(() => !navigator.locks)
    const pend = await pending(page)
    check('Web Locks なし: 同時に同意しても未記録の同意を失わない(1件)', noLocks && pend.length === 1 && pend[0].userId === W7, pend)
    await unblockConsents(ctx)
    await Promise.all([page.evaluate(() => window.dispatchEvent(new Event('online'))), tab2.evaluate(() => window.dispatchEvent(new Event('online')))])
    await sleep(3000)
    const n = rows(W7)
    check(`Web Locks なし: 同時に記録し直しても未記録の同意は記録される(記録の件数: ${n}。DB の一意の制約がないため、2件になる可能性は残る)`, (n === '1' || n === '2') && (await pending(page)).length === 0, n)
    console.log(`INFO | Web Locks なしの同時の記録し直しの件数: ${n}`)
    await ctx.close()
  }

  const realErrors = errors.filter((e) => !e.includes('LOGTEST') && !e.includes('Object'))
  check('画面のエラーがない(記録のテストで意図的に起こしたエラーを除く)', realErrors.length === 0, realErrors)
  // ===== プライバシーポリシーの新版(いいねの記載。VITE_PRIVACY_NEXT=enabled のビルドだけ) =====
  //   実行: VITE_PRIVACY_NEXT=enabled node tests/schedule/consent.mjs(046 を適用したDBでは、いいねの同意の条件も確かめる)
  if (process.env.VITE_PRIVACY_NEXT === 'enabled') {
    const NX = ['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2']
    sql(`insert into auth.users(id) values ${NX.map((u) => `('${u}')`).join(',')} on conflict do nothing; insert into team_members(team_id, user_id) values ${NX.map((u) => `('${TEAM}', '${u}')`).join(',')} on conflict do nothing;
         delete from user_consents where user_id in (${NX.map((u) => `'${u}'`).join(',')});
         insert into user_consents(user_id, terms_version, privacy_version) select u, '2026-12-07', '2026-12-07-3' from unnest(array[${NX.map((u) => `'${u}'::uuid`).join(',')}]) u`)
    const cur = { termsVersion: '2026-12-07', privacyVersion: '2026-12-07-3', agreedAt: '2026-12-09T00:10:00.000Z' }
    check('新版: 版は 2026-12-07-3 ではない(新版の版でビルドしている)', PRIVACY_VERSION !== '2026-12-07-3', PRIVACY_VERSION)
    const { ctx, page } = await device({ user: NX[0], team: TEAM, consent: cur })
    await page.goto(`${BASE}/games`)
    await dialog(page).waitFor({ timeout: 15000 })
    check('新版: 2026-12-07-3 に同意済みの利用者に、改定の再同意を求める', (await dialog(page).textContent()).includes('改定'))
    await dialog(page).getByText('プライバシーポリシーを確認する').tap()
    await page.getByRole('heading', { name: 'プライバシーポリシー', exact: true }).waitFor({ timeout: 10000 })
    await sleep(500)
    const pp = await page.locator('main, body').first().textContent()
    check('新版: 同意の画面から開くプライバシーポリシーは新版(いいねの取得情報・利用目的・公開範囲・保存と削除の条件・版)', ['(8) お知らせへの「いいね」に関する情報', '操作回数の記録', 'いいね」の登録・取り消しおよび件数の表示', 'どの利用者・チームが「いいね」をしたかは', '10分の区切りを過ぎても自動では削除されず', `版: ${PRIVACY_VERSION}`].every((t) => pp.includes(t)), pp.slice(0, 200))
    await shot(page, 'privacy_next')
    await page.goBack()
    await viewDocsAndAgree(page)
    check('新版: 同意すると利用でき、新版への同意をサーバーに追記する(2026-12-07-3 の記録は残す)', !(await dialogOpen(page)) && consents(NX[0]) === `2|2026-12-07/2026-12-07-3,${TERMS_VERSION}/${PRIVACY_VERSION}`, consents(NX[0]))
    await page.goto(`${BASE}/privacy-policy/${PRIVACY_VERSION}`)
    await page.getByRole('heading', { name: 'プライバシーポリシー', exact: true }).waitFor({ timeout: 10000 })
    check('新版: 版ごとのURLでも新版を表示する', (await page.locator('body').textContent()).includes('お知らせへの「いいね」に関する情報'))
    await page.goto(`${BASE}/privacy-policy/2026-12-07-3`)
    await page.getByRole('heading', { name: /プライバシーポリシー/ }).first().waitFor({ timeout: 10000 })
    check('新版: 2026-12-07-3 の版ごとのページは変えない(いいねの記載なし)', !(await page.locator('body').textContent()).includes('いいね'))
    await ctx.close()
    if (sql(`select to_regclass('public.announcement_like_settings') is not null`) === 't') {
      sql(`update announcement_like_settings set required_terms_version = '${TERMS_VERSION}', required_privacy_version = '${PRIVACY_VERSION}', writes_enabled = true`)
      const like = async (u) => (await rest('/rpc/set_announcement_like', { method: 'POST', body: JSON.stringify({ p_announcement_id: '2026-12-08-update', p_liked: true }) }, tokenOf(u))).data?.[0]?.status
      check('新版といいね: 新版に同意した利用者はいいねできる・2026-12-07-3 だけに同意した利用者は consent_required', (await like(NX[0])) === 'ok' && (await like(NX[1])) === 'consent_required')
      sql(`delete from announcement_likes where user_id in (${NX.map((u) => `'${u}'`).join(',')}); delete from announcement_like_calls where user_id in (${NX.map((u) => `'${u}'`).join(',')});
           update announcement_like_settings set required_terms_version = '2026-12-07', required_privacy_version = '2026-12-07-3', writes_enabled = false`)
    }
  }
} catch (e) {
  check('操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 600))
} finally {
  sql(`update paid_features set is_public = false where key = 'schedule'`)
  await browser.close()
  await vite.close()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)
