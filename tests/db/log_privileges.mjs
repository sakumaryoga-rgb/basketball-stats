// 記録のテーブル(client_errors・page_views・user_consents)の権限の確認。ローカルの PostgREST・DB だけを使う(本番には接続しない)
//   実行: node tests/db/log_privileges.mjs [before|after]
//   before: 044 の適用前の権限(現在の本番と同じ構成)での動作を記録する / after: 044 の適用後の期待どおりかを確かめる
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createHmac } from 'node:crypto'

const MODE = process.argv[2] || 'after'
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', process.env.PGPORT || '55432', '-U', 'postgres', '-d', 'stack', '-tAc', q], { encoding: 'utf8' }).trim()
const sqlTry = (q) => { try { return 'ok:' + sql(q) } catch (e) { return 'err:' + (String(e.stderr).match(/ERROR:\s+([^\n]+)/)?.[1] ?? 'unknown') } }
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => {
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const p = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`
}
const ANON = jwt({ role: 'anon' })
const SERVICE = jwt({ role: 'service_role' })
const U = '00000000-0000-0000-0000-0000000000f1'
const OTHER = '00000000-0000-0000-0000-0000000000f2'
const USER = jwt({ role: 'authenticated', sub: U, aud: 'authenticated' })
sql(`insert into auth.users(id) values ('${U}'), ('${OTHER}') on conflict do nothing; delete from user_consents where user_id in ('${U}', '${OTHER}'); insert into user_consents(user_id, terms_version, privacy_version) values ('${OTHER}', 'priv-test', 'priv-test')`)
const req = async (method, path, token, body, prefer) => {
  const r = await fetch(REST + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(prefer ? { prefer } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: r.status, data, code: data?.code }
}
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail)}`}`)
const info = (label, v) => results.push(`INFO | ${label}: ${JSON.stringify(v)}`)
const after = MODE === 'after'
const denied = (r) => r.status === 401 || r.status === 403 || r.code === '42501'

// --- アプリが使う操作(どちらの構成でも成功すること) ---
let r = await req('POST', '/page_views', USER, { user_id: U, team_id: null, path: '/games' })
check('アプリの操作: 匿名認証済みの利用者が page_views に追加できる(結果を読まない=return=minimal。現行 main・feature と同じ呼び出し)', r.status === 201, r)
r = await req('POST', '/client_errors', USER, { user_id: U, path: '/games', message: 'privilege test', stack: null })
check('アプリの操作: client_errors に追加できる(return=minimal)', r.status === 201, r)
r = await req('POST', '/user_consents', USER, { user_id: U, terms_version: 'priv-test', privacy_version: 'priv-test' })
check('アプリの操作: user_consents に本人の同意を追加できる(return=minimal)', r.status === 201, r)
r = await req('GET', `/user_consents?select=id&user_id=eq.${U}&terms_version=eq.priv-test&privacy_version=eq.priv-test&limit=1`, USER)
check('アプリの操作: user_consents の本人の行を読める(再試行の前の確認)', r.status === 200 && r.data.length === 1, r)
r = await req('GET', '/user_consents?select=user_id', USER)
check('アプリの操作: 他人の同意は読めない(RLS)', r.status === 200 && r.data.every((x) => x.user_id === U), r)
r = await req('POST', '/user_consents', USER, { user_id: OTHER, terms_version: 'x', privacy_version: 'x' })
check('他人の同意を追加できない(RLS)', denied(r), r)

// --- アプリが使わない操作 ---
const pvRep = await req('POST', '/page_views', USER, { user_id: U, team_id: null, path: '/games' }, 'return=representation')
const ucRep = await req('POST', '/user_consents', USER, { user_id: U, terms_version: 'priv-test2', privacy_version: 'priv-test2' }, 'return=representation')
const pvSel = await req('GET', '/page_views?select=id&limit=1', USER)
const ceSel = await req('GET', '/client_errors?select=id&limit=1', USER)
const ucUpd = await req('PATCH', `/user_consents?user_id=eq.${U}`, USER, { terms_version: 'tampered' })
const ucDel = await req('DELETE', `/user_consents?user_id=eq.${U}`, USER)
const anonPv = await req('POST', '/page_views', ANON, { user_id: U, path: '/games' })
const anonUc = await req('GET', '/user_consents?select=id&limit=1', ANON)
const truncate = sqlTry(`begin; set local role authenticated; truncate public.page_views; rollback;`)
const truncateAnon = sqlTry(`begin; set local role anon; truncate public.client_errors; rollback;`)
const ucIntact = sql(`select count(*) from user_consents where user_id = '${U}' and terms_version like 'priv-test%'`)
info('page_views への追加で結果を求めた場合(return=representation。アプリは使わない)', pvRep.status)
info('user_consents への追加で結果を求めた場合(アプリは使わない)', ucRep.status)
info('authenticated の page_views の select', `${pvSel.status} ${pvSel.code ?? ''} rows=${Array.isArray(pvSel.data) ? pvSel.data.length : '-'}`)
info('authenticated の client_errors の select', `${ceSel.status} ${ceSel.code ?? ''} rows=${Array.isArray(ceSel.data) ? ceSel.data.length : '-'}`)
info('authenticated の user_consents の update', `${ucUpd.status} ${ucUpd.code ?? ''}`)
info('authenticated の user_consents の delete', `${ucDel.status} ${ucDel.code ?? ''}`)
info('anon の page_views への追加', `${anonPv.status} ${anonPv.code ?? ''}`)
info('anon の user_consents の select', `${anonUc.status} ${anonUc.code ?? ''} rows=${Array.isArray(anonUc.data) ? anonUc.data.length : '-'}`)
info('DB に直接つないだ authenticated ロールの TRUNCATE(PostgREST からは実行できない。RLS の対象外)', truncate)
info('DB に直接つないだ anon ロールの TRUNCATE', truncateAnon)
check('どちらの構成でも、利用者の update・delete で同意の記録は変わらない', ucIntact === (ucRep.status === 201 ? '2' : '1'), ucIntact)
if (after) {
  check('044 後: page_views・client_errors の select は権限で拒否(42501)', pvSel.code === '42501' && ceSel.code === '42501', { pvSel, ceSel })
  check('044 後: user_consents の update・delete は権限で拒否', denied(ucUpd) && denied(ucDel), { ucUpd, ucDel })
  check('044 後: anon は追加・読み取りとも権限で拒否', denied(anonPv) && denied(anonUc), { anonPv, anonUc })
  check('044 後: TRUNCATE は authenticated・anon とも権限で拒否', truncate.startsWith('err:permission denied') && truncateAnon.startsWith('err:permission denied'), { truncate, truncateAnon })
  check('044 後: page_views への追加で結果を求める呼び出しは拒否される(アプリは使わない。互換性の影響なし)', denied(pvRep), pvRep)
  check('044 後: user_consents への追加で結果を求める呼び出しは成功(SELECT を残すため)', ucRep.status === 201, ucRep)
}

// --- 管理(service_role) ---
r = await req('GET', '/page_views?select=id&limit=1', SERVICE, null, 'count=exact')
check('管理: service_role は page_views を読める(管理画面の件数)', r.status === 200 || r.status === 206, r.status)
r = await req('GET', '/client_errors?select=id&limit=1', SERVICE)
check('管理: service_role は client_errors を読める', r.status === 200, r.status)
const since = new Date(Date.now() - 30 * 86400000).toISOString()
for (const [fn, body] of [['admin_page_views_series', { since, granularity: 'day' }], ['admin_pv_by_page', null], ['admin_daily_page_views', { since }], ['admin_distinct_user_count', { since }]]) {
  r = await req('POST', `/rpc/${fn}`, SERVICE, body ?? {})
  check(`管理: service_role で ${fn} を実行できる`, r.status === 200, { s: r.status, d: r.data })
  const ru = await req('POST', `/rpc/${fn}`, USER, body ?? {})
  check(`管理: 利用者は ${fn} を実行できない(変更なし)`, denied(ru) || ru.status === 404, ru.status)
}
sql(`delete from page_views where user_id = '${U}'; delete from client_errors where user_id = '${U}'`)

for (const x of results) console.log(x)
const fail = results.filter((x) => x.startsWith('FAIL')).length
console.log(`TOTAL ${results.filter((x) => !x.startsWith('INFO')).length} / FAIL ${fail}`)
process.exit(fail ? 1 : 0)
