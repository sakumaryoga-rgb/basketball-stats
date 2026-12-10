-- 047 の切り戻し(047 の適用前の状態に戻す)
--
-- 全体を1つのトランザクションで実行する。途中で失敗・中断した場合は、トランザクション全体が取り消され、何も変更されない。
--
-- 0. 状態の確認: 047 がすべて適用された状態(2つの列・発行の関数・置き換えた3関数の本体が 047 の定義)であることを確かめる。
--    047 が未適用・一部だけ残っている・関数が想定と違う場合は、例外で中断する(何も変更しない。NOTICE だけ出して続けることはしない)。
-- 1. テーブルのロック: schedule_shares を ACCESS EXCLUSIVE でロックする(このトランザクションで最初に取るロック。ほかのテーブルはロックしない)。
--    ・実行中の共有リンクの操作(発行・閲覧・回答・無効化)が終わるのを待ってから進む(lock_timeout 5秒。取れなければ中断し、何も変更しない)
--    ・ロックの取得後は、コミットまで新しいリンクの発行(行の追加)・閲覧・回答はロックの解放を待つ。
--      解放後、待っていた 047 の発行は、関数・列が消えているためエラーになる(リンクは作られない)
-- 2. 新規発行の停止: create_schedule_share_dates の実行権限を外す(コミット後に新しく始まる呼び出しも止める)
-- 3. 047 で発行したリンク(selected_dates あり)をすべて無効にする。列を消すと、それらのリンクは開始日〜終了日のすべての日・
--    (予定を選ばなかったリンクでは)期間内のすべての予定が対象になり、公開範囲が広がるため、列を消す前に無効にする
--    (行は残す。30日後に既存の自動削除で消える)。無効になっていないリンクが1件でも残っていれば中断する
-- 4. 発行の関数 create_schedule_share_dates・一覧の日付の関数 list_schedule_share_dates を削除し、置き換えた3つの関数を 041 の修復・043・039 の定義に戻す
--    (同じシグネチャの create or replace のため、実行権限 = 043 の緊急停止の状態はそのまま)
-- 5. 2つの列を削除する
-- 6. 戻した3関数の本体の MD5 が 047 の適用前と一致し、実行権限が切り戻しの前と同じであることを確かめる(違えば中断)
--
-- 何度実行しても安全: 2回目以降(047 が未適用)は 0. で中断し、何も変更しない。

begin;

set local lock_timeout = '5s';

-- 0. 状態の確認(何も変更しない)
do $$
declare
  v_cols integer;
  v_bad text;
begin
  select count(*) into v_cols from information_schema.columns
   where table_schema = 'public' and table_name = 'schedule_shares' and column_name in ('selected_dates', 'availability_dates');
  if v_cols = 0 and to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is null
     and to_regprocedure('public.list_schedule_share_dates(uuid)') is null then
    raise exception '047 は適用されていません。切り戻しは不要です(何も変更していません)';
  end if;
  if v_cols <> 2 or to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is null
     or to_regprocedure('public.list_schedule_share_dates(uuid)') is null then
    raise exception '047 の一部だけが残っている想定外の状態です(列 % 個)。何も変更していません。supabase/checks/047_postcheck.sql で状態を確かめてください', v_cols;
  end if;
  select string_agg(split_part(f.sig, '(', 1), ',') into v_bad
    from (values
    ('app_private.schedule_share_events(public.schedule_shares)', '98d09db3f067f57f235dfc77d1842c64'),
    ('public.get_shared_schedule(text, uuid)', '2e5a7508b0d4affe5836ce37764720f7'),
    ('public.save_shared_availability(text, uuid, jsonb)', 'e460af0a6ae57c03476c3e0515029362')
  ) as f(sig, md5)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.md5 or pg_get_userbyid(p.proowner) is distinct from 'postgres';
  if v_bad is not null then
    raise exception '置き換えた関数(%)が 047 の定義と異なります。何も変更していません', v_bad;
  end if;
end;
$$;

-- 切り戻しの前の実行権限(6. で比べる。このトランザクションの中だけの一時テーブル)
create temporary table rollback_047_acl on commit drop as
  select f.sig, case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
           || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
           || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
           || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end as acl
    from (values
    ('app_private.schedule_share_events(public.schedule_shares)', 'af13e382776dabb0ef1f76a2f4f23820'),
    ('public.get_shared_schedule(text, uuid)', 'c956c6ed3a569192d6749dca9b0d13f2'),
    ('public.save_shared_availability(text, uuid, jsonb)', 'c4c8f2abb24ddfd090ecd7ea1a9dd1b1')
  ) as f(sig, md5)
    join pg_proc p on p.oid = to_regprocedure(f.sig);

