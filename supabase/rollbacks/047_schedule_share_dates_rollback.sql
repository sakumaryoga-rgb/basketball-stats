-- 047 の切り戻し(047 の適用前の状態に戻す)
--
-- 1. 047 で発行したリンク(selected_dates あり)を無効にする。列を消すと、それらのリンクは開始日〜終了日のすべての日・
--    (予定を選ばなかったリンクでは)期間内のすべての予定が対象になり、公開範囲が広がるため、先に無効にする(行は残す。
--    30日後に既存の自動削除で消える)
-- 2. 置き換えた3つの関数を、041 の修復・043・039 の定義に戻す(同じシグネチャ。実行権限はそのまま)
-- 3. 発行の関数 create_schedule_share_dates と2つの列を削除する
-- 全体を1つのトランザクションで実行する。何度実行しても同じ結果になる(047 が適用されていない場合は何もしない)。

begin;

set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'selected_dates') then
    raise notice '047 は適用されていません(何もしません)';
  end if;
end;
$$;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'selected_dates') then
    execute 'update public.schedule_shares set revoked_at = now() where selected_dates is not null and revoked_at is null';
  end if;
end;
$$;

drop function if exists public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date);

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

alter table public.schedule_shares drop column if exists availability_dates;
alter table public.schedule_shares drop column if exists selected_dates;

notify pgrst, 'reload schema';

commit;

-- 期待値(1行): f|f|f
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name in ('selected_dates', 'availability_dates')) as columns_left,
  to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null as function_left,
  position('selected_dates' in pg_get_functiondef('app_private.schedule_share_events(public.schedule_shares)'::regprocedure)) > 0 as events_has_047;
