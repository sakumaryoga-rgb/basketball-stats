-- 047: スケジュール共有リンクの日付の個別選択(連続しない日付)と、回答の種類の自動判定
--
-- 前提: 045 まで適用済み、かつ 041 の修復(supabase/ops/repair_041/03_修復.sql)を適用済みであること。
--       036〜046 は変更しない。046(お知らせのいいね)とは独立しており、046 の適用の有無にかかわらず適用・切り戻しできる。
--
-- 変更の内容
--   ・schedule_shares に2つの列を加える(既存のリンクは null のまま = 動きは変わらない)
--       selected_dates     … 共有する日付(連続しない日付を含む)。null = 開始日〜終了日のすべて(047 の適用前のリンク)
--       availability_dates … 参加可能時間を聞く日付(selected_dates の一部)。null = 共有期間のすべて(047 の適用前のリンク)
--   ・新しい発行の関数 create_schedule_share_dates(日付・参加可能時間を聞く日付・出欠を聞く予定を個別に指定)
--       - 予定は「選んだ予定」だけを保存する(期間内のすべての予定にはしない)。発行後に予定を追加・変更・削除しても、範囲は広がらない
--       - 開始日・終了日は選んだ日付の最初と最後(有効期限・保存期間・自動削除の計算は 039〜043 と同じ)
--       - 実行の可否は既存の発行の関数(create_schedule_share)の実行権限に合わせる(039・043 の緊急停止の手順でも止まる)
--   ・既存の関数を同じシグネチャ・実行権限のまま置き換える(本文は 041 の修復・043 の定義に、次の条件だけを加えたもの)
--       app_private.schedule_share_events … selected_dates があるリンクは、その日付の予定だけを返す(参加可能時間を聞く日へ後から移動した予定は返さない)
--       public.get_shared_schedule        … share に selected_dates・availability_dates を加え、参加可能時間は availability_dates の日だけ返す
--       public.save_shared_availability   … availability_dates があるリンクは、その日付だけを保存する(ほかの日は書き込まずに無視。
--                                            選んだ日が1つもなければ out_of_scope。旧バージョンの PWA から送られても、選んだ日の回答は保存できる)
--     出欠・メモの保存(save_shared_attendance・save_shared_attendance_note)は schedule_share_events で範囲を判定するため、置き換えない
--   ・発行済みのリンクの一覧の表示用に list_schedule_share_dates(リンクの ID と選んだ日付だけ。メンバーのみ)を加える
--   ・既存の発行の関数 create_schedule_share・一覧の関数 list_schedule_shares は変更しない(047 の適用前のアプリからの発行も、従来どおり動く)
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('app_private.tournament_key(public.tournaments)') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'notes_allowed')
     or to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is null then
    raise exception '047 の前提(041 の修復・043)が満たされていません。041 の修復後確認(supabase/ops/repair_041/04_修復後確認.sql)を確かめてください';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name in ('selected_dates', 'availability_dates'))
     or to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null
     or to_regprocedure('public.list_schedule_share_dates(uuid)') is not null then
    raise exception '047 はすでに適用されているか、047 の一部が残っています。supabase/checks/047_postcheck.sql で状態を確かめてください';
  end if;
end;
$$;

-- 置き換える関数(と実行権限を参照する既存の発行の関数)が、041 の修復後・043 の定義のままであることを確かめる。
-- 本体の MD5(pg_proc.prosrc)・所有者・SECURITY DEFINER・search_path・実行権限(PUBLIC・anon・authenticated・service_role)が
-- 想定と1つでも違う場合は、何も変更せずに中断する(041 のときのような、本番の定義の食い違いの上に上書きしない)。
-- 実行権限は「稼働中」か「043 の緊急停止中(supabase/ops/043_disable_share_links.sql)」のどちらかであること。
do $$
declare
  r record;
