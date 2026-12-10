-- 048: スケジュールの「未定」の回答の保存と、共有リンクの回答画面の表示形式(TYPE)
--
-- 前提: 047 まで適用済み(036〜047 は変更しない。041 の修復済み)。046(お知らせのいいね)とは独立している。
--
-- 変更の内容
--   1. player_availability に undecided(未定)の列を加える(既存の行は false = 今までどおり。テーブルの書き換えは起きない)
--        回答の状態: hour_mask が 1〜(参加可能)/ 0(参加不可 = 終日NG)/ null かつ undecided(未定)/ null または行なし(未回答)
--        ・未定は hour_mask = null のときだけ(CHECK)。未定を 0(終日NG)で保存しない
--        ・時間帯(hour_mask が null 以外)を保存すると、未定は自動で外れる(トリガー)。旧バージョン(v23.4.0)のアプリは
--          undecided を知らずに hour_mask だけを保存するため、未定の日を参加可能・終日NGに変えたときに未定が残らない
--        ・既存の行の値から過去の未定を推測しない(既存の null はすべて未回答のまま)
--        ・旧バージョンのアプリは hour_mask が null の行を未回答として表示・集計する(未定を参加可能・終日NGとして数えない)
--        ・実行権限・RLS は変えない(列の追加のため、既存のテーブルの権限・ポリシーがそのまま適用される)
--        ・保存期間(038 の自動削除: 日付から1年を経過した行)は、未定の行も同じく削除する(日付だけで判定するため変更なし)
--   2. schedule_shares に display_type(回答画面の表示形式)の列を加える
--        'block'(日付ごとのブロック)/ 'calendar'(カレンダー)/ null(048 の適用前に発行したリンク = 従来どおりカレンダー)
--        表示だけに使う。共有範囲(selected_dates・availability_dates・予定)・閲覧・回答の可否には使わない
--   3. 既存の関数を同じシグネチャ・実行権限のまま置き換える(本文は 047 の定義に、次の内容だけを加えたもの)
--        public.get_shared_schedule      … share に display_type・undecided_supported を、メンバーの回答に undecided_dates(未定の日)を加える。
--                                           未定の日も availability_dates の日だけ返す(047 の範囲のまま)
--        public.save_shared_availability … 各要素に undecided(省略可。true = 未定。hour_mask が null のときだけ)を受け付ける。
--                                           省略は false(048 の適用前のアプリ・旧バージョンからの保存は今までどおり)。
--                                           共有期間・availability_dates の範囲の確認は 047 のまま(範囲外の日は書き込まない)
--   4. 表示形式を指定して発行する関数 create_schedule_share_typed を加える
--        中身は 047 の create_schedule_share_dates(日付・予定の確認・上限・有効期限はすべて同じ)を呼び、発行したリンクに表示形式を記録するだけ。
--        047 の関数は変更しない(旧バージョンのアプリ・048 の適用前のアプリは、従来どおり 047 の関数で発行できる。表示形式は null)。
--        実行の可否は 047 の発行の関数の実行権限に合わせる(047_disable_share_dates.sql・043 の緊急停止でも発行しない)
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。
-- 適用前確認: supabase/checks/048_precheck.sql / 適用後確認: supabase/checks/048_postcheck.sql /
-- データの整合性: supabase/checks/048_integrity_snapshot.sql(適用の直前・直後) / 切り戻し: supabase/rollbacks/048_availability_undecided_rollback.sql

begin;

set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'availability_dates')
     or to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is null then
    raise exception '048 の前提(047)が満たされていません。supabase/checks/047_postcheck.sql で確かめてください';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'player_availability' and column_name = 'undecided')
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'display_type')
     or to_regprocedure('public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text)') is not null
     or to_regprocedure('app_private.player_availability_clear_undecided()') is not null then
    raise exception '048 はすでに適用されているか、048 の一部が残っています。supabase/checks/048_postcheck.sql で状態を確かめてください';
  end if;
end;
$$;

-- 置き換える関数(と実行権限を参照する 047 の発行の関数)が、047 の定義のままであることを確かめる。
-- 本体の MD5(pg_proc.prosrc)・所有者・SECURITY DEFINER・search_path・実行権限(PUBLIC・anon・authenticated・service_role)が
-- 想定と1つでも違う場合は、何も変更せずに中断する。実行権限は「稼働中」か「緊急停止中(043・047 の手順)」のどちらか
do $$
declare
  r record;
