// Migration 045(記録の追加の直前の DB 側の伏せ字)のテスト。ローカルの PostgreSQL・PostgREST だけを使う(本番には接続しない)
//   前提: setup_stack.sh の後に 041〜044 をローカルのDBに適用しておく
//   実行: node tests/db/test_045_log_masking.mjs <045 の SQL 一式のディレクトリ>
//   内容: 適用前の既存の行の記録 → 045 の適用・再適用 → 伏せ字(招待トークン・旧版の残り・共有リンク・クエリ・JWT/Bearer・キーと値)→
//         伏せ字済みの値の再処理 → 通常の記録 → NULL・空文字・最大の文字数 → RLS・権限 → 既存の行の不変 → 性能 → 切り戻し・再適用
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { maskSecrets, sanitizeMessage, sanitizeStack } from '../../src/lib/sanitizeErrorText.js'
import { normalizeLogPath } from '../../src/lib/logPath.js'

const SQLDIR = process.argv[2]
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const MIG = path.join(ROOT, 'supabase/migrations/045_log_insert_masking.sql')
const REST = 'http://127.0.0.1:3901'
const SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql'
const pg = ['-h', '127.0.0.1', '-p', process.env.PGPORT || '55432', '-U', 'postgres', '-d', 'stack']
const sql = (q) => execFileSync(PSQL, [...pg, '-tAc', q], { encoding: 'utf8' }).trim()
const sqlFile = (f) => execFileSync(PSQL, [...pg, '-v', 'ON_ERROR_STOP=1', '-f', f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (c) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u({ ...c, exp: Math.floor(Date.now() / 1000) + 3600 }); return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}` }
const U = '00000000-0000-0000-0000-0000000045a1'
const OTHER = '00000000-0000-0000-0000-0000000045a2'
const USER = jwt({ role: 'authenticated', sub: U, aud: 'authenticated' })
const ANON = jwt({ role: 'anon' })
const SERVICE = jwt({ role: 'service_role' })
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)}`}`)
const info = (l, v) => results.push(`INFO | ${l}: ${v}`)
const post = async (table, body, token = USER) => {
  const r = await fetch(`${REST}/${table}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, text: await r.text() }
}
const applied = () => sql(`select count(*) from pg_trigger where not tgisinternal and tgname = 'log_mask_on_insert'`) === '2'
// 1件追加して、DB に保存された値を返す(読み取りは postgres。044 の後の利用者は読めないため)
async function roundtrip({ path: p = '/games', message = 'x', stack = null } = {}, token = USER) {
  const r = await post('client_errors', { user_id: U, path: p, message, stack }, token)
  if (r.status !== 201) return { status: r.status, text: r.text }
  const row = sql(`select json_build_object('path', path, 'message', message, 'stack', stack) from client_errors where user_id = '${U}' order by created_at desc, id desc limit 1`)
  return { status: 201, ...JSON.parse(row) }
}
async function pvRoundtrip(p) {
  const r = await post('page_views', { user_id: U, team_id: null, path: p })
  if (r.status !== 201) return { status: r.status, text: r.text }
  return { status: 201, path: sql(`select path from page_views where user_id = '${U}' order by created_at desc, id desc limit 1`) }
}

// 本物と同じ形式(base64url 43文字・「-」「_」を含む)のテスト用の値
const INVITE = 'Ab-_cdEFgh12-_ijKLmn34-_opQRst56-_uvWXyz78-'
const SHARE = 'Zy_-XwVu98_-TsRq76_-PoNm54_-LkJi32_-HgFe10'
const JWTV = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLXZhbHVl'
const SECRETS = [INVITE, SHARE, JWTV, 'abc.def.secretvalue', 'hunter2secret', 'sk_live_abcdef123', 'apikeyvalue123']
const leaks = (s) => SECRETS.filter((v) => String(s ?? '').includes(v) || String(s ?? '').includes(v.slice(0, 10)))

sql(`insert into auth.users(id) values ('${U}'), ('${OTHER}') on conflict do nothing; delete from client_errors where user_id = '${U}'; delete from page_views where user_id = '${U}'`)