-- 1. テーブルのロック(実行中の共有リンクの操作が終わるまで待つ。新しい発行・閲覧・回答はコミットまで待たせる)
lock table public.schedule_shares in access exclusive mode;

-- 2. 新規発行の停止
revoke execute on function public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date) from public, anon, authenticated, service_role;

-- 3. 047 で発行したリンクをすべて無効にし、残っていないことを確かめる
update public.schedule_shares set revoked_at = now() where selected_dates is not null and revoked_at is null;

do $$
declare
  v_left integer;
begin
  select count(*) into v_left from public.schedule_shares where selected_dates is not null and revoked_at is null;
  if v_left > 0 then
    raise exception '047 で発行した有効なリンクが % 件残っています。何も変更していません', v_left;
  end if;
end;
$$;

-- 4. 発行の関数・一覧の日付の関数の削除と、置き換えた3関数の復元
drop function public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date);
drop function public.list_schedule_share_dates(uuid);

create or replace function app_private.schedule_share_events(p_share public.schedule_shares)
returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text)
language sql stable security definer set search_path = '' as $$
  select 'practice', s.id, s.session_date, s.start_time, s.end_time, s.location, null::text, app_private.practice_session_key(s)
    from public.practice_sessions s
   where p_share.event_scope in (2, 3)
     and s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or s.id = any(coalesce(p_share.event_ids, '{}')))
  union all
  select 'official', g.id, g.game_date, g.start_time, g.end_time, g.location, g.opponent_name, app_private.schedule_key_of(g)
    from public.games g
   where p_share.event_scope in (2, 3)
     and g.team_id = p_share.team_id
     and g.game_type = 'official'
     and g.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or g.id = any(coalesce(p_share.official_game_ids, '{}')))
  union all
  -- 大会(041。event_scope = 3 のリンクだけ。opponent_name の列には大会名を入れて返す)
  select 'tournament', t.id, t.game_date, t.start_time, t.end_time, t.location, t.name, app_private.tournament_key(t)
    from public.tournaments t
   where p_share.event_scope = 3
     and t.team_id = p_share.team_id
     and t.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or t.id = any(coalesce(p_share.tournament_ids, '{}')));
$$;

-- ---------------------------------------------------------------------------
-- 7. 共有リンクの発行(041 の定義)