begin
  for r in
    select f.sig, f.md5, f.acls, p.oid is not null as present, md5(p.prosrc) as cur_md5,
           pg_get_userbyid(p.proowner) as owner, p.prosecdef as secdef,
           coalesce(p.proconfig @> array['search_path=""'], false) as sp,
           case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
           || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
           || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
           || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end as acl
      from (values
        ('public.get_shared_schedule(text, uuid)', '2e5a7508b0d4affe5836ce37764720f7', array['0110', '0000']),
        ('public.save_shared_availability(text, uuid, jsonb)', 'e460af0a6ae57c03476c3e0515029362', array['0110', '0000']),
        ('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', '37a892c33b285097b868d3ad478dfadf', array['0010', '0000'])
      ) as f(sig, md5, acls)
      left join pg_proc p on p.oid = to_regprocedure(f.sig)
  loop
    if not r.present or r.cur_md5 <> r.md5 or r.owner <> 'postgres' or not r.secdef or not r.sp or not (r.acl = any(r.acls)) then
      raise exception '048 の前提: % の定義・所有者・実行権限が想定と異なります(MD5 %、所有者 %、権限 %)。何も変更していません。supabase/checks/048_precheck.sql で確かめてください',
        r.sig, coalesce(r.cur_md5, '(なし)'), coalesce(r.owner, '(なし)'), coalesce(r.acl, '(なし)');
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. 未定(player_availability.undecided)
-- ---------------------------------------------------------------------------
-- 定数の既定値の列の追加はテーブルを書き換えない。CHECK は NOT VALID で加えてから検証する(検証中も読み書きを止めない)
alter table public.player_availability
  add column undecided boolean not null default false;
alter table public.player_availability
  add constraint player_availability_undecided_check check (not undecided or hour_mask is null) not valid;
alter table public.player_availability validate constraint player_availability_undecided_check;

-- 時間帯(参加可能・終日NG)を保存したら未定を外す。旧バージョンのアプリ(undecided を送らない)からの保存でも未定が残らない
create function app_private.player_availability_clear_undecided()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.hour_mask is not null then
    new.undecided := false;
  end if;
  return new;
end;
$$;
revoke all on function app_private.player_availability_clear_undecided() from public, anon, authenticated, service_role;

create trigger trg_player_availability_clear_undecided before insert or update on public.player_availability
  for each row execute function app_private.player_availability_clear_undecided();

-- ---------------------------------------------------------------------------
-- 2. 回答画面の表示形式(schedule_shares.display_type)。既存の行は null(従来どおり)
-- ---------------------------------------------------------------------------
alter table public.schedule_shares
  add column display_type text constraint schedule_shares_display_type_check check (display_type is null or display_type in ('block', 'calendar'));