// ===== 0. 適用前: 既存の行(修正前の形で記録された行を想定)を作り、整合性確認の結果を保存する =====
if (applied()) sqlFile(path.join(SQLDIR, '045_切り戻し.sql'))
check('前提: 044 が適用済み(本番の 044 の適用後の構成で確かめる)', sql(`select (not has_table_privilege('authenticated', 'public.page_views', 'SELECT'))::text`) === 'true')
sql(`insert into client_errors(user_id, path, message, stack, created_at) values ('${U}', '/t/${INVITE}', 'legacy https://e.app/t/${INVITE} /t/[redacted]-_tail', 'at x', now() - interval '2 hours');
     insert into page_views(user_id, path, created_at) values ('${U}', '/t/${INVITE}/x', now() - interval '2 hours')`)
const cutoff = sql(`select (now() - interval '1 minute')::text`)
const integrityFile = path.join(mkdtempSync(path.join(tmpdir(), 'i045-')), 'integrity.sql')
writeFileSync(integrityFile, readFileSync(path.join(SQLDIR, '045_データ整合性確認.sql'), 'utf8').replace("timestamptz '2026-12-07 00:00:00+09'", `timestamptz '${cutoff}'`))
const digest = () => sqlFile(integrityFile).split('\n').filter((l) => /client_errors|page_views|user_consents/.test(l) && /\|/.test(l)).join('\n')
const before = digest()
const pre = sqlFile(path.join(SQLDIR, '045_適用前確認.sql'))
check('適用前確認: エラーなく実行でき、対象の表に既存のトリガーがない', /app_private_あり/.test(pre) && !/log_mask_on_insert/.test(pre.split('関数あり')[1] ?? ''), pre.slice(0, 300))
const privBefore = sql(`select string_agg(r || ':' || t || ':' || has_table_privilege(r, 'public.' || t, 'SELECT')::text || has_table_privilege(r, 'public.' || t, 'INSERT')::text || has_table_privilege(r, 'public.' || t, 'UPDATE')::text || has_table_privilege(r, 'public.' || t, 'DELETE')::text || has_table_privilege(r, 'public.' || t, 'TRUNCATE')::text, ',' order by r, t) from unnest(array['anon','authenticated','service_role']) r, unnest(array['client_errors','page_views','user_consents']) t`)
const policiesBefore = sql(`select md5(string_agg(tablename || policyname || cmd || roles::text || coalesce(qual, '') || coalesce(with_check, ''), ',' order by tablename, policyname)) from pg_policies where schemaname = 'public'`)

// 性能の基準(045 なし)
function perfRun() {
  const r = execFileSync('bash', ['-c', `${PSQL} ${pg.join(' ')} -v ON_ERROR_STOP=1 2>&1 <<'SQL'
begin;
do $$ declare t0 timestamptz; begin
  t0 := clock_timestamp();
  insert into public.client_errors(user_id, path, message, stack)
    select '${U}', '/games', 'TypeError: Cannot read properties of undefined (reading ''name'') ' || g, repeat(E'    at f (https://e.app/assets/index-abc.js:1:2)\\n', 40)
    from generate_series(1, 5000) g;
  raise notice 'typical %', extract(epoch from clock_timestamp() - t0);
  t0 := clock_timestamp();
  insert into public.client_errors(user_id, path, message, stack)
    select '${U}', '/t/${INVITE}?t=x', left(repeat('Failed https://e.app/t/${INVITE}?t=${INVITE} https://e.app/s#${SHARE} Bearer abc.def ', 10), 500), left(repeat('at https://e.app/t/${INVITE} ${JWTV} password=hunter2secret ', 40), 2000)
    from generate_series(1, 5000) g;
  raise notice 'worst %', extract(epoch from clock_timestamp() - t0);
  t0 := clock_timestamp();
  insert into public.page_views(user_id, path) select '${U}', '/practice/sessions/:id' from generate_series(1, 5000) g;
  raise notice 'pv %', extract(epoch from clock_timestamp() - t0);
end $$;
rollback;
SQL`], { encoding: 'utf8' })
  const get = (k) => Number(r.match(new RegExp(`NOTICE:\\s+${k} ([0-9.]+)`))?.[1] ?? NaN)
  return { typical: get('typical'), worst: get('worst'), pv: get('pv') }
}
const perfBase = [perfRun(), perfRun(), perfRun()]
async function restTiming(n = 200) {
  const t0 = performance.now()
  for (let i = 0; i < n; i++) await post('client_errors', { user_id: U, path: '/games', message: `rest timing ${i} https://e.app/t/${INVITE}`, stack: 'at f (https://e.app/assets/index-abc.js:1:2)' })
  return (performance.now() - t0) / n
}
const restBase = await restTiming()