begin
  for r in
    select f.sig, f.md5, f.acl_running, f.acl_stopped, p.oid is not null as present, md5(p.prosrc) as cur_md5,
           pg_get_userbyid(p.proowner) as owner, p.prosecdef as secdef,
           coalesce(p.proconfig @> array['search_path=""'], false) as sp,
           case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
           || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
           || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
           || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end as acl
      from (values
        ('app_private.schedule_share_events(public.schedule_shares)', 'af13e382776dabb0ef1f76a2f4f23820', '0000', '0000'),
        ('public.get_shared_schedule(text, uuid)', 'c956c6ed3a569192d6749dca9b0d13f2', '0110', '0000'),
        ('public.save_shared_availability(text, uuid, jsonb)', 'c4c8f2abb24ddfd090ecd7ea1a9dd1b1', '0110', '0000'),
        ('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', '0805d438c18c0784663e897f99533838', '0010', '0000'),
        ('public.list_schedule_shares(uuid)', '9b62e2046a58e338f2c7ef2b08a6ad3c', '0010', '0000')
      ) as f(sig, md5, acl_running, acl_stopped)
      left join pg_proc p on p.oid = to_regprocedure(f.sig)
  loop
    if not r.present or r.cur_md5 <> r.md5 or r.owner <> 'postgres' or not r.secdef or not r.sp
       or r.acl not in (r.acl_running, r.acl_stopped) then
      raise exception '047 の前提: % の定義・所有者・実行権限が想定と異なります(MD5 %、所有者 %、権限 %)。何も変更していません。supabase/checks/047_precheck.sql で確かめてください',
        r.sig, coalesce(r.cur_md5, '(なし)'), coalesce(r.owner, '(なし)'), coalesce(r.acl, '(なし)');
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. 列の追加(既存の行は null。テーブルの書き換えは起きない)
-- ---------------------------------------------------------------------------
alter table public.schedule_shares
  add column selected_dates date[] constraint schedule_shares_selected_dates_check
    check (selected_dates is null or (cardinality(selected_dates) between 1 and 62 and array_position(selected_dates, null) is null)),
  add column availability_dates date[] constraint schedule_shares_availability_dates_check
    check (availability_dates is null or (selected_dates is not null and cardinality(availability_dates) >= 1
                                          and array_position(availability_dates, null) is null and availability_dates <@ selected_dates));