create or replace function public.get_shared_schedule(p_token text, p_player_id uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  v_writable boolean;
  v_result jsonb;
  v_player boolean := false;
begin
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  v_writable := s.kinds && array['availability', 'attendance']::text[];

  v_result := jsonb_build_object(
    'status', 'ok',
    'share', jsonb_build_object(
      'id', s.id, 'team_id', s.team_id,
      'team_name', (select t.name from public.teams t where t.id = s.team_id),
      'kinds', to_jsonb(s.kinds), 'start_date', s.start_date, 'end_date', s.end_date,
      'title', s.title, 'deadline', s.deadline,
      'event_scope', s.event_scope,
      -- メモ: 043 の適用後に発行したリンク(notes_allowed)で、出欠回答を含むものだけ。
      -- notes = メモを保存できるか(リンクが対応 かつ メモの保存が停止中でない かつ メモの保存の関数を実行できる = 共有リンクの
      -- 停止・039 の手順での再開などで実行権限が戻っていない場合は false。入力欄を出す条件と、保存できる条件を一致させる)
      'notes_supported', s.notes_allowed and 'attendance' = any(s.kinds),
      'notes', s.notes_allowed and 'attendance' = any(s.kinds)
               and app_private.attendance_note_saving_enabled()
               and has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute'),
      -- 開発・テスト専用チームか(Previewのアプリが、テスト専用チーム以外の共有リンクを閲覧のみにするために使う。
      -- DB側の認可(トークン・RLS)とは別。本番のアプリでは使わない)
      'is_test_team', coalesce((select a.is_test_team from public.team_attributes a where a.team_id = s.team_id), false)
    ),
    'events', case when s.kinds && array['events', 'attendance']::text[] then coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'kind', x.kind, 'game_type', x.kind,
               'opponent_name', case when x.kind = 'tournament' then null else x.opponent_name end,
               'name', case when x.kind = 'tournament' then x.opponent_name end,
               'game_date', x.event_date,
               'start_time', x.start_time, 'end_time', x.end_time, 'location', x.location
             ) order by x.event_date, x.start_time nulls last, x.kind, x.id)
        from app_private.schedule_share_events(s) x
    ), '[]'::jsonb) else '[]'::jsonb end,
    'roster', case when v_writable then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'number', p.number, 'position', p.position)
                       order by p.sort_order, p.number nulls last, p.name)
        from public.players p
       where p.team_id = s.team_id and p.guest_game_id is null
    ), '[]'::jsonb) else '[]'::jsonb end
  );

  if v_writable and p_player_id is not null then
    select exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null)
      into v_player;
  end if;
  if v_player then
    v_result := v_result || jsonb_build_object('member', jsonb_build_object(
      'player_id', p_player_id,
      'availability', case when 'availability' = any(s.kinds) then coalesce((
        select jsonb_agg(jsonb_build_object('date', a.date, 'hour_mask', a.hour_mask) order by a.date)
          from public.player_availability a
         where a.player_id = p_player_id and a.team_id = s.team_id
           and a.date between s.start_date and s.end_date and a.hour_mask is not null
      ), '[]'::jsonb) else '[]'::jsonb end,
      'attendance', case when 'attendance' = any(s.kinds) then coalesce((
        select jsonb_agg(jsonb_build_object('game_id', ea.event_id, 'kind', ea.event_kind, 'response', ea.response,
                                            'schedule_key', ea.schedule_key, 'note', case when s.notes_allowed then ea.note end))
          from public.event_attendance ea
          join app_private.schedule_share_events(s) x on x.kind = ea.event_kind and x.id = ea.event_id
         where ea.player_id = p_player_id and ea.team_id = s.team_id
           and (ea.response is not null or (s.notes_allowed and ea.note is not null))
      ), '[]'::jsonb) else '[]'::jsonb end
    ));
  end if;
  return v_result;
end;
$$;

create or replace function public.save_shared_availability(p_token text, p_player_id uuid, p_changes jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  v_cutoff date := app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date);
  v_count integer;
begin
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  if not ('availability' = any(s.kinds))
     or not exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null) then
    return jsonb_build_object('status', 'forbidden');
  end if;
  -- (配列でない値に jsonb_array_length を使うと例外になるため、先に型だけを確かめる)
  if jsonb_typeof(p_changes) is distinct from 'array' then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  if jsonb_array_length(p_changes) not between 1 and 62 then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  -- 形式: 各要素は { date: "YYYY-MM-DD"(文字列), hour_mask: 整数 または null } のオブジェクトで、ほかのキーを持たない
  if exists (
    select 1 from jsonb_array_elements(p_changes) c
     where jsonb_typeof(c) <> 'object'
        or not (c ? 'date') or not (c ? 'hour_mask')
        or exists (select 1 from jsonb_object_keys(c) k where k not in ('date', 'hour_mask'))
        or jsonb_typeof(c->'date') <> 'string' or (c->>'date') !~ '^\d{4}-\d{2}-\d{2}$'
        or jsonb_typeof(c->'hour_mask') not in ('null', 'number')
        or (jsonb_typeof(c->'hour_mask') = 'number' and (c->>'hour_mask') !~ '^\d{1,8}$')
  ) then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  begin
    -- 範囲: 日付は共有期間内かつ保存期間の基準日以降、値は24時間分のビット
    if exists (
      select 1 from jsonb_array_elements(p_changes) c
       where (c->>'date')::date not between greatest(s.start_date, v_cutoff) and s.end_date
          or (jsonb_typeof(c->'hour_mask') = 'number' and (c->>'hour_mask')::integer > 16777215)
    ) then
      return jsonb_build_object('status', 'out_of_scope');
    end if;

    -- 同じ日付が複数あるときは後の値を使う
    insert into public.player_availability (team_id, player_id, date, hour_mask)
    select s.team_id, p_player_id, x.d, x.m
      from (
        select distinct on ((c.value->>'date')::date) (c.value->>'date')::date as d,
               case when jsonb_typeof(c.value->'hour_mask') = 'number' then (c.value->>'hour_mask')::integer end as m
          from jsonb_array_elements(p_changes) with ordinality as c(value, ord)
         order by (c.value->>'date')::date, c.ord desc
      ) x
    on conflict (player_id, date) do update set hour_mask = excluded.hour_mask
     where public.player_availability.team_id = excluded.team_id;
    get diagnostics v_count = row_count;
  exception when data_exception then
    -- 実在しない日付(2026-02-30 など)など、入力の形式の誤り。保存は取り消し、呼び出し回数は残す
    return jsonb_build_object('status', 'invalid_request');
  end;
  return jsonb_build_object('status', 'ok', 'saved', v_count);