// ===== 1. 045 の適用・再適用 =====
sqlFile(MIG)
sqlFile(MIG)
check('045 の適用・再適用(冪等): トリガー2つ・関数1つ', applied() && sql(`select count(*) from pg_proc where proname = 'log_mask_on_insert'`) === '1')
const postCheck = sqlFile(path.join(SQLDIR, '045_適用後確認.sql'))
const judge = postCheck.split('\n').find((l) => /^\s*t\s*\|/.test(l)) ?? ''
check('適用後確認: 判定(トリガー・SECURITY INVOKER・search_path・実行権限・ポリシー・追加の権限)がすべて true', judge.split('|').every((x) => x.trim() === 't') && judge.split('|').length === 6, judge)
check('適用後確認: 一時表での動作の確認が期待どおり(本番の表には書き込まない)', postCheck.includes('https://e.app/t/[redacted] /t/[redacted] https://e.app/s#[redacted]  Bearer [redacted] [redacted-jwt] password=[redacted]') && /\/t\/:token/.test(postCheck), postCheck.slice(-900))
const privOut = sqlFile(path.join(SQLDIR, '045_トリガー・関数の権限確認.sql'))
check('権限確認SQL: 関数は app_private・SECURITY INVOKER・search_path 固定、利用者のロールは実行できない', /app_private\s*\|\s*log_mask_on_insert\s*\|\s*postgres\s*\|\s*f\s*\|\s*\{"search_path=\\"\\""\}/.test(privOut) && !/\|\s*t\s*$/m.test(privOut.split('実行可')[1]?.split('nspname')[0] ?? 'x'), privOut.slice(0, 800))

// ===== 2. 伏せ字 =====
let r = await roundtrip({ path: `/t/${INVITE}`, message: `TypeError: Failed to fetch https://e.app/t/${INVITE}`, stack: `Error\n    at https://e.app/t/${INVITE}:1:2` })
check('招待トークン: path は /t/:token、本文・スタックは /t/[redacted](base64url の「-」「_」を含む。トークンの直後の「:行:列」もアプリと同じく伏せる)', r.path === '/t/:token' && r.message === 'TypeError: Failed to fetch https://e.app/t/[redacted]' && r.stack === maskSecrets(`Error\n    at https://e.app/t/${INVITE}:1:2`) && leaks(r.message + r.stack).length === 0, r)
r = await roundtrip({ message: 'legacy /t/[redacted]-_ijKLmn34-_opQRst56 and /t/[redacted]_xY' })
check('旧版の伏せ字の後ろに残ったトークンの一部を伏せる', r.message === 'legacy /t/[redacted] and /t/[redacted]', r)
r = await roundtrip({ message: `open https://e.app/s#${SHARE} or /s#${SHARE} or #${SHARE}`, stack: `at https://e.app/s#${SHARE}` })
check('スケジュール共有リンクのフラグメントを伏せる(URL・パス・# だけの3つの形)', r.message === 'open https://e.app/s#[redacted] or /s#[redacted] or #[redacted]' && r.stack === 'at https://e.app/s#[redacted]', r)
r = await roundtrip({ message: `GET https://e.app/rest/v1/teams?select=*&t=${INVITE}&apikey=apikeyvalue123 failed` })
check('URL のクエリ文字列を除く', r.message === 'GET https://e.app/rest/v1/teams failed', r)
r = await roundtrip({ message: `Bearer abc.def.secretvalue / bearer abc.def.secretvalue / BEARER abc.def.secretvalue ${JWTV}` })
check('Bearer(大文字・小文字)・JWT を伏せる', r.message === 'Bearer [redacted] / Bearer [redacted] / Bearer [redacted] [redacted-jwt]' && leaks(r.message).length === 0, r)
r = await roundtrip({ message: '{"access_token":"hunter2secret","refresh_token": "hunter2secret"} Password=hunter2secret API_KEY: sk_live_abcdef123 secret=hunter2secret token=hunter2secret' })
check('キーと値の形の認証情報を伏せる(大文字・小文字、= と :、引用符)', leaks(r.message).length === 0 && r.message.includes('"access_token":"[redacted]"') && r.message.includes('Password=[redacted]') && r.message.includes('API_KEY: [redacted]'), r)
r = await roundtrip({ message: 'refresh_tokens_count=3 tokenizer=ok' })
check('認証情報のキーに似た別の語(refresh_tokens_count・tokenizer)は伏せない', r.message === 'refresh_tokens_count=3 tokenizer=ok', r)
r = await pvRoundtrip(`/t/${INVITE}/extra?t=${INVITE}#${SHARE}`)
check('page_views: 招待URL(余分なパス・クエリ・フラグメント付き)は /t/:token', r.path === '/t/:token', r)
r = await pvRoundtrip('/games?t=abc#frag')
check('page_views: 「?」以降・「#」以降を除く', r.path === '/games', r)