-- ---------------------------------------------------------------------------
-- 2. 既存の関数の置き換え(同じシグネチャ。create or replace のため実行権限・緊急停止の状態はそのまま)
-- ---------------------------------------------------------------------------
create or replace function app_private.schedule_share_events(p_share public.schedule_shares)
returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text)
language sql stable security definer set search_path = '' as $$
  select 'practice', s.id, s.session_date, s.start_time, s.end_time, s.location, null::text, app_private.practice_session_key(s)
    from public.practice_sessions s
   where p_share.event_scope in (2, 3)
     and s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or s.id = any(coalesce(p_share.event_ids, '{}')))
     and (p_share.selected_dates is null or s.session_date = any(p_share.selected_dates))
     -- 参加可能時間を聞く日へ後から移動した予定は返さない(その日に出欠の回答を加えない・共有範囲を広げない)
     and (p_share.availability_dates is null or s.session_date <> all(p_share.availability_dates))
  union all
  select 'official', g.id, g.game_date, g.start_time, g.end_time, g.location, g.opponent_name, app_private.schedule_key_of(g)
    from public.games g
   where p_share.event_scope in (2, 3)
     and g.team_id = p_share.team_id
     and g.game_type = 'official'
     and g.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or g.id = any(coalesce(p_share.official_game_ids, '{}')))
     and (p_share.selected_dates is null or g.game_date = any(p_share.selected_dates))
     -- 参加可能時間を聞く日へ後から移動した予定は返さない(その日に出欠の回答を加えない・共有範囲を広げない)
     and (p_share.availability_dates is null or g.game_date <> all(p_share.availability_dates))
  union all
  -- 大会(041。event_scope = 3 のリンクだけ。opponent_name の列には大会名を入れて返す)
  select 'tournament', t.id, t.game_date, t.start_time, t.end_time, t.location, t.name, app_private.tournament_key(t)
    from public.tournaments t
   where p_share.event_scope = 3
     and t.team_id = p_share.team_id
     and t.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or t.id = any(coalesce(p_share.tournament_ids, '{}')))
     and (p_share.selected_dates is null or t.game_date = any(p_share.selected_dates))
     -- 参加可能時間を聞く日へ後から移動した予定は返さない(その日に出欠の回答を加えない・共有範囲を広げない)
     and (p_share.availability_dates is null or t.game_date <> all(p_share.availability_dates));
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
      -- 047: 選んだ日付(連続しない日付を含む)と、参加可能時間を聞く日付。047 の適用前に発行したリンクは null(期間内のすべての日)
      'selected_dates', to_jsonb(s.selected_dates), 'availability_dates', to_jsonb(s.availability_dates),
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
    insert into public.player_availability (team_id, player_id, date, hour_mask)
    select s.team_id, p_player_id, x.d, x.m
      from (
        select distinct on ((c.value->>'date')::date) (c.value->>'date')::date as d,
               case when jsonb_typeof(c.value->'hour_mask') = 'number' then (c.value->>'hour_mask')::integer end as m
          from jsonb_array_elements(p_changes) with ordinality as c(value, ord)
         order by (c.value->>'date')::date, c.ord desc
      ) x
     where s.availability_dates is null or x.d = any(s.availability_dates)
    on conflict (player_id, date) do update set hour_mask = excluded.hour_mask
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
-- 3. 日付・予定を個別に選んだ共有リンクの発行
--   p_dates              : 共有する日付(1〜62日。最初の日から最後の日まで62日以内。重複は1つにまとめる)
--   p_availability_dates : 参加可能時間を聞く日付(p_dates の一部。予定のない日)。空・null = なし
--   p_event_ids          : 出欠を聞く予定(そのチームの練習・公式戦・大会で、開催日が p_dates のうち参加可能時間を聞かない日のもの)
--   p_dates のどの日も「参加可能時間を聞く日」か「出欠を聞く予定がある日」のどちらか(何も聞かない日は受け付けない)
-- ---------------------------------------------------------------------------
create or replace function public.create_schedule_share_dates(
  p_team_id uuid,
  p_dates date[],
  p_availability_dates date[] default null,
  p_event_ids uuid[] default null,
  p_title text default '',
  p_deadline date default null
) returns table (id uuid, token text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_dates date[];
  v_avail date[];
  v_event_dates date[];
  v_start date;
  v_end date;
  v_kinds text[];
  v_sessions uuid[];
  v_games uuid[];
  v_tournaments uuid[];
  v_selected uuid[];
  v_expires timestamptz;
  v_token text;
  v_id uuid;
begin
  -- 共有リンクの緊急停止中(039・043 の手順で発行の関数の実行権限を外している間)は発行しない
  if not has_function_privilege('authenticated', 'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', 'execute') then
    raise exception '現在、共有リンクを発行できません' using errcode = '42501';
  end if;
  if not app_private.team_has_feature(p_team_id, 'schedule') then
    raise exception 'このチームではスケジュールを共有できません' using errcode = '42501';
  end if;
  if p_dates is null or array_position(p_dates, null) is not null
     or (p_availability_dates is not null and array_position(p_availability_dates, null) is not null)
     or (p_event_ids is not null and array_position(p_event_ids, null) is not null) then
    raise exception '共有する日付を選んでください' using errcode = '22023';
  end if;
  select array_agg(distinct d order by d) into v_dates from unnest(p_dates) d;
  select array_agg(distinct d order by d) into v_avail from unnest(coalesce(p_availability_dates, '{}')) d;
  if v_dates is null or cardinality(v_dates) > 62 then
    raise exception '共有する日付を選んでください(62日まで)' using errcode = '22023';
  end if;
  v_start := v_dates[1];
  v_end := v_dates[cardinality(v_dates)];
  if v_end - v_start > 61 then
    raise exception '共有できる期間は62日までです' using errcode = '22023';
  end if;
  if v_end < v_today - 31 then
    raise exception '終わってから1か月以上たった期間は共有できません' using errcode = '22023';
  end if;
  if p_deadline is not null and p_deadline < v_today then
    raise exception '回答期限は今日以降にしてください' using errcode = '22023';
  end if;
  if v_avail is not null and not (v_avail <@ v_dates) then
    raise exception '参加可能時間を聞く日付が、共有する日付に含まれていません' using errcode = '22023';
  end if;
  -- 出欠を聞く予定: そのチームの予定で、開催日が共有する日付のうち参加可能時間を聞かない日のものだけ
  if p_event_ids is not null and cardinality(p_event_ids) > 0 then
    select array_agg(distinct e) into v_selected from unnest(p_event_ids) e;
    select array_agg(s.id) into v_sessions from public.practice_sessions s
     where s.id = any(v_selected) and s.team_id = p_team_id and s.session_date = any(v_dates) and not (s.session_date = any(coalesce(v_avail, '{}')));
    select array_agg(g.id) into v_games from public.games g
     where g.id = any(v_selected) and g.team_id = p_team_id and g.game_type = 'official'
       and g.game_date = any(v_dates) and not (g.game_date = any(coalesce(v_avail, '{}')));
    select array_agg(t.id) into v_tournaments from public.tournaments t
     where t.id = any(v_selected) and t.team_id = p_team_id and t.game_date = any(v_dates) and not (t.game_date = any(coalesce(v_avail, '{}')));
    if cardinality(v_selected) > 100
       or coalesce(cardinality(v_sessions), 0) + coalesce(cardinality(v_games), 0) + coalesce(cardinality(v_tournaments), 0) <> cardinality(v_selected) then
      raise exception '選んだ予定が共有する日付にありません。日付か予定を選び直してください' using errcode = '22023';
    end if;
    select array_agg(distinct d) into v_event_dates from (
      select s.session_date d from public.practice_sessions s where s.id = any(v_sessions)
      union all select g.game_date from public.games g where g.id = any(v_games)
      union all select t.game_date from public.tournaments t where t.id = any(v_tournaments)
    ) x;
  end if;
  -- どの日も、参加可能時間か出欠のどちらかを聞く
  if exists (select 1 from unnest(v_dates) d where not (d = any(coalesce(v_avail, '{}'))) and not (d = any(coalesce(v_event_dates, '{}')))) then
    raise exception '予定がある日は、共有する予定を1つ以上選んでください' using errcode = '22023';
  end if;
  v_kinds := array_remove(array[
    case when v_event_dates is not null then 'attendance' end,
    case when v_avail is not null then 'availability' end
  ], null);

  v_expires := ((greatest(v_end, coalesce(p_deadline, v_end)) + 8)::timestamp at time zone 'Asia/Tokyo');
  if v_expires <= now() then
    raise exception 'リンクの有効期限がすでに過ぎる設定のため発行できません' using errcode = '22023';
  end if;
  if v_expires > now() + interval '120 days' then
    raise exception 'リンクの有効期限が発行から120日を超えるため発行できません。日付・回答期限を近くしてください' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('schedule_shares:' || p_team_id::text, 0));
  if (select count(*) from public.schedule_shares s
       where s.team_id = p_team_id and s.revoked_at is null and s.expires_at > now()) >= 100 then
    raise exception '有効な共有リンクが多すぎます。不要なリンクを無効化してください' using errcode = '54000';
  end if;
  if (select count(*) from public.schedule_shares s where s.team_id = p_team_id) >= 300 then
    raise exception '共有リンクが多すぎます。無効化・期限切れのリンクを削除してください' using errcode = '54000';
  end if;
  if (select count(*) from public.schedule_shares s where s.team_id = p_team_id and s.created_at > now() - interval '24 hours') >= 50 then
    raise exception '短い時間に多くの共有リンクが発行されています。時間をおいてから発行してください' using errcode = '54000';
  end if;

  v_token := rtrim(replace(replace(encode(extensions.gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=');
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, tournament_ids, event_scope,
                                      title, deadline, expires_at, selected_dates, availability_dates)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, v_start, v_end,
          v_sessions, v_games, v_tournaments, 3,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires, v_dates, v_avail)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;
revoke all on function public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date) from public, anon, authenticated, service_role;
-- 共有リンクが稼働中(緊急停止中でない)ときだけ、既存の発行の関数と同じく authenticated に実行権限を付ける
do $$
begin
  if has_function_privilege('authenticated', 'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', 'execute') then
    grant execute on function public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date) to authenticated;
  end if;
