// 共有リンクのセキュリティ検証(API・DB の層)。ローカルの PostgreSQL(127.0.0.1:55432、DB stack)と PostgREST(127.0.0.1:3901)だけを使う。本番には接続しない。
//   前提: Migration 036〜045 だけを適用したローカルDB(tests/billing/setup_stack.sh + 041〜045。046 は適用しない)
//   実行: node tests/security/share_links_api.mjs
//
//   方法: 対象チーム(TEAM A)の非公開データに、一意の目印(SECRET-)を含めて登録する。利用者の属性(未ログイン・チーム未所属の匿名ユーザー・
//         他チームのメンバー・退出したユーザー・最新の規約に未同意・プロ版の権限がないチーム)ごとに、PostgREST のテーブル・ビュー・RPC を
//         直接呼び、(1) 応答に目印・対象チームの ID が含まれない (2) 書き込みが通らない(DB の内容が変わらない)ことを確かめる。
//         画面で隠しているだけでは合格にしない(DB・API の応答を直接確かめる)。
//         スケジュール共有リンク(有効・範囲外・無効化・期限切れ・改ざん)、チームの招待リンク(有効・改ざん・再発行後の旧リンク)も確かめる。
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createHash, createHmac } from 'node:crypto'

const REST = 'http://127.0.0.1:3901'
const JWT_SECRET = 'local-test-jwt-secret-0123456789abcdef0123456789'
const PSQL = existsSync('/opt/homebrew/opt/postgresql@17/bin/psql') ? '/opt/homebrew/opt/postgresql@17/bin/psql' : 'psql'
const sql = (q) => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'stack', '-v', 'ON_ERROR_STOP=1', '-tAc', q], { encoding: 'utf8', env: { ...process.env, PGTZ: 'Asia/Tokyo' } }).trim()
const b64u = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
const jwt = (c, exp = Math.floor(Date.now() / 1000) + 3600) => { const h = b64u({ alg: 'HS256', typ: 'JWT' }); const p = b64u({ ...c, exp }); return `${h}.${p}.${createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest('base64url')}` }
const results = []
const check = (l, ok, d) => results.push(`${ok ? 'PASS' : 'FAIL'} | ${l}${ok ? '' : ` | ${JSON.stringify(d)?.slice(0, 400)}`}`)
const info = (l, v) => results.push(`INFO | ${l}: ${v}`)

const A = 'aaaaaaaa-0000-0000-0000-000000000000' // 対象チーム(非公開データを持つ)
const B = 'bbbbbbbb-0000-0000-0000-000000000000' // 他チーム(プロ版の権限なし)
const U1 = '00000000-0000-0000-0000-0000000000a1' // TEAM A のメンバー(データの登録・共有リンクの発行に使う)
const U2 = '00000000-0000-0000-0000-0000000000b2' // TEAM B のメンバー(他チームのメンバー・プロ版の権限がないチーム)
const U3 = '00000000-0000-0000-0000-0000000000c3' // チーム未所属の匿名ユーザー
const U4 = '00000000-0000-0000-0000-0000000000d4' // TEAM A から退出したユーザー
const U5 = '00000000-0000-0000-0000-0000000000e5' // 最新の規約に未同意(チーム未所属・同意の記録なし)
const GAME_A = 'aaaaaaaa-0000-0000-0000-00000000000e'
const OFFICIAL_A = 'aaaaaaaa-0000-0000-0000-00000000000f'
const PLAYER_A = 'aaaaaaaa-0000-0000-0000-0000000000a1'
const PLAYER_B = 'bbbbbbbb-0000-0000-0000-0000000000b1'
const GAME_B = 'bbbbbbbb-0000-0000-0000-00000000000e'

const rest = async (path, { method = 'GET', body, token, headers = {} } = {}) => {
  const h = { 'content-type': 'application/json', prefer: 'return=representation', ...headers }
  if (token !== null) h.authorization = `Bearer ${token}`
  const r = await fetch(REST + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, text }
}
const rpc = (fn, args, token) => rest(`/rpc/${fn}`, { method: 'POST', body: args, token })