// ===== 2b. 第2版の指摘: 引用符付きの認証情報・招待URLの大文字 =====
{
  // 修正前(c986f24 の 045)の問題の再現: 一時表だけを使う(記録の表には書き込まない)
  const oldSql = execFileSync('git', ['-C', ROOT, 'show', 'c986f24:supabase/migrations/045_log_insert_masking.sql'], { encoding: 'utf8' })
  const oldFile = path.join(mkdtempSync(path.join(tmpdir(), 'o045-')), 'old.sql')
  writeFileSync(oldFile, oldSql)
  const tempRun = (rows) => execFileSync(PSQL, [...pg, '-tA', '-v', 'ON_ERROR_STOP=1'], { encoding: 'utf8', input: `
begin;
create temp table ce (like public.client_errors including defaults) on commit drop;
create trigger t before insert on ce for each row execute function app_private.log_mask_on_insert('errors');
${rows.map(([pth, m]) => `insert into ce(user_id, path, message) values (gen_random_uuid(), $q$${pth}$q$, $q$${m}$q$);`).join('\n')}
select path || ' || ' || message from ce order by ctid;
rollback;
` }).split('\n').filter((l) => l.includes(' || '))
  const reproRows = [['/x', 'password="example pass phrase"'], ['/x', 'secret="part1,part2"'], ['/x', "password='it is secret'"], ['/x', 'token="a\\"b c"'], ['/x', 'password="unterminated pass phrase'], [`/T/${INVITE}`, `Failed https://e.app/T/${INVITE}`]]
  sqlFile(oldFile)
  const oldOut = tempRun(reproRows)
  sqlFile(MIG)
  const newOut = tempRun(reproRows)
  info('修正前(c986f24)の結果', JSON.stringify(oldOut))
  info('修正後の結果', JSON.stringify(newOut))
  check('修正前の再現: 引用符付きの値の一部(pass phrase・part2・is secret・b c)と /T/ の招待トークンが残る',
    oldOut[0].endsWith('password="[redacted] pass phrase"') && oldOut[1].endsWith('secret="[redacted],part2"') && oldOut[2].endsWith("password='[redacted] is secret'") && oldOut[3].endsWith('token="[redacted]"b c"') && oldOut[5].includes(INVITE), oldOut)
  check('修正後: 同じ入力で秘密情報が残らない', newOut[0] === '/x || password="[redacted]"' && newOut[1] === '/x || secret="[redacted]"' && newOut[2] === "/x || password='[redacted]'" && newOut[3] === '/x || token="[redacted]"' && newOut[4] === '/x || password="[redacted]' && newOut[5] === '/t/:token || Failed https://e.app/t/[redacted]', newOut)
}
const quoted = [
  ['password="example pass phrase"', 'password="[redacted]"', '二重引用符・空白'],
  ['secret="part1,part2"', 'secret="[redacted]"', '二重引用符・カンマ'],
  ["password='it is secret'", "password='[redacted]'", '単引用符・空白'],
  ['token="a\\"b c"', 'token="[redacted]"', '二重引用符の中のエスケープされた \\"'],
  ["password='it\\'s x, y'", "password='[redacted]'", "単引用符の中のエスケープされた \\'"],
  [`password="it's a, b; c!@% (x) {y} & z"`, 'password="[redacted]"', '二重引用符の中の単引用符・記号'],
  [`password='say "hi" now'`, "password='[redacted]'", '単引用符の中の二重引用符'],
  ['{"password":"x y","token": "a,b","apikey":"k k"}', '{"password":"[redacted]","token": "[redacted]","apikey":"[redacted]"}', 'JSON の複数のキー'],
  ['PASSWORD="A B" Api_Key: \'x y\' SECRET = "p q"', 'PASSWORD="[redacted]" Api_Key: \'[redacted]\' SECRET = "[redacted]"', '大文字・小文字、: と =、前後の空白'],
  ['password="unterminated pass phrase', 'password="[redacted]', '閉じていない二重引用符(行の終わりまで)'],
  ["password='unterminated pass", "password='[redacted]", '閉じていない単引用符(行の終わりまで)'],
  ['Error password="abc def\n    at f (https://e.app/assets/index-abc.js:1:2)', 'Error password="[redacted]\n    at f (https://e.app/assets/index-abc.js:1:2)', '閉じていない引用符はその行だけ(次の行のスタックは残す)'],
  ['password=abc123 token=xyz&x=1', 'password=[redacted] token=[redacted]&x=1', '引用符のない値(従来どおり)'],
]
for (const [inp, want, label] of quoted) {
  const got = await roundtrip({ message: inp, stack: inp })
  check(`引用符付きの認証情報: ${label}`, got.message === want && got.stack === want, { inp, want, got: got.message })
}
r = await roundtrip({ message: 'password: my pass phrase' })
check('引用符のない値は区切り(空白)の手前まで(残る制約: 引用符のない空白を含む値は最初の語だけを伏せる)', r.message === 'password: [redacted] pass phrase', r)
const keepFree = ['Failed to save "選手名" (reading "name")', 'password reset email sent', 'the token is invalid', 'secrets: 3 items', "Cannot read properties of undefined (reading 'password')", 'tokenizer="abc def"']
let keepOk = 0
for (const m of keepFree) { const got = await roundtrip({ message: m }); if (got.message === m) keepOk++; else info('変わった通常の記録', JSON.stringify([m, got.message])) }
check('通常の記録: 既知のキーの値でない自由記述・引用符は変えない(一律に削除しない)', keepOk === keepFree.length)
let qIdem = 0
for (const [, want] of quoted) { const got = await roundtrip({ message: want }); if (got.message === want) qIdem++ }
check('再処理: キー="[redacted]"・キー=\'[redacted]\'・閉じていない引用符の伏せ字を含め、伏せ字済みの値は変わらない', qIdem === quoted.length)
r = await roundtrip({ message: 'm'.repeat(480) + ' password="a b c d e f g h"', stack: 's'.repeat(1980) + " secret='p q r s t u v'" })
check('最大の文字数: 引用符付きの値を伏せたあとも 500・2000 文字以内で、秘密情報の一部が残らない', r.status === 201 && r.message.length <= 500 && r.stack.length <= 2000 && !/ b c| q r/.test(r.message + r.stack), { ml: r.message?.length, sl: r.stack?.length, tail: r.message?.slice(-30) })
r = await roundtrip({ message: 'k'.repeat(496) + 'password="x"' })
check('最大の文字数: 伏せ字で長くなる境界でも追加は失敗しない', r.status === 201 && r.message.length === 500, r.status)
// 招待URLの大文字・小文字
r = await roundtrip({ path: `/T/${INVITE}`, message: `Failed https://e.app/T/${INVITE}`, stack: `at https://E.APP/T/${INVITE}:1:2` })
check('招待URL /T/: path は /t/:token、本文・スタックは /t/[redacted](アプリのルーティングは大文字・小文字を区別しないため)', r.path === '/t/:token' && r.message === 'Failed https://e.app/t/[redacted]' && r.stack === 'at https://E.APP/t/[redacted]' && leaks(r.message + r.stack).length === 0, r)
r = await roundtrip({ path: `/T/${INVITE}/x?t=${INVITE}`, message: 'x /T/[redacted]-_ijKLmn34' })
check('招待URL /T/: 余分なパス・クエリ付きの path、旧版の伏せ字の残り(/T/)も伏せる', r.path === '/t/:token' && r.message === 'x /t/[redacted]', r)
r = await pvRoundtrip(`/T/${INVITE}`)
check('page_views: /T/ の招待URLも /t/:token', r.path === '/t/:token', r)
const TID = '0b6f7c2e-1111-2222-3333-444455556666'
r = await roundtrip({ path: `/Games/T/${TID}`, message: `open https://e.app/games/t/${TID} and /GAMES/T/${TID}`, stack: `at https://e.app/games/t/${TID}` })
check('大会の画面(/games/t/・/Games/T/・/GAMES/T/)は招待URLと誤認しない(path・本文・スタック)', r.path === `/Games/T/${TID}` && r.message === `open https://e.app/games/t/${TID} and /GAMES/T/${TID}` && r.stack === `at https://e.app/games/t/${TID}`, r)
r = await pvRoundtrip(`/games/t/${TID}`)
check('page_views: 大会の画面はそのまま', r.path === `/games/t/${TID}`, r)

