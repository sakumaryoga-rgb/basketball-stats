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
    for (const [url, heading] of [['/legal/paid-terms', '有料機能利用規約'], ['/legal/tokushoho', '特定商取引法に基づく表記']]) {
      await page.goto(BASE + url)
      await page.getByRole('heading', { name: heading }).first().waitFor({ timeout: 15000 })
      const t = await page.locator('body').textContent()
      check(`${heading}: 旧料金(200円)を表示せず、確定前・提供開始前・料金未定と示す`, !/200円|200\(/.test(t) && t.includes('確定前') && t.includes('未定'), t.slice(0, 300))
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
      page.on('request', (r) => { if (/user_consents/.test(r.url())) consentPosts.push(`${r.method()} ${r.url()}`) })
      await page.goto(`${PREVIEW}/games`)
      await dialog(page).waitFor({ timeout: 20000 })
      check('Preview(既存の利用者): 改定の再同意の画面を表示できる', (await dialog(page).textContent()).includes('改定'))
      await viewDocsAndAgree(page)
      await page.reload()
      await sleep(2000)
      check('Preview(既存の利用者): 同意すると端末に記録され、繰り返し求めない', !(await dialogOpen(page)))
      check('Preview(既存の利用者): サーバーの同意の記録(本番DBに相当)へ書き込まない・未記録として残さない', consentPosts.length === 0 && rows(PU) === '0' && (await pending(page)).length === 0, { consentPosts, r: rows(PU) })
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

  // ===== 10. 未同意の状態でチームの招待URLを開いた場合(既存の自動参加の方式は変えない) =====
  {
    const INVITE = 'local-invite-token-for-consent-test-0001'
    const UC3 = '00000000-0000-0000-0000-0000000000c3'
    sql(`update teams set share_token_hash = encode(extensions.digest('${INVITE}', 'sha256'), 'hex') where id = '${TEAM_B}'; delete from team_members where user_id = '${UC3}'; delete from user_consents where user_id = '${UC3}'`)
    const { ctx, page } = await device({ user: UC3 })
    // ローカルには認証のサーバーがないため、端末のセッションの確認(GET /auth/v1/user)だけを本物と同じ形で返す
    await ctx.route('**/auth/v1/user', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: UC3, aud: 'authenticated', role: 'authenticated' }) }))
    await page.goto(`${BASE}/t/${INVITE}`)
    await page.waitForURL('**/games', { timeout: 20000 }).catch(() => {})
    await dialog(page).waitFor({ timeout: 15000 }).catch(() => {})
    const joined = sql(`select count(*) from team_members where user_id = '${UC3}' and team_id = '${TEAM_B}'`)
    const text = (await dialog(page).textContent().catch(() => '')) ?? ''
    check('招待URL(未同意): 既存の方式どおり自動で参加し、参加後の画面で同意を求める(現状の記録。参加は同意の前に行われる)', joined === '1' && (await dialogOpen(page)), { joined, url: page.url() })
    check('招待URL(未同意): 初めての利用者には「改定」ではなく初回の同意の文言を表示する', text.includes('利用規約・プライバシーポリシーへの同意') && !text.includes('改定'), text.slice(0, 120))
    await viewDocsAndAgree(page)
    await sleep(1500)
    check('招待URL(未同意): 同意すると利用でき、参加したアカウントの同意として記録する', !(await dialogOpen(page)) && rows(UC3) === '1', rows(UC3))
    await ctx.close()
  }
  check('画面のエラーがない', errors.length === 0, errors)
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