// ===== テスト用データ(ローカルDBのみ) =====
const jstDate = (n = 0) => new Date(Date.now() + 9 * 3600000 + n * 86400000).toISOString().slice(0, 10)
sql(`
insert into auth.users(id) values ('${U4}'), ('${U5}') on conflict do nothing;
delete from team_members where user_id in ('${U3}', '${U4}', '${U5}');
update teams set name = 'SECRET-TEAM-A-NAME' where id = '${A}';
update players set name = 'SECRET-PLAYER-A' where id = '${PLAYER_A}';
update games set opponent_name = 'SECRET-GAME-A', location = 'SECRET-GAME-LOC' where id = '${GAME_A}';
update tournaments set name = 'SECRET-TOURNAMENT-A' where team_id = '${A}';
insert into stat_events(game_id, player_id, stat_key, quarter) values ('${GAME_A}', '${PLAYER_A}', 'fg2_make', 1);
insert into team_feature_grants(team_id, feature_key, grant_type, reason) select '${A}', 'schedule', 'developer', 'SECRET-GRANT-REASON'
  where not exists (select 1 from team_feature_grants where team_id = '${A}' and feature_key = 'schedule' and revoked_at is null);
delete from practice_sessions where team_id = '${A}';
insert into practice_sessions(id, team_id, session_date, start_time, end_time, location) values
  ('aaaaaaaa-5555-0000-0000-000000000001', '${A}', '${jstDate(3)}', '18:00', '20:00', 'SECRET-PRACTICE-LOC-IN'),
  ('aaaaaaaa-5555-0000-0000-000000000002', '${A}', '${jstDate(40)}', '18:00', '20:00', 'SECRET-PRACTICE-LOC-OUT');
set session_replication_role = replica;
insert into event_attendance(team_id, event_kind, event_id, player_id, response, note) values
  ('${A}', 'practice', 'aaaaaaaa-5555-0000-0000-000000000001', '${PLAYER_A}', 'yes', 'SECRET-NOTE-A');
insert into player_availability(team_id, player_id, date, hour_mask) values ('${A}', '${PLAYER_A}', '${jstDate(4)}', 7) on conflict do nothing;
set session_replication_role = origin;
-- 退出したユーザー: 一度所属してから退出
insert into team_members(team_id, user_id) values ('${A}', '${U4}');
delete from team_members where team_id = '${A}' and user_id = '${U4}';
delete from user_consents where user_id = '${U5}';
`)
const MEMBER = jwt({ role: 'authenticated', sub: U1, aud: 'authenticated' })
// 招待リンク(チームへの参加)の平文トークン: メンバーが再発行して受け取る
const inviteToken = JSON.parse((await rpc('regenerate_share_token', { p_team_id: A }, MEMBER)).text)
// スケジュール共有リンク: 予定のみ(events)・出欠回答つき(attendance)・無効化・期限切れ
const mkShare = async (kinds, start, end, title) => JSON.parse((await rpc('create_schedule_share', { p_team_id: A, p_kinds: kinds, p_start: start, p_end: end, p_event_ids: null, p_title: title, p_deadline: null }, MEMBER)).text)
const shEvents = await mkShare(['events'], jstDate(0), jstDate(7), 'SECRET-SHARE-TITLE-1')
const shAttend = await mkShare(['events', 'attendance'], jstDate(0), jstDate(7), 'SECRET-SHARE-TITLE-2')
const shRevoked = await mkShare(['events', 'attendance'], jstDate(0), jstDate(7), 'SECRET-SHARE-TITLE-3')
const shExpired = await mkShare(['events', 'attendance'], jstDate(0), jstDate(7), 'SECRET-SHARE-TITLE-4')
const tokenOf = (x) => x?.token ?? x?.[0]?.token
// 日付を個別に選んだ共有リンク(Migration 047。047 を適用したDBだけ): 予定のある日(3日後・練習 IN だけ)と、予定のない日(5日後・参加可能時間)。間の4日後は含めない
const HAS047 = sql(`select to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null`) === 't'
const shDates = HAS047
  ? JSON.parse((await rpc('create_schedule_share_dates', { p_team_id: A, p_dates: [jstDate(3), jstDate(5)], p_availability_dates: [jstDate(5)], p_event_ids: ['aaaaaaaa-5555-0000-0000-000000000001'], p_title: 'SECRET-SHARE-TITLE-5', p_deadline: null }, MEMBER)).text)
  : null