// ===== 3. 伏せ字済みの値の再処理・通常の記録 =====
const vectors = [
  `TypeError: Failed to fetch https://example.app/t/${INVITE}?t=${INVITE}&x=1 and https://example.app/s#${SHARE} Bearer abc.def.secretvalue ${JWTV} user@example.com 090-1234-5678`,
  `Error: at https://e.app/t/${INVITE}\n` + '    at f (https://e.app/assets/index-abc.js:1:2)\n'.repeat(5),
  '{"access_token":"hunter2secret","refresh_token": "hunter2secret"} password=hunter2secret',
  'Minified React error #418; visit https://react.dev/errors/418?args[]=x',
  `share #${SHARE}`,
]
let same = 0
const diffs = []
for (const v of vectors) {
  const m = sanitizeMessage(v)
  const s = sanitizeStack(v)
  const got = await roundtrip({ path: normalizeLogPath(`/t/${INVITE}`), message: m, stack: s })
  if (got.message === m && got.stack === s && got.path === '/t/:token') same++
  else diffs.push({ m, got })
}
check('再処理: アプリの修正版(feature・hotfix)で伏せた値は、DB で変わらない(情報の欠損なし)', same === vectors.length, diffs)
let idem = 0
const idemDiffs = []
for (const v of vectors) {
  const once = await roundtrip({ message: v.slice(0, 500), stack: v })
  const twice = await roundtrip({ message: once.message, stack: once.stack })
  if (once.message === twice.message && once.stack === twice.stack) idem++
  else idemDiffs.push({ once, twice })
}
check('再処理: DB で伏せた値をもう一度追加しても変わらない(冪等)', idem === vectors.length, idemDiffs)
let dbVsApp = 0
const dbVsAppDiffs = []
for (const v of vectors) {
  const got = await roundtrip({ message: v.slice(0, 500) })
  // アプリの伏せ字のうち、DB の対象(メール・電話・引用符の値を除く)に限ると同じ結果になること
  const app = maskSecrets(v.slice(0, 500))
  const norm = (s) => s.replaceAll('[email]', 'user@example.com').replaceAll('[phone]', '090-1234-5678').replace(/"\[redacted\]"/g, '"…"')
  const gotN = got.message.replace(/"[^"\n]*"/g, '"…"')
  if (norm(app) === gotN) dbVsApp++
  else dbVsAppDiffs.push({ app, got: got.message })
}
check('照合: DB の伏せ字は、sanitizeErrorText.js の秘密情報の規則(メール・電話・引用符の値を除く)と同じ結果', dbVsApp === vectors.length, dbVsAppDiffs)
const normal = [
  ["TypeError: Cannot read properties of undefined (reading 'name')", 'TypeError: x\n    at f (https://e.app/assets/index-abc.js:1:2)\n    at g (https://e.app/assets/vendor-xyz.js:10:20)'],
  ['Minified React error #418; visit https://react.dev/errors/418 for the full message', null],
  ['[DB 23505] duplicate key value violates unique constraint', null],
  ['ネットワークに接続できません(時間をおいて再度お試しください)', null],
]
let normalOk = 0
for (const [m, s] of normal) {
  const got = await roundtrip({ path: '/games/0b6f7c2e-1111-2222-3333-444455556666', message: m, stack: s })
  if (got.message === m && got.stack === s && got.path === '/games/0b6f7c2e-1111-2222-3333-444455556666') normalOk++
}
check('通常の記録: 秘密情報のない本文・スタック・パス(大会・試合の画面を含む)は変えない', normalOk === normal.length)
r = await pvRoundtrip('/games/t/0b6f7c2e-1111-2222-3333-444455556666')
check('通常の記録: 大会の画面のパス(/games/t/…)は招待URLとして扱わない', r.path === '/games/t/0b6f7c2e-1111-2222-3333-444455556666', r)