end;
$$;


-- ---------------------------------------------------------------------------
-- 4. 発行済みのリンクの一覧に、選んだ日付を表示するための関数(既存の一覧の関数 list_schedule_shares は変更しない)
--    返すのは、047 で発行したリンク(selected_dates あり)の ID と選んだ日付だけ。チームのメンバーだけ(list_schedule_shares と同じ条件)。
--    トークン・回答・選手の情報は返さない。参加可能時間を聞く日付・予定は返さない(一覧の表示に使わないため)。
--    実行の可否は list_schedule_shares の実行権限に合わせる(043 の緊急停止中は何も返さない・実行権限も付けない)
-- ---------------------------------------------------------------------------
create or replace function public.list_schedule_share_dates(p_team_id uuid)
returns table (id uuid, selected_dates date[])
language sql stable security definer set search_path = '' as $$
  select s.id, s.selected_dates
    from public.schedule_shares s
   where s.team_id = p_team_id and public.is_team_member(p_team_id)
     and s.selected_dates is not null
     and has_function_privilege('authenticated', 'public.list_schedule_shares(uuid)', 'execute')
   order by s.created_at desc
   limit 300;
$$;
revoke all on function public.list_schedule_share_dates(uuid) from public, anon, authenticated, service_role;
do $$
begin
  if has_function_privilege('authenticated', 'public.list_schedule_shares(uuid)', 'execute') then
    grant execute on function public.list_schedule_share_dates(uuid) to authenticated;
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