const shareIdOf = (x) => x?.id ?? x?.share_id ?? x?.[0]?.id ?? x?.[0]?.share_id
check('準備: 招待リンク・共有リンクを発行できた(メンバー)', typeof inviteToken === 'string' && [shEvents, shAttend, shRevoked, shExpired].every((x) => typeof tokenOf(x) === 'string'), { inviteToken: typeof inviteToken, shEvents })
await rpc('manage_schedule_share', { p_share_id: shareIdOf(shRevoked), p_action: 'revoke' }, MEMBER)
sql(`set session_replication_role = replica;
     update schedule_shares set created_at = now() - interval '30 days', start_date = current_date - 20, end_date = current_date - 15, deadline = null,
            expires_at = ((current_date - 15 + 8)::timestamp at time zone 'Asia/Tokyo') where id = '${shareIdOf(shExpired)}';
     set session_replication_role = origin;`)
check('準備: 共有リンクの平文トークンをDBに保存していない(SHA-256 のみ)', sql(`select count(*) from schedule_shares where team_id = '${A}' and token_hash = encode(extensions.digest('${tokenOf(shEvents)}', 'sha256'), 'hex')`) === '1'
  && sql(`select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('schedule_shares', 'teams') and column_name in ('token', 'share_token')`) === '0')
check('準備: 招待リンクの平文トークンをDBに保存していない(SHA-256 のみ)', sql(`select share_token_hash = encode(extensions.digest('${inviteToken}', 'sha256'), 'hex') from teams where id = '${A}'`) === 't')

// 対象チームのデータの指紋(書き込みの試行の前後で比べる)
const TABLES_A = ['teams:id', 'team_members:team_id', 'players:team_id', 'games:team_id', 'tournaments:team_id', 'practice_sessions:team_id', 'event_attendance:team_id', 'player_availability:team_id', 'schedule_shares:team_id', 'team_feature_grants:team_id', 'pro_unlock_requests:team_id', 'practice_attendance:team_id']
const fingerprint = () => TABLES_A.map((t) => { const [tb, col] = t.split(':'); return `${tb}=${sql(`select count(*) || ':' || coalesce(md5(string_agg(x::text, '|' order by x::text)), '-') from public.${tb} x where ${col} = '${A}'`)}` }).join(' ')
  + ` stat_events=${sql(`select count(*) from stat_events where game_id = '${GAME_A}'`)}`
const before = fingerprint()

const leaks = (text) => /SECRET-/.test(text) || text.includes(A) || text.includes(PLAYER_A) || text.includes(GAME_A) || text.includes(inviteToken)

// ===== 利用者の属性 =====
const personas = {
  未ログイン_apikeyのみ: jwt({ role: 'anon' }),
  未ログイン_ヘッダーなし: null,
  チーム未所属の匿名ユーザー: jwt({ role: 'authenticated', sub: U3, aud: 'authenticated', is_anonymous: true }),
  他チームのメンバー: jwt({ role: 'authenticated', sub: U2, aud: 'authenticated' }),
  退出したユーザー: jwt({ role: 'authenticated', sub: U4, aud: 'authenticated' }),
  最新の規約に未同意: jwt({ role: 'authenticated', sub: U5, aud: 'authenticated', is_anonymous: true }),
  期限切れのセッション: jwt({ role: 'authenticated', sub: U1, aud: 'authenticated' }, Math.floor(Date.now() / 1000) - 60),
  改ざんしたトークン: MEMBER.slice(0, -4) + 'AAAA',
}
const tables = sql(`select string_agg(table_name, ' ' order by table_name) from information_schema.tables where table_schema = 'public'`).split(' ')
info('対象のテーブル・ビュー', `${tables.length}件`)