// ===== 4. NULL・空文字・最大の文字数 =====
r = await roundtrip({ path: null, message: '', stack: null })
check('NULL・空文字: path NULL・message 空文字・stack NULL はそのまま', r.status === 201 && r.path === null && r.message === '' && r.stack === null, r)
r = await roundtrip({ path: '', message: 'x', stack: '' })
check('空文字: path・stack の空文字はそのまま', r.path === '' && r.stack === '', r)
r = await roundtrip({ path: '?t=abc', message: 'x' })
check('path が「?」から始まる場合は / にする(空にしない)', r.path === '/', r)
r = await roundtrip({ path: '/' + 'a'.repeat(199), message: 'm'.repeat(496) + '/t/a', stack: 's'.repeat(1996) + '/t/a' })
check('最大の文字数: 伏せ字で長くなっても制約の文字数(500・2000)に切り詰め、追加は失敗しない', r.status === 201 && r.message.length === 500 && r.stack.length === 2000 && r.path.length === 200 && r.message.endsWith('/t/['), { s: r.status, ml: r.message?.length, sl: r.stack?.length })
r = await roundtrip({ message: 'k'.repeat(495) + ' token=a' })
check('最大の文字数: キーと値の伏せ字で長くなる場合も追加は失敗しない', r.status === 201 && r.message.length === 500, r.status)
r = await pvRoundtrip('/x?' + 'q'.repeat(190))
check('page_views: 最大の文字数の path も追加できる', r.status === 201 && r.path === '/x', r)