end;
$$;


-- 5. 列の削除
alter table public.schedule_shares drop column availability_dates;
alter table public.schedule_shares drop column selected_dates;

-- 6. 復元の確認(違えば中断し、何も変更しない)
do $$
declare
  v_bad text;
begin
  select string_agg(split_part(f.sig, '(', 1), ',') into v_bad
    from (values
    ('app_private.schedule_share_events(public.schedule_shares)', 'af13e382776dabb0ef1f76a2f4f23820'),
    ('public.get_shared_schedule(text, uuid)', 'c956c6ed3a569192d6749dca9b0d13f2'),
    ('public.save_shared_availability(text, uuid, jsonb)', 'c4c8f2abb24ddfd090ecd7ea1a9dd1b1')
  ) as f(sig, md5)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
    left join rollback_047_acl a on a.sig = f.sig
   where md5(p.prosrc) is distinct from f.md5 or pg_get_userbyid(p.proowner) is distinct from 'postgres'
      or a.acl is distinct from (case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
           || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
           || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
           || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end);
  if v_bad is not null then
    raise exception '復元した関数(%)の本体・所有者・実行権限が 047 の適用前と一致しません。何も変更していません', v_bad;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name in ('selected_dates', 'availability_dates'))
     or to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null
     or to_regprocedure('public.list_schedule_share_dates(uuid)') is not null then
    raise exception '047 の列・関数が残っています。何も変更していません';
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;

-- 切り戻し後の確認(読み取りのみ)。期待値(1行): f|f|f|running(043 の緊急停止中だった場合は f|f|f|stopped)
-- 4列目は supabase/checks/047_precheck.sql の fn_defs と同じ(047 の適用前の定義・実行権限に戻ったこと)
with fn(sig, md5, acl_running, acl_stopped) as (values
        ('app_private.schedule_share_events(public.schedule_shares)', 'af13e382776dabb0ef1f76a2f4f23820', '0000', '0000'),
        ('public.get_shared_schedule(text, uuid)', 'c956c6ed3a569192d6749dca9b0d13f2', '0110', '0000'),
        ('public.save_shared_availability(text, uuid, jsonb)', 'c4c8f2abb24ddfd090ecd7ea1a9dd1b1', '0110', '0000'),
        ('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', '0805d438c18c0784663e897f99533838', '0010', '0000'),
        ('public.list_schedule_shares(uuid)', '9b62e2046a58e338f2c7ef2b08a6ad3c', '0010', '0000')
), cur as (
  select f.*, md5(p.prosrc) as cur_md5, pg_get_userbyid(p.proowner) as owner,
         p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) as definer,
         case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
         || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
         || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
         || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end as acl
    from fn f left join pg_proc p on p.oid = to_regprocedure(f.sig)
), defs as (
  select case
           when exists (select 1 from cur where cur_md5 is distinct from md5 or owner is distinct from 'postgres' or not coalesce(definer, false))
             then 'mismatch:' || (select string_agg(split_part(sig, '(', 1), ',' order by sig) from cur where cur_md5 is distinct from md5 or owner is distinct from 'postgres' or not coalesce(definer, false))
           when (select bool_and(acl = acl_running) from cur) then 'running'
           when (select bool_and(acl = acl_stopped) from cur) then 'stopped'
           else 'acl_mismatch:' || (select string_agg(split_part(sig, '(', 1) || '=' || acl, ',' order by sig) from cur where acl not in (acl_running, acl_stopped))
         end as fn_defs
)
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name in ('selected_dates', 'availability_dates')) as columns_left,
  to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null
    or to_regprocedure('public.list_schedule_share_dates(uuid)') is not null as function_left,
  position('selected_dates' in pg_get_functiondef('app_private.schedule_share_events(public.schedule_shares)'::regprocedure)) > 0 as events_has_047,
  (select fn_defs from defs) as fn_defs;