for (const [who, tok] of Object.entries(personas)) {
  // (1) テーブル・ビューの直接の読み取り(全件・対象チームの ID を指定)
  const readLeaks = []
  for (const t of tables) {
    for (const q of ['?select=*', `?select=*&team_id=eq.${A}`, `?select=*&id=eq.${A}`, `?select=*&game_id=eq.${GAME_A}`]) {
      const r = await rest(`/${t}${q}`, { token: tok })
      if (r.status < 400 && leaks(r.text)) readLeaks.push(`${t}${q}`)
    }
  }
  check(`${who}: テーブル・ビューを直接読んでも、TEAM A のデータ・ID が返らない(${tables.length}件 × 4種類の条件)`, readLeaks.length === 0, readLeaks)

  // (2) RPC: 対象チーム・他チームの ID を指定
  const calls = [
    ['get_team_entitlements', { p_team_id: A }], ['list_schedule_shares', { p_team_id: A }], ['get_pro_unlock_request', { p_team_id: A }],
    ['request_pro_unlock', { p_team_id: A }], ['regenerate_share_token', { p_team_id: A }],
    ['create_schedule_share', { p_team_id: A, p_kinds: ['events'], p_start: jstDate(0), p_end: jstDate(7), p_event_ids: null, p_title: 'x', p_deadline: null }],
    ['manage_schedule_share', { p_share_id: shareIdOf(shEvents), p_action: 'revoke' }],
    ['increment_lineup_seconds', { p_game_id: GAME_A, p_delta: 10 }],
    ['increment_shooting_entry', { p_game_id: GAME_A, p_player_id: PLAYER_A, p_zone: 'paint', p_attempts: 1, p_makes: 1 }],
    ['record_opponent_score', { p_game_id: GAME_A, p_stat_key: 'fg2_make', p_quarter: 1 }], ['undo_last_opponent_score', { p_game_id: GAME_A }],
    ['get_my_billing_contracts', {}], ['get_attendance_note_status', {}],
    ['get_shared_schedule', { p_token: inviteToken, p_player_id: null }], // 招待リンクのトークンを共有リンクとして使う
  ]
  const rpcLeaks = []
  for (const [fn, args] of calls) {
    const r = await rpc(fn, args, tok)
    if (r.status < 400 && leaks(r.text)) rpcLeaks.push(`${fn}: ${r.text.slice(0, 120)}`)
  }
  const member = await rpc('is_team_member', { check_team_id: A }, tok)
  check(`${who}: RPC に TEAM A の ID を渡しても、データ・招待トークンが返らない(${calls.length}種類)`, rpcLeaks.length === 0, rpcLeaks)
  check(`${who}: is_team_member(TEAM A) は true にならない`, member.text !== 'true', member)

  // (3) 書き込み: 自分を TEAM A に追加・データの変更・削除・権限の付与
  const writes = [
    ['/team_members', 'POST', { team_id: A, user_id: U3 }], ['/team_members', 'POST', { team_id: A, user_id: U2 }],
    [`/teams?id=eq.${A}`, 'PATCH', { name: 'hacked' }], [`/teams?id=eq.${A}`, 'DELETE'],
    ['/players', 'POST', { team_id: A, name: 'x' }], [`/players?team_id=eq.${A}`, 'PATCH', { name: 'x' }], [`/players?team_id=eq.${A}`, 'DELETE'],
    ['/games', 'POST', { team_id: A, opponent_name: 'x', game_type: 'practice' }], [`/games?team_id=eq.${A}`, 'DELETE'],
    ['/stat_events', 'POST', { game_id: GAME_A, player_id: PLAYER_A, stat_key: 'fg3_make', quarter: 1 }],
    ['/team_feature_grants', 'POST', { team_id: A, feature_key: 'schedule', grant_type: 'developer', reason: 'x' }],
    ['/team_feature_grants', 'POST', { team_id: B, feature_key: 'schedule', grant_type: 'developer', reason: 'x' }],
    ['/practice_sessions', 'POST', { team_id: A, session_date: jstDate(5) }], [`/practice_sessions?team_id=eq.${A}`, 'DELETE'],
    ['/event_attendance', 'POST', { team_id: A, event_kind: 'practice', event_id: 'aaaaaaaa-5555-0000-0000-000000000001', player_id: PLAYER_A, response: 'no' }],
    [`/event_attendance?team_id=eq.${A}`, 'PATCH', { note: 'x' }], [`/player_availability?team_id=eq.${A}`, 'DELETE'],
    [`/schedule_shares?team_id=eq.${A}`, 'PATCH', { revoked_at: new Date().toISOString() }],
    ['/pro_unlock_requests', 'POST', { team_id: A }], ['/user_consents', 'POST', { user_id: U1, terms_version: 'x', privacy_version: 'x' }],
  ]
  for (const [p, m, b] of writes) await rest(p, { method: m, body: b, token: tok })
  const after = fingerprint()
  check(`${who}: 書き込み(参加・変更・削除・権限の付与 ${writes.length}種類)が通らず、TEAM A のデータが変わらない`, after === before, { before, after })
  check(`${who}: TEAM B に権限(無料開放)が付与されていない`, sql(`select count(*) from team_feature_grants where team_id = '${B}'`) === '0')
}