// ===== 5. RLS・権限の維持 =====
let x = await post('client_errors', { user_id: OTHER, path: '/games', message: 'x' })
check('RLS: 他人の user_id での追加は拒否(変更なし)', x.status === 401 || x.status === 403, x)
x = await post('page_views', { user_id: U, team_id: '00000000-0000-0000-0000-00000000dead', path: '/games' })
check('RLS: 所属していないチームの page_views は拒否(変更なし)', x.status === 401 || x.status === 403, x)
x = await post('client_errors', { user_id: U, path: '/games', message: 'x' }, ANON)
check('権限: anon の追加は拒否(044 の構成のまま)', x.status === 401 || x.status === 403, x)
x = await post('client_errors', { user_id: U, path: `/t/${INVITE}`, message: `svc https://e.app/t/${INVITE}` }, SERVICE)
check('service_role の追加にも伏せ字が適用され、失敗しない(関数の実行権限がなくてもトリガーは動く)', x.status === 201 && sql(`select message from client_errors where message like 'svc %' order by created_at desc limit 1`) === 'svc https://e.app/t/[redacted]', x)
const privAfter = sql(`select string_agg(r || ':' || t || ':' || has_table_privilege(r, 'public.' || t, 'SELECT')::text || has_table_privilege(r, 'public.' || t, 'INSERT')::text || has_table_privilege(r, 'public.' || t, 'UPDATE')::text || has_table_privilege(r, 'public.' || t, 'DELETE')::text || has_table_privilege(r, 'public.' || t, 'TRUNCATE')::text, ',' order by r, t) from unnest(array['anon','authenticated','service_role']) r, unnest(array['client_errors','page_views','user_consents']) t`)
check('権限: 3つの表の権限(044 の構成)は 045 の前後で同じ', privAfter === privBefore, { privBefore, privAfter })
check('RLS: ポリシーは 045 の前後で同じ', sql(`select md5(string_agg(tablename || policyname || cmd || roles::text || coalesce(qual, '') || coalesce(with_check, ''), ',' order by tablename, policyname)) from pg_policies where schemaname = 'public'`) === policiesBefore)
check('user_consents にはトリガーを付けない', sql(`select count(*) from pg_trigger where not tgisinternal and tgrelid = 'public.user_consents'::regclass`) === '0')