-- ---------------------------------------------------------------------------
-- 3. 既存の関数の置き換え(同じシグネチャ。create or replace のため実行権限・緊急停止の状態はそのまま)
-- ---------------------------------------------------------------------------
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
      -- 047: 選んだ日付(連続しない日付を含む)と、参加可能時間を聞く日付。047 の適用前に発行したリンクは null(期間内のすべての日)
      'selected_dates', to_jsonb(s.selected_dates), 'availability_dates', to_jsonb(s.availability_dates),
      'event_scope', s.event_scope,
      -- 048: 回答画面の表示形式(block = 日付ごとのブロック / calendar = カレンダー)。048 の適用前に発行したリンクは null(従来どおりカレンダー)。
      --      表示だけに使う(共有範囲・閲覧・回答の可否には使わない)
      'display_type', s.display_type,
      -- 048: 「未定」を保存できるサーバーか(アプリが未定の回答を送るかどうかの判定に使う)
      'undecided_supported', true,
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
           and (s.availability_dates is null or a.date = any(s.availability_dates))
      ), '[]'::jsonb) else '[]'::jsonb end,
      -- 048: 「未定」と回答した日(hour_mask は null)。availability(時間帯の回答)とは別に返す(旧バージョンのアプリは読まず、未回答として表示する)
      'undecided_dates', case when 'availability' = any(s.kinds) then coalesce((
        select jsonb_agg(a.date order by a.date)
          from public.player_availability a
         where a.player_id = p_player_id and a.team_id = s.team_id
           and a.date between s.start_date and s.end_date and a.undecided
           and (s.availability_dates is null or a.date = any(s.availability_dates))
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
  v_ignored integer := 0;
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
  -- 形式: 各要素は { date: "YYYY-MM-DD"(文字列), hour_mask: 整数 または null, undecided(048。省略可): true / false } のオブジェクトで、ほかのキーを持たない。
  --       undecided = true(未定)は hour_mask = null のときだけ。省略・false は未定ではない(048 の適用前のアプリ・旧バージョンの送り方のまま)
  if exists (
    select 1 from jsonb_array_elements(p_changes) c
     where jsonb_typeof(c) <> 'object'
        or not (c ? 'date') or not (c ? 'hour_mask')
        or exists (select 1 from jsonb_object_keys(c) k where k not in ('date', 'hour_mask', 'undecided'))
        or (c ? 'undecided' and jsonb_typeof(c->'undecided') <> 'boolean')
        or (case when jsonb_typeof(c->'undecided') = 'boolean' then (c->>'undecided')::boolean else false end and jsonb_typeof(c->'hour_mask') <> 'null')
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
    -- 047: 参加可能時間を聞く日付を選んだリンク(availability_dates あり)は、その日付だけを保存する。
    --   選ばなかった日(期間内の間の日・出欠を聞く日)は保存せずに無視する(書き込まない)。
    --   047 の適用前のアプリ(v23.4.0 の PWA)は期間内のすべての日を入力でき、変更をまとめて送るため、全体を拒否すると
    --   選んだ日の回答まで保存できなくなる。選んだ日が1つも含まれない場合だけ out_of_scope を返す
    if s.availability_dates is not null then
      v_ignored := (select count(distinct (c->>'date')::date) from jsonb_array_elements(p_changes) c
                     where not ((c->>'date')::date = any(s.availability_dates)));
      if not exists (select 1 from jsonb_array_elements(p_changes) c where (c->>'date')::date = any(s.availability_dates)) then
        return jsonb_build_object('status', 'out_of_scope');
      end if;
    end if;

    -- 同じ日付が複数あるときは後の値を使う
    insert into public.player_availability (team_id, player_id, date, hour_mask, undecided)
    select s.team_id, p_player_id, x.d, x.m, x.u
      from (
        select distinct on ((c.value->>'date')::date) (c.value->>'date')::date as d,
               case when jsonb_typeof(c.value->'hour_mask') = 'number' then (c.value->>'hour_mask')::integer end as m,
               case when jsonb_typeof(c.value->'undecided') = 'boolean' then (c.value->>'undecided')::boolean else false end as u
          from jsonb_array_elements(p_changes) with ordinality as c(value, ord)
         order by (c.value->>'date')::date, c.ord desc
      ) x
     where s.availability_dates is null or x.d = any(s.availability_dates)
    on conflict (player_id, date) do update set hour_mask = excluded.hour_mask, undecided = excluded.undecided
     where public.player_availability.team_id = excluded.team_id;
    get diagnostics v_count = row_count;
  exception when data_exception then
    -- 実在しない日付(2026-02-30 など)など、入力の形式の誤り。保存は取り消し、呼び出し回数は残す
    return jsonb_build_object('status', 'invalid_request');
  end;
  if v_ignored > 0 then
    return jsonb_build_object('status', 'ok', 'saved', v_count, 'ignored', v_ignored);
  end if;
  return jsonb_build_object('status', 'ok', 'saved', v_count);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. 表示形式を指定した発行(047 の発行の関数を呼び、表示形式を記録するだけ。日付・予定・上限の確認は 047 のまま)
-- ---------------------------------------------------------------------------
create function public.create_schedule_share_typed(
  p_team_id uuid,
  p_dates date[],
  p_availability_dates date[],
  p_event_ids uuid[],
  p_title text,
  p_deadline date,
  p_display_type text
) returns table (id uuid, token text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
begin
  -- 047 の発行の停止中(047_disable_share_dates.sql)・共有リンクの緊急停止中(043。047 の関数の中でも確かめる)は発行しない
  if not has_function_privilege('authenticated', 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', 'execute') then
    raise exception '現在、共有リンクを発行できません' using errcode = '42501';
  end if;
  if p_display_type is null or p_display_type not in ('block', 'calendar') then
    raise exception '回答画面の表示形式を選んでください' using errcode = '22023';
  end if;
  select x.id, x.token, x.expires_at into r
    from public.create_schedule_share_dates(p_team_id, p_dates, p_availability_dates, p_event_ids, p_title, p_deadline) x;
  update public.schedule_shares s set display_type = p_display_type where s.id = r.id;
  return query select r.id, r.token, r.expires_at;
end;
$$;
revoke all on function public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text) from public, anon, authenticated, service_role;
-- 047 の発行の関数が稼働中(停止中でない)のときだけ、authenticated に実行権限を付ける
do $$
begin
  if has_function_privilege('authenticated', 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', 'execute') then
    grant execute on function public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text) to authenticated;
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