// ===== スケジュール共有リンク =====
const anon = personas.未ログイン_apikeyのみ
const open = async (token, player = null, who = anon) => JSON.parse((await rpc('get_shared_schedule', { p_token: token, p_player_id: player }, who)).text)
const ev = await open(tokenOf(shEvents))
const evText = JSON.stringify(ev)
check('共有リンク(予定のみ): 期間内の練習だけが返る(期間外の予定は返らない)', ev.status === 'ok' && evText.includes('SECRET-PRACTICE-LOC-IN') && !evText.includes('SECRET-PRACTICE-LOC-OUT'), evText.slice(0, 300))
check('共有リンク(予定のみ): メンバー名簿・出欠・メモ・参加できる日時・試合の記録・スタッツを返さない', JSON.stringify(ev.roster) === '[]' && !/SECRET-PLAYER|SECRET-NOTE|SECRET-GAME|hour_mask|stat_key|SECRET-GRANT/.test(evText), evText.slice(0, 300))
const at = await open(tokenOf(shAttend), PLAYER_A)
const atText = JSON.stringify(at)
check('共有リンク(出欠回答つき): 名簿(回答者を選ぶため)は返るが、他の選手の出欠・メモは返らない', at.status === 'ok' && atText.includes('SECRET-PLAYER-A') && !atText.includes('SECRET-PLAYER-LEAK'), atText.slice(0, 200))
check('共有リンク: 招待トークン・発行者・共有リンクのトークン(平文・ハッシュ)を返さない', !atText.includes(inviteToken) && !atText.includes(U1) && !/token_hash|share_token/.test(atText))
for (const [label, tok, expect] of [['無効化したリンク', tokenOf(shRevoked), 'revoked'], ['期限切れのリンク', tokenOf(shExpired), 'expired']]) {
  const r = await open(tok)
  check(`共有リンク: ${label}は拒否され、データを返さない(${expect})`, r.status !== 'ok' && Object.keys(r).length === 1 && !leaks(JSON.stringify(r)), r)
  const w = await rpc('save_shared_attendance', { p_token: tok, p_game_id: GAME_A, p_player_id: PLAYER_A, p_response: 'no', p_schedule_key: 'x' }, anon)
  check(`共有リンク: ${label}では出欠を保存できない`, w.status >= 400 || !/"ok"|true/.test(w.text), w)
}
const t0 = tokenOf(shEvents)
const tampered = [t0.slice(0, -1) + (t0.endsWith('A') ? 'B' : 'A'), t0.toUpperCase(), '', 'x'.repeat(5000), "' or 1=1 --", inviteToken, createHash('sha256').update(t0).digest('hex')]
const tamperedRes = []
for (const t of tampered) tamperedRes.push(await open(t))
check(`共有リンク: 改ざん・推測・ハッシュ値・招待トークンでは開けない(${tampered.length}種類)`, tamperedRes.every((r) => r.status !== 'ok' && !leaks(JSON.stringify(r))), tamperedRes)
// 出欠回答つきのリンクで、範囲外(他チームの選手・試合・期間外の予定)に書き込めない
const bad = [
  ['save_shared_attendance', { p_token: tokenOf(shAttend), p_game_id: GAME_B, p_player_id: PLAYER_B, p_response: 'no', p_schedule_key: 'x' }],
  ['save_shared_attendance', { p_token: tokenOf(shAttend), p_game_id: GAME_A, p_player_id: PLAYER_B, p_response: 'no', p_schedule_key: 'x' }],
  ['save_shared_availability', { p_token: tokenOf(shAttend), p_player_id: PLAYER_B, p_changes: { [jstDate(1)]: 7 } }],
  ['save_shared_availability', { p_token: tokenOf(shEvents), p_player_id: PLAYER_A, p_changes: { [jstDate(1)]: 7 } }], // 予定のみのリンク
  ['save_shared_attendance_note', { p_token: tokenOf(shEvents), p_game_id: GAME_A, p_player_id: PLAYER_A, p_note: 'x' }],
]
const fpB = sql(`select count(*) || md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from (select * from event_attendance union all select team_id, 'a', null, null, null, player_id, hour_mask::text, null, updated_at, null, null from player_availability) x`)
const badRes = []
for (const [fn, a] of bad) badRes.push(`${fn}: ${(await rpc(fn, a, anon)).text.slice(0, 80)}`)
check('共有リンク: 他チームの選手・試合、リンクの範囲外(予定のみのリンクでの回答・メモ)には書き込めない', fpB === sql(`select count(*) || md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from (select * from event_attendance union all select team_id, 'a', null, null, null, player_id, hour_mask::text, null, updated_at, null, null from player_availability) x`), badRes)
// 共有リンクを開いても所属・権限は増えない
const u3 = personas.チーム未所属の匿名ユーザー
await open(tokenOf(shAttend), PLAYER_A, u3)
check('共有リンク: 開いた匿名ユーザーがチームに参加しない・権限(is_team_member)が増えない', sql(`select count(*) from team_members where user_id = '${U3}'`) === '0' && (await rpc('is_team_member', { check_team_id: A }, u3)).text === 'false')
check('共有リンク: 開いてもテーブルの直接の読み取りは引き続き拒否される', !leaks((await rest(`/players?team_id=eq.${A}`, { token: u3 })).text) && !leaks((await rest(`/event_attendance?team_id=eq.${A}`, { token: u3 })).text))

