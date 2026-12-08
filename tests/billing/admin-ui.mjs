// 管理画面(/admin)を実際のブラウザで操作する確認(ローカルのDB・PostgREST・フェイクのStripeに対して実行。本番には接続しない)。
//   前提: bash tests/db/cluster.sh start && bash tests/billing/setup_stack.sh && npm run build
//   実行: node tests/billing/admin-ui.mjs   (インストール済みのGoogle Chromeをヘッドレスで使う。CHROME_PATHで変更可)
// 確認すること: 無料開放の付与(開発者チーム・特別無料開放)・開発・テスト専用の指定が保存され、成功通知と上部の集計が更新されること、
//               失敗時に参照IDつきのエラーが画面に表示され、操作履歴に「失敗」として残ること
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { chromium } from 'playwright-core'

const REPO = new URL('../..', import.meta.url).pathname.replace(/\/$/, '')
const BASE = 'http://localhost:5300'
const REST = 'http://127.0.0.1:3901'
const TEAM_A = 'aaaaaaaa-0000-0000-0000-000000000000'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const JWT_SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const h = b64u({ alg: 'HS256', typ: 'JWT' })
const p = b64u({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 3600 })
const SERVICE = `${h}.${p}.${createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest('base64url')}`
const rest = async (path) => (await fetch(REST + path, { headers: { authorization: `Bearer ${SERVICE}` } })).json()

const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)

const server = spawn('node', ['tests/billing/devserver.mjs'], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] })
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => String(d).includes('devserver on') && resolve())
  server.on('exit', (code) => reject(new Error(`devserver exited ${code}`)))
})
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
try {
  const page = await browser.newPage()
  await page.goto(`${BASE}/admin`)
  await page.getByLabel('パスワード').fill('admin-pass')
  await page.getByRole('button', { name: 'ログイン' }).click()
  await page.getByRole('button', { name: 'チーム権限' }).click()
  const panelA = page.locator('div', { hasText: `team ID: ${TEAM_A}` }).filter({ has: page.getByRole('button', { name: '無料開放を付与' }) }).last()
  await panelA.waitFor()

  async function runDialog(reason) {
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(/操作の理由/).fill(reason)
    await dialog.getByRole('button', { name: '実行する' }).click()
    return dialog
  }
  const headerCount = async () => (await page.getByText(/除外して集計中/).first().textContent()) ?? ''

  // 1. 開発・テスト専用の指定 → 上部の集計(除外チーム数)が画面を開き直さずに更新される
  const before = await headerCount()
  await panelA.getByRole('button', { name: '開発・テスト専用に指定' }).click()
  await runDialog('画面操作テスト: テスト専用に指定')
  await page.getByRole('status').filter({ hasText: '完了しました' }).waitFor()
  await page.waitForFunction(() => /除外して集計中・1チーム/.test(document.body.innerText))
  check('開発・テスト専用の指定: 成功通知が出て、上部の除外チーム数が更新される', /・0チーム/.test(before) && /・1チーム/.test(await headerCount()), { before, after: await headerCount() })

  // 2. 無料開放(開発者チーム)
  await panelA.getByLabel('種類').selectOption('developer')
  await panelA.getByRole('button', { name: '無料開放を付与' }).click()
  await runDialog('画面操作テスト: 開発者チーム')
  await page.getByRole('status').filter({ hasText: '完了しました' }).waitFor()
  await panelA.getByText('現在利用できる機能: スケジュール調整・出欠管理').waitFor()
  let grants = await rest(`/team_feature_grants?select=grant_type,expires_at,revoked_at&team_id=eq.${TEAM_A}`)
  check('無料開放(開発者チーム・無期限)が画面から保存され、利用できる機能に反映される', grants.some((g) => g.grant_type === 'developer' && !g.expires_at && !g.revoked_at), grants)

  // 3. 無料開放(特別無料開放)も保存できる
  await panelA.getByLabel('種類').selectOption('complimentary')
  await panelA.getByRole('button', { name: '無料開放を付与' }).click()
  await runDialog('画面操作テスト: 特別無料開放')
  await page.getByRole('status').filter({ hasText: '完了しました' }).waitFor()
  grants = await rest(`/team_feature_grants?select=grant_type,revoked_at&team_id=eq.${TEAM_A}&revoked_at=is.null`)
  check('無料開放(特別無料開放)も画面から保存できる', grants.some((g) => g.grant_type === 'complimentary'), grants)

  // 4. 失敗(同じ種類の有効な無料開放が既にある)→ ダイアログに参照IDつきのエラー、操作履歴に「失敗」
  await panelA.getByLabel('種類').selectOption('developer')
  await panelA.getByRole('button', { name: '無料開放を付与' }).click()
  const dialog = await runDialog('画面操作テスト: 重複して付与')
  const err = dialog.getByText(/参照ID: [0-9a-f]{8}/)
  await err.waitFor()
  const message = await err.textContent()
  const ref = message.match(/参照ID: ([0-9a-f]{8})/)[1]
  check('失敗時: ダイアログを閉じずに、理由と参照IDつきのエラーを表示する', /既にあります/.test(message), message)
  await dialog.getByRole('button', { name: 'キャンセル' }).click()
  const logs = await rest(`/admin_audit_logs?select=*&result=eq.error&order=created_at.desc&limit=1`)
  const log = logs[0]
  check('失敗時: 操作履歴に「失敗」として、参照ID・ステータス・種類だけを保存する(エラー本文は保存しない)',
    log?.action === 'grant' && log.after_value?.error_ref === ref && log.after_value.status === 409 && Object.keys(log.after_value).sort().join() === 'code,error_ref,status' && log.target_team_id === TEAM_A,
    log)
  await page.getByRole('button', { name: '操作履歴' }).click()
  await page.getByText('失敗').first().waitFor()
  check('操作履歴の画面で失敗した操作が分かる', await page.getByText('失敗').first().isVisible())
} catch (e) {
  check('画面操作が最後まで完了する', false, String(e?.message ?? e).slice(0, 300))
  if (process.env.UI_DEBUG) await (await browser.contexts()[0].pages()[0]).screenshot({ path: process.env.UI_DEBUG })
} finally {
  await browser.close()
  server.kill()
}
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((r) => r.startsWith('FAIL')).length}`)
process.exit(0)