// ===== 6. 既存の行の不変 =====
const after = digest()
check('既存の行: 基準時刻より前の行の件数・内容のダイジェストは 045 の前後で同じ(既存の行を変更しない)', before === after && before.length > 0, { before, after })
check('既存の行: 修正前の形で記録された行は、そのまま(045 は追加だけが対象)', sql(`select count(*) from client_errors where user_id = '${U}' and path = '/t/${INVITE}'`) === '1')
sql(`update client_errors set stack = 'at https://e.app/t/${INVITE}' where user_id = '${U}' and path = '/t/${INVITE}'`)
check('更新(UPDATE)にはトリガーが動かない(045 は追加の直前だけ)', sql(`select stack from client_errors where user_id = '${U}' and path = '/t/${INVITE}'`) === `at https://e.app/t/${INVITE}`)
sql(`update client_errors set stack = 'at x' where user_id = '${U}' and path = '/t/${INVITE}'`)

// ===== 7. 性能 =====
const perfWith = [perfRun(), perfRun(), perfRun()]
const med = (a, k) => a.map((o) => o[k]).sort((p, q2) => p - q2)[1]
const per = (s) => ((s / 5000) * 1e6).toFixed(1)
for (const k of ['typical', 'worst', 'pv']) info(`性能 ${k}(5000件の一括追加・3回の中央値。1件あたりのマイクロ秒) 045 なし → あり`, `${per(med(perfBase, k))} → ${per(med(perfWith, k))}`)
const restWith = await restTiming()
info('性能 REST での1件ずつの追加(200件の平均ミリ秒) 045 なし → あり', `${restBase.toFixed(2)} → ${restWith.toFixed(2)}`)
check('性能: 最も重い入力(500・2000文字いっぱいに秘密情報)でも 1件あたり 1ms 未満の増加', (med(perfWith, 'worst') - med(perfBase, 'worst')) / 5000 < 0.001, { base: perfBase, with: perfWith })
check('性能: REST での1件ずつの追加の増加が 5ms 未満(記録の通信の時間に比べて小さい)', restWith - restBase < 5, { restBase, restWith })

// ===== 8. 切り戻し・再適用 =====
sqlFile(path.join(SQLDIR, '045_切り戻し.sql'))
const pre2 = sqlFile(path.join(SQLDIR, '045_適用前確認.sql'))
check('切り戻し: トリガー・関数がなくなり、適用前確認の結果が適用前と同じ', !applied() && pre2 === pre, { diff: pre2 === pre })
r = await roundtrip({ path: `/t/${INVITE}`, message: 'after rollback' })
check('切り戻し後: 記録の追加は成功する(伏せ字は適用されない=適用前と同じ動作)', r.status === 201 && r.path === `/t/${INVITE}`, r)
check('切り戻し後: 既存の行は変わらない', digest() === before)
sqlFile(MIG)
r = await roundtrip({ path: `/t/${INVITE}`, message: `again https://e.app/t/${INVITE}` })
check('再適用: 伏せ字が再び適用される', applied() && r.path === '/t/:token' && r.message === 'again https://e.app/t/[redacted]', r)

sql(`delete from client_errors where user_id = '${U}' or message like 'svc %'; delete from page_views where user_id = '${U}'`)
for (const l of results) console.log(l)
const fail = results.filter((l) => l.startsWith('FAIL')).length
console.log(`TOTAL ${results.filter((l) => !l.startsWith('INFO')).length} / FAIL ${fail}`)
process.exit(fail ? 1 : 0)