// ===== チームの招待リンク(既存) =====
const tamperedInvite = await rpc('redeem_share_token', { p_token: inviteToken.slice(0, -1) + (inviteToken.endsWith('A') ? 'B' : 'A') }, u3)
check('招待リンク: 改ざんしたトークンでは参加できない', tamperedInvite.text.includes('false') && sql(`select count(*) from team_members where user_id = '${U3}'`) === '0', tamperedInvite)
const shareAsInvite = await rpc('redeem_share_token', { p_token: tokenOf(shAttend) }, u3)
check('招待リンク: スケジュール共有リンクのトークンでは参加できない(用途の分離)', shareAsInvite.text.includes('false') && sql(`select count(*) from team_members where user_id = '${U3}'`) === '0', shareAsInvite)
const anonRedeem = await rpc('redeem_share_token', { p_token: inviteToken }, anon)
check('招待リンク: 未ログイン(ユーザーなし)では参加の記録が作られない', anonRedeem.status >= 400 && sql(`select count(*) from team_members where user_id is null`) === '0', anonRedeem.status)
const oldInvite = inviteToken
const newInvite = JSON.parse((await rpc('regenerate_share_token', { p_team_id: A }, MEMBER)).text)
const afterRegen = fingerprint() // メンバーによる招待リンクの再発行(正当な変更)の直後
const oldRes = await rpc('redeem_share_token', { p_token: oldInvite }, u3)
check('招待リンク: 再発行した後の古いリンクでは参加できない(サーバー側で拒否)', oldRes.text.includes('false') && sql(`select count(*) from team_members where user_id = '${U3}'`) === '0', oldRes)
const okRes = await rpc('redeem_share_token', { p_token: newInvite }, u3)
check('招待リンク: 有効なリンクではチームに参加できる(既存の仕様。参加は招待リンクだけ)', okRes.text.includes('true') && sql(`select count(*) from team_members where user_id = '${U3}' and team_id = '${A}'`) === '1', okRes)
check('招待リンク: 参加してもプロ版の権限・管理者の権限は付与されない(チームの権限は無料開放の記録だけで決まる)', sql(`select count(*) from team_feature_grants where created_by = '${U3}'`) === '0' && sql(`select count(*) from team_feature_grants where team_id = '${B}'`) === '0')
sql(`delete from team_members where user_id = '${U3}'`)

