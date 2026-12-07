// ADMIN の「開放リクエスト」(api/admin/billing.js の view=pro_requests)をローカルの PostgREST で確認する。本番には接続しない。
//   前提: bash tests/billing/setup_stack.sh の後に 041・042 を適用したローカルDB(stack)
//   確認: 多数のリクエスト(ページネーション・チームIDの分割)でも全件を集計 / 一般・テストチームの区別 / 現在の利用権限がDBの判定と一致 /
//         ADMINのログインが必要 / 042 未適用(テーブルなし)だけを未適用として扱い、権限エラーは失敗として返す
import { createHmac } from 'node:crypto'
import { execFileSync } from 'node:child_process'
const REPO = new URL('../..', import.meta.url).pathname.replace(/\/$/, '')
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = process.env.PSQL || '/opt/homebrew/opt/postgresql@17/bin/psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', process.env.PGPORT || '55432', '-U', 'postgres', '-d', 'stack', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (claims) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }), b = b64u({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 }); return `${h}.${b}.${createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url')}` }
Object.assign(process.env, { VITE_SUPABASE_URL: 'http://supabase.local', SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role' }), ADMIN_STATS_SECRET: 'admin-pass' })
const realFetch = globalThis.fetch
let forceStatus = null
globalThis.fetch = (url, init) => {
  const u = new URL(url)
  if (u.origin !== 'http://supabase.local') return realFetch(url, init)
  if (forceStatus) return Promise.resolve(new Response(JSON.stringify({ code: forceStatus.code, message: 'forced' }), { status: forceStatus.status }))
  return realFetch('http://127.0.0.1:3901' + u.pathname.replace(/^\/rest\/v1/, '') + u.search, init)
}
const shared = await import(`${REPO}/api/_lib/admin-shared.js`)
const handler = (await import(`${REPO}/api/admin/billing.js`)).default
const call = async (cookie) => { const res = { code: 200, status(c) { this.code = c; return this }, setHeader() {}, json(x) { this.body = x } }; await handler({ method: 'GET', headers: { cookie }, query: { view: 'pro_requests' } }, res); return res }
const cookie = `${shared.ADMIN_SESSION_COOKIE}=${shared.createAdminSessionCookieValue().value}`
const results = []
const check = (label, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${label}${ok ? '' : ` | ${JSON.stringify(detail).slice(0, 400)}`}`)

// 1200チーム(PostgREST・Supabaseの1回の取得件数の上限 1000 件と、チームIDの分割(100件ずつ)を超える件数)。うち 60 はテスト専用、40 は無料開放、10 は期限切れの無料開放
sql(`delete from pro_unlock_requests; delete from team_feature_grants where reason = 'admin-pro-test'; delete from team_attributes where note = 'admin-pro-test'; delete from teams where name like 'PRO-REQ-%'`)
sql(`insert into teams(id, name) select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'PRO-REQ-' || g from generate_series(1, 1200) g`)
sql(`insert into team_attributes(team_id, is_test_team, note) select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, true, 'admin-pro-test' from generate_series(1, 60) g`)
sql(`insert into team_feature_grants(team_id, feature_key, grant_type, reason) select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'schedule', 'complimentary', 'admin-pro-test' from generate_series(61, 100) g`)
sql(`insert into team_feature_grants(team_id, feature_key, grant_type, reason, starts_at, expires_at) select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'schedule', 'complimentary', 'admin-pro-test', now() - interval '10 days', now() - interval '1 day' from generate_series(101, 110) g`)
// リクエスト日時: 1〜500 は今日、501〜900 は3日前、901〜1150 は20日前、1151〜1200 は60日前
sql(`insert into pro_unlock_requests(team_id, requested_at) select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
       case when g <= 500 then now() when g <= 900 then now() - interval '3 days' when g <= 1150 then now() - interval '20 days' else now() - interval '60 days' end
     from generate_series(1, 1200) g`)
const expected = JSON.parse(sql(`select json_build_object(
  'general', json_build_object('total', count(*) filter (where not coalesce(a.is_test_team, false)),
     'today', count(*) filter (where not coalesce(a.is_test_team, false) and r.requested_at >= (date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo')),
     'last7', count(*) filter (where not coalesce(a.is_test_team, false) and r.requested_at >= now() - interval '7 days'),
     'last30', count(*) filter (where not coalesce(a.is_test_team, false) and r.requested_at >= now() - interval '30 days')),
  'test', json_build_object('total', count(*) filter (where a.is_test_team),
     'today', count(*) filter (where a.is_test_team and r.requested_at >= (date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo')),
     'last7', count(*) filter (where a.is_test_team and r.requested_at >= now() - interval '7 days'),
     'last30', count(*) filter (where a.is_test_team and r.requested_at >= now() - interval '30 days')))
  from pro_unlock_requests r left join team_attributes a on a.team_id = r.team_id`))
const dbActive = new Set(sql(`select string_agg(team_id::text, ',') from pro_unlock_requests where app_private.team_feature_active(team_id, 'schedule')`).split(',').filter(Boolean))

check('ADMINのログインがない場合は 401', (await call('')).code === 401)
const r = await call(cookie)
check('集計: 1200チームすべてを一覧に含める(1回の取得件数の上限で欠けない)', r.code === 200 && r.body.requests.length === 1200, { code: r.code, n: r.body?.requests?.length })
check('集計: 一般チーム・テスト専用チームの総数・本日・7日・30日がDBの集計と一致', JSON.stringify({ general: r.body.general, test: r.body.test }) === JSON.stringify(expected), { got: { general: r.body.general, test: r.body.test }, expected })
const mismatch = r.body.requests.filter((x) => x.pro_active !== dbActive.has(x.team_id))
check('利用権限: 全チームで、表示する現在のプロ版の利用権限がDBの判定(team_feature_active)と一致(期限切れの無料開放は利用不可)', mismatch.length === 0 && dbActive.size === 40, { mismatch: mismatch.length, dbActive: dbActive.size })
check('チーム名・チームID・リクエスト日時を返す', r.body.requests.every((x) => x.team_name.startsWith('PRO-REQ-') && x.team_id && x.requested_at))
forceStatus = { status: 401, code: 'PGRST301' }
const denied = await call(cookie)
check('権限エラーは「042 未適用」と誤認せず、失敗として返す', denied.code >= 500 && !denied.body?.notMigrated042 && !denied.body?.notMigrated, denied)
forceStatus = { status: 404, code: 'PGRST205' }
const missing = await call(cookie)
check('テーブルが無い場合(PGRST205)だけ「042 未適用」として返す', missing.code === 200 && missing.body?.notMigrated042 === true, missing)
forceStatus = null
sql(`delete from pro_unlock_requests; delete from team_feature_grants where reason = 'admin-pro-test'; delete from team_attributes where note = 'admin-pro-test'; delete from teams where name like 'PRO-REQ-%'`)
console.log(results.join('\n'))
console.log(`TOTAL ${results.length} / FAIL ${results.filter((x) => x.startsWith('FAIL')).length}`)
