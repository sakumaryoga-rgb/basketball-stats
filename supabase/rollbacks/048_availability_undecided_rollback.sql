-- 048 の切り戻し(048_availability_undecided.sql の変更を取り消し、047 の状態に戻す)
--
-- 戻す内容
--   ・get_shared_schedule・save_shared_availability を 047 の定義に戻す(同じシグネチャ。実行権限・緊急停止の状態はそのまま)
--   ・create_schedule_share_typed を削除する(048 の適用後のアプリは、関数がない場合 047 の発行の関数で発行する)
--   ・未定のトリガー・関数・CHECK・列(player_availability.undecided)を削除する
--       未定の行は hour_mask = null のまま残り、047 以前と同じく「未回答」になる(参加不可(0)・参加可能として扱われることはない。
--       値を 0 などに書き換えない。行も削除しない = 件数は変わらない)
--   ・schedule_shares.display_type を削除する(048 で発行したリンクも、従来どおりカレンダーで表示される。共有範囲は変わらない)
--
-- 失われるもの: 未定の回答(未回答に戻る)と、リンクごとの表示形式。切り戻しの前に 048_integrity_snapshot.sql の undecided_rows・
--   display_types で件数を記録しておく。
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'player_availability' and column_name = 'undecided') then
    raise exception '048 が適用されていません(player_availability.undecided がありません)。何も変更していません';
  end if;
end;
$$;

-- 047 の定義(supabase/migrations/047_schedule_share_dates.sql と同じ本文)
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

drop function if exists public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text);

drop trigger if exists trg_player_availability_clear_undecided on public.player_availability;
drop function if exists app_private.player_availability_clear_undecided();
alter table public.player_availability drop constraint if exists player_availability_undecided_check;
alter table public.player_availability drop column if exists undecided;

alter table public.schedule_shares drop column if exists display_type;

notify pgrst, 'reload schema';

commit;

-- 期待値: 047 の状態(f|f|f|f|t|t)
--   undecided_col・display_type_col・typed・trigger がない / get_shared_schedule・save_shared_availability の本体の MD5 が 047 と同じ
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'player_availability' and column_name = 'undecided') as undecided_col,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'display_type') as display_type_col,
  to_regprocedure('public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text)') is not null as typed,
  exists (select 1 from pg_trigger where tgname = 'trg_player_availability_clear_undecided') as trigger,
  (select md5(prosrc) from pg_proc where oid = 'public.get_shared_schedule(text, uuid)'::regprocedure) = '2e5a7508b0d4affe5836ce37764720f7' as get_047,
  (select md5(prosrc) from pg_proc where oid = 'public.save_shared_availability(text, uuid, jsonb)'::regprocedure) = 'e460af0a6ae57c03476c3e0515029362' as save_047;