// ===== プロ版の権限 =====
const U2T = personas.他チームのメンバー
const ent = await rpc('get_team_entitlements', { p_team_id: B }, U2T)
const share = await rpc('create_schedule_share', { p_team_id: B, p_kinds: ['events'], p_start: jstDate(0), p_end: jstDate(7), p_event_ids: null, p_title: 'x', p_deadline: null }, U2T)
check('プロ版: 権限のないチーム(TEAM B)のメンバーは、自分のチームでも共有リンクを発行できない', share.status >= 400 && sql(`select count(*) from schedule_shares where team_id = '${B}'`) === '0', share)
// 練習(practice_sessions)は無料の練習記録の親のため、チームのメンバーなら作成できる(040 の仕様)。出欠・参加できる日時はプロ版の権限が必要
const sessB = sql(`insert into practice_sessions(team_id, session_date) values ('${B}', '${jstDate(6)}') returning id`).split('\n')[0]
const wAtt = await rest('/event_attendance', { method: 'POST', body: { team_id: B, event_kind: 'practice', event_id: sessB, player_id: PLAYER_B, response: 'yes' }, token: U2T })
const wAv = await rest('/player_availability', { method: 'POST', body: { team_id: B, player_id: PLAYER_B, date: jstDate(6), hour_mask: 7 }, token: U2T })
check('プロ版: 権限のないチームのメンバーは、自分のチームでも出欠・参加できる日時を書き込めない(RLS の RESTRICTIVE ポリシー)', wAtt.status >= 400 && wAv.status >= 400 && sql(`select count(*) from event_attendance where team_id = '${B}'`) === '0' && sql(`select count(*) from player_availability where team_id = '${B}' and date = '${jstDate(6)}'`) === '0', [wAtt.status, wAv.status])
info('get_team_entitlements(TEAM B・自チーム)', ent.text.slice(0, 160))

// ===== 日付を個別に選んだ共有リンク(Migration 047) =====
if (HAS047) {
  // リンクを開くと、その共有リンクの利用回数(last_used_at・calls_on・calls_today。039 の上限の判定用)だけが変わる。
  // それ以外が変わらないことを確かめるため、試行の前の利用回数を控え、試行の後に戻してから比べる
  sql(`drop table if exists public.tmp_share_counters; create table public.tmp_share_counters as select id, last_used_at, calls_on, calls_today from schedule_shares where team_id = '${A}'`)
  const fp047 = fingerprint()
  const anonTok = jwt({ role: 'anon' })
  const t5 = tokenOf(shDates)
  check('047: 日付を個別に選んだリンクを発行できた(メンバー)', typeof t5 === 'string' && t5.length === 43, shDates)
  const g5 = JSON.parse((await rpc('get_shared_schedule', { p_token: t5, p_player_id: PLAYER_A }, anonTok)).text)
  check('047: 選んだ予定だけを返す(期間外・選んでいない予定の場所を含まない)', JSON.stringify(g5.events.map((e) => e.id)) === JSON.stringify(['aaaaaaaa-5555-0000-0000-000000000001']) && !JSON.stringify(g5).includes('SECRET-PRACTICE-LOC-OUT'), g5.events)
  check('047: 選んだ選手の参加可能時間は、参加可能時間を聞く日だけ返す(間の日の登録を返さない)', JSON.stringify(g5.member.availability) === '[]', g5.member)
  check('047: 選んだ日付・参加可能時間の日を返す(連続しない)', JSON.stringify(g5.share.selected_dates) === JSON.stringify([jstDate(3), jstDate(5)]) && JSON.stringify(g5.share.availability_dates) === JSON.stringify([jstDate(5)]))
  const out1 = JSON.parse((await rpc('save_shared_availability', { p_token: t5, p_player_id: PLAYER_A, p_changes: [{ date: jstDate(4), hour_mask: 1 }] }, anonTok)).text)
  const out2 = JSON.parse((await rpc('save_shared_availability', { p_token: t5, p_player_id: PLAYER_A, p_changes: [{ date: jstDate(3), hour_mask: 1 }] }, anonTok)).text)
  const out3 = JSON.parse((await rpc('save_shared_attendance', { p_token: t5, p_game_id: 'aaaaaaaa-5555-0000-0000-000000000002', p_player_id: PLAYER_A, p_response: 'no', p_schedule_key: 'x' }, anonTok)).text)
  const out4 = JSON.parse((await rpc('save_shared_attendance_note', { p_token: t5, p_game_id: 'aaaaaaaa-5555-0000-0000-000000000002', p_player_id: PLAYER_A, p_note: 'x' }, anonTok)).text)
  check('047: 範囲外への書き込みはサーバーで拒否(間の日・予定の日の参加可能時間、選んでいない予定の出欠・メモ)', [out1, out2, out3, out4].every((r) => r.status === 'out_of_scope'), [out1, out2, out3, out4])
  // 改ざん: リンクの範囲(選んだ日付・予定)を、テーブルの直接の変更で広げられない
  const id5 = shareIdOf(shDates)
  const tamper1 = await rest(`/schedule_shares?id=eq.${id5}`, { method: 'PATCH', body: { selected_dates: null, availability_dates: null, event_ids: null }, token: MEMBER })
  const tamper2 = await rest(`/schedule_shares?id=eq.${id5}`, { method: 'PATCH', body: { selected_dates: null }, token: anonTok })
  check('047: メンバー・未ログインとも、テーブルの直接の変更で範囲を広げられない', tamper1.status >= 400 && tamper2.status >= 400 && sql(`select selected_dates is not null and availability_dates is not null and event_ids is not null from schedule_shares where id = '${id5}'`) === 't', [tamper1.status, tamper2.status])
  const cAnon = await rpc('create_schedule_share_dates', { p_team_id: A, p_dates: [jstDate(5)], p_availability_dates: [jstDate(5)] }, anonTok)
  const cOutsider = await rpc('create_schedule_share_dates', { p_team_id: A, p_dates: [jstDate(5)], p_availability_dates: [jstDate(5)] }, personas.チーム未所属の匿名ユーザー)
  const cOther = await rpc('create_schedule_share_dates', { p_team_id: B, p_dates: [jstDate(5)], p_availability_dates: [jstDate(5)] }, personas.他チームのメンバー)
  const cForeignEvent = await rpc('create_schedule_share_dates', { p_team_id: A, p_dates: [jstDate(6)], p_availability_dates: null, p_event_ids: [sql(`select id from practice_sessions where team_id = '${B}' limit 1`) || '00000000-0000-0000-0000-000000000000'] }, MEMBER)
  check('047: 未ログイン・チーム未所属・プロ版の権限のないチーム・他チームの予定の指定では発行できない', [cAnon, cOutsider, cOther, cForeignEvent].every((r) => r.status >= 400), [cAnon.status, cOutsider.status, cOther.status, cForeignEvent.status])
  const gLegacy = JSON.parse((await rpc('get_shared_schedule', { p_token: tokenOf(shAttend), p_player_id: PLAYER_A }, anonTok)).text)
  check('047: 既存のリンク(047 の前に発行)は従来どおり(期間内の予定・参加可能時間の範囲を変えない)', gLegacy.share.selected_dates === null && gLegacy.events.some((e) => e.id === 'aaaaaaaa-5555-0000-0000-000000000001'), gLegacy.share)
  sql(`update schedule_shares s set last_used_at = t.last_used_at, calls_on = t.calls_on, calls_today = t.calls_today from public.tmp_share_counters t where s.id = t.id; drop table public.tmp_share_counters`)
  check('047: 試行の前後で TEAM A のデータは変わらない(共有リンクの利用回数を除く)', fingerprint() === fp047)
} else {
  info('047', '未適用のDB(047 の確認は省略)')
}

// ===== いいね(Migration 046 は未適用) =====
const likeFns = await rpc('get_announcement_like', { p_announcement_id: '2026-12-08-update' }, u3)
check('いいね: 046 未適用の DB では関数がない(404)', likeFns.status === 404, likeFns.status)

check('最終: TEAM A のデータは、メンバーによる招待リンクの再発行を除き、すべての試行の前後で変わっていない', fingerprint() === afterRegen, { afterRegen, now: fingerprint() })

for (const r of results) console.log(r)
const fail = results.filter((r) => r.startsWith('FAIL')).length
const total = results.filter((r) => !r.startsWith('INFO')).length
console.log(`TOTAL ${total} / FAIL ${fail}`)
process.exit(fail ? 1 : 0)
