-- 041_tournament_schedule_attendance.sql の完全な切り戻し(データの削除を伴う。041 の適用前の状態に戻す)
--
-- ※ 通常の障害対応では、このSQLではなく「緊急対応(データを保持)」の手順を使う(041_042_緊急対応手順.txt)。
--    041 を適用したまま、アプリの切り戻し・共有リンクの緊急停止で対応でき、旧バージョンのアプリもそのまま動く。
--
-- 失われるデータ(実行前に 041_042_rollback_counts.sql・041_rollback_share_changes.sql で件数・一覧を確認する):
--   ・大会単位の出欠(event_attendance の event_kind = 'tournament' の行)… 削除する
--   ・大会の開始・終了時刻(tournaments.start_time / end_time)… 列ごと削除する
--   ・041 以降に発行した共有リンク(event_scope = 3)の大会の指定(tournament_ids)… 列ごと削除する
-- 新しいデータの削除の防止:
--   上のデータ、または 041 以降に発行した共有リンクが1件でもある場合は、既定では何も変更せずに中断する。
--   削除を承認する場合だけ、下の v_approve を 'DELETE-041-DATA' に書き換えて実行する(承認なしに新しいデータを削除しない)
-- 共有リンクの公開範囲を広げないための扱い:
--   ・大会だけを選んで発行したリンク(練習・公式戦の指定がない)は必ず無効化する(列を消すと「期間内のすべて」の扱いになるため)
--   ・そのほかの 041 以降のリンクは event_scope = 2(練習・公式戦だけ)に戻す(対象は狭くなるだけで、広がらない)
-- 同時実行への対策:
--   最初に 大会 → 出欠 → 共有リンク の順(適用SQLと同じ順序)で強いロックを取得し、切り戻しの間は共有リンクの発行・変更・
--   出欠の回答・大会の変更を待たせる。無効化の対象の確認から列の削除までを同じロックの中で行うため、途中で大会だけのリンクが
--   発行されることはない。5秒以内にロックを取れなければ中断する(何も変更されない)
-- 変わらないもの: 練習・公式戦の出欠、大会・試合・スタッツのそのほかの列、041 より前の共有リンク
-- 関数は 040 の定義に戻す(シグネチャ・実行権限は同じ。共有リンクの緊急停止中の状態も変わらない)。全体を1つのトランザクションで実行する

begin;

set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'tournament_id')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name = 'start_time') then
    raise exception '041 が適用されていない(または一部だけの)状態のため中断します。適用状況の確認SQL(041_042_applied_status.sql)で状態を確かめてください';
  end if;
end;
$$;

lock table public.tournaments, public.event_attendance, public.schedule_shares in access exclusive mode;

-- 削除・変更の対象の件数を確かめ、承認なしに新しいデータを削除しない
do $$
declare
  v_approve text := 'NO';   -- ← 削除を承認する場合だけ 'DELETE-041-DATA' に書き換える
  v_attendance bigint;
  v_times bigint;
  v_share_tournaments bigint;
  v_scope3 bigint;
  v_revoke bigint;
begin
  select count(*) into v_attendance from public.event_attendance where event_kind = 'tournament';
  select count(*) into v_times from public.tournaments where start_time is not null or end_time is not null;
  select count(*) into v_share_tournaments from public.schedule_shares where tournament_ids is not null;
  select count(*) into v_scope3 from public.schedule_shares where event_scope = 3;
  select count(*) into v_revoke from public.schedule_shares
   where event_scope = 3 and tournament_ids is not null and event_ids is null and official_game_ids is null and revoked_at is null;
  raise notice '大会単位の出欠: % 件 / 時刻のある大会: % 件 / 大会を指定した共有リンク: % 件 / 041 以降の共有リンク: % 件(うち無効化する大会だけのリンク: % 件)',
    v_attendance, v_times, v_share_tournaments, v_scope3, v_revoke;
  if (v_attendance + v_times + v_share_tournaments + v_scope3) > 0 and v_approve <> 'DELETE-041-DATA' then
    raise exception '041 の新しいデータがあるため中断しました(何も変更していません)。大会単位の出欠 % 件、時刻のある大会 % 件、大会を指定した共有リンク % 件、041 以降の共有リンク % 件。削除する場合は v_approve を承認の値に書き換えてください',
      v_attendance, v_times, v_share_tournaments, v_scope3;
  end if;
end;
$$;

delete from public.event_attendance where event_kind = 'tournament';

drop index if exists public.idx_event_attendance_tournament;
alter table public.event_attendance drop column if exists tournament_id;
alter table public.event_attendance drop constraint if exists event_attendance_event_kind_check;
alter table public.event_attendance add constraint event_attendance_event_kind_check
  check (event_kind in ('practice', 'official'));

-- 040 の定義に戻す
create or replace function app_private.event_belongs_to_team(p_team_id uuid, p_kind text, p_event_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'practice' then exists (select 1 from public.practice_sessions s where s.id = p_event_id and s.team_id = p_team_id)
    when 'official' then exists (select 1 from public.games g where g.id = p_event_id and g.team_id = p_team_id and g.game_type = 'official')
    else false end;
$$;
revoke all on function app_private.event_belongs_to_team(uuid, text, uuid) from public, anon, authenticated, service_role;

create or replace function app_private.event_attendance_validate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_date date;
begin
  if new.event_kind = 'practice' then
    select app_private.practice_session_key(ps), ps.session_date into v_key, v_date
      from public.practice_sessions ps where ps.id = new.event_id and ps.team_id = new.team_id for share;
  elsif new.event_kind = 'official' then
    select app_private.schedule_key_of(g), g.game_date into v_key, v_date
      from public.games g where g.id = new.event_id and g.team_id = new.team_id and g.game_type = 'official' for share;
  end if;
  if v_date is null then
    raise exception 'この予定には回答できません' using errcode = '42501';
  end if;
  if not exists (select 1 from public.players p where p.id = new.player_id and p.team_id = new.team_id and p.guest_game_id is null) then
    raise exception 'この選手は回答できません' using errcode = '42501';
  end if;
  if new.response is null then
    new.schedule_key := null;
  else
    if v_date < app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date) then
      raise exception 'schedule_expired' using errcode = '22023', hint = '保存期間を過ぎた予定には回答できません';
    end if;
    if new.schedule_key is distinct from v_key then
      raise exception 'schedule_stale' using errcode = '40001', hint = '予定の日時・場所が変更されています';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function app_private.event_attendance_validate() from public, anon, authenticated, service_role;

create or replace function app_private.count_expired_schedule_data(p_today date default (now() at time zone 'Asia/Tokyo')::date)
returns table (cutoff_date date, availability_rows bigint, attendance_rows bigint)
language sql stable security definer set search_path = '' as $$
  select app_private.schedule_retention_cutoff(p_today),
         (select count(*) from public.player_availability a where a.date < app_private.schedule_retention_cutoff(p_today)),
         (select count(*) from public.practice_attendance pa join public.games g on g.id = pa.game_id
           where g.game_date < app_private.schedule_retention_cutoff(p_today))
         + (select count(*) from public.event_attendance ea
              left join public.practice_sessions s on s.id = ea.session_id
              left join public.games g on g.id = ea.game_id
             where coalesce(s.session_date, g.game_date) < app_private.schedule_retention_cutoff(p_today));
$$;
revoke all on function app_private.count_expired_schedule_data(date) from public, anon, authenticated, service_role;

create or replace function app_private.purge_expired_schedule_data(
  p_today date default (now() at time zone 'Asia/Tokyo')::date,
  p_triggered_by text default 'cron'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cutoff date := app_private.schedule_retention_cutoff(p_today);
  v_share_before timestamptz := ((p_today - 30)::timestamp at time zone 'Asia/Tokyo');
  v_availability integer := 0;
  v_attendance integer := 0;
  v_event_attendance integer := 0;
  v_shares integer := 0;
  v_state text;
  v_message text;
begin
  begin
    delete from public.practice_attendance pa
     using public.games g
     where g.id = pa.game_id and g.game_date < v_cutoff;
    get diagnostics v_attendance = row_count;

    delete from public.event_attendance ea
     where (ea.session_id is not null and exists (select 1 from public.practice_sessions s where s.id = ea.session_id and s.session_date < v_cutoff))
        or (ea.game_id is not null and exists (select 1 from public.games g where g.id = ea.game_id and g.game_date < v_cutoff));
    get diagnostics v_event_attendance = row_count;

    delete from public.player_availability a where a.date < v_cutoff;
    get diagnostics v_availability = row_count;

    delete from public.schedule_shares s
     where s.expires_at < v_share_before or s.revoked_at < v_share_before;
    get diagnostics v_shares = row_count;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    insert into public.schedule_retention_runs(run_date, cutoff_date, status, error_code, error_message, triggered_by)
    values (p_today, v_cutoff, 'error', v_state, left(v_message, 500), left(p_triggered_by, 40));
    return jsonb_build_object('status', 'error', 'cutoff_date', v_cutoff, 'error_code', v_state);
  end;

  insert into public.schedule_retention_runs(run_date, cutoff_date, availability_deleted, attendance_deleted, shares_deleted, status, triggered_by)
  values (p_today, v_cutoff, v_availability, v_attendance + v_event_attendance, v_shares, 'ok', left(p_triggered_by, 40));
  return jsonb_build_object('status', 'ok', 'cutoff_date', v_cutoff, 'availability_deleted', v_availability,
                            'attendance_deleted', v_attendance + v_event_attendance, 'event_attendance_deleted', v_event_attendance,
                            'legacy_attendance_deleted', v_attendance, 'shares_deleted', v_shares);
end;
$$;
revoke all on function app_private.purge_expired_schedule_data(date, text) from public, anon, authenticated, service_role;

-- 共有リンク: 大会だけを選んだリンクを無効化し、041 以降のリンクを 040 の範囲(event_scope = 2)に戻す
do $$
declare v_count bigint;
begin
  update public.schedule_shares set revoked_at = coalesce(revoked_at, now())
   where event_scope = 3 and tournament_ids is not null and event_ids is null and official_game_ids is null;
  get diagnostics v_count = row_count;
  raise notice '無効化した共有リンク(大会だけを選んだリンク): % 件', v_count;
end;
$$;
update public.schedule_shares set event_scope = 2 where event_scope = 3;
alter table public.schedule_shares drop constraint if exists schedule_shares_event_scope_check;
alter table public.schedule_shares add constraint schedule_shares_event_scope_check check (event_scope in (1, 2));
alter table public.schedule_shares alter column event_scope set default 2;

-- 共有リンクの関数を 040 の定義に戻す(同じシグネチャのため、実行権限は変わらない)
create or replace function app_private.schedule_share_events(p_share public.schedule_shares)
returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text)
language sql stable security definer set search_path = '' as $$
  select 'practice', s.id, s.session_date, s.start_time, s.end_time, s.location, null::text, app_private.practice_session_key(s)
    from public.practice_sessions s
   where p_share.event_scope = 2
     and s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null) or s.id = any(coalesce(p_share.event_ids, '{}')))
  union all
  select 'official', g.id, g.game_date, g.start_time, g.end_time, g.location, g.opponent_name, app_private.schedule_key_of(g)
    from public.games g
   where p_share.event_scope = 2
     and g.team_id = p_share.team_id
     and g.game_type = 'official'
     and g.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null) or g.id = any(coalesce(p_share.official_game_ids, '{}')));
$$;
revoke all on function app_private.schedule_share_events(public.schedule_shares) from public, anon, authenticated, service_role;

create or replace function public.create_schedule_share(
  p_team_id uuid,
  p_kinds text[],
  p_start date,
  p_end date,
  p_event_ids uuid[] default null,
  p_title text default '',
  p_deadline date default null
) returns table (id uuid, token text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_kinds text[];
  v_sessions uuid[];
  v_games uuid[];
  v_selected uuid[];
  v_expires timestamptz;
  v_token text;
  v_id uuid;
begin
  if not app_private.team_has_feature(p_team_id, 'schedule') then
    raise exception 'このチームではスケジュールを共有できません' using errcode = '42501';
  end if;
  select array_agg(distinct k order by k) into v_kinds from unnest(p_kinds) k;
  if v_kinds is null or not (v_kinds <@ array['events', 'availability', 'attendance']::text[]) then
    raise exception '共有する内容を選んでください' using errcode = '22023';
  end if;
  if p_start is null or p_end is null or p_end < p_start then
    raise exception '期間の開始日と終了日を確認してください' using errcode = '22023';
  end if;
  if p_end - p_start > 61 then
    raise exception '共有できる期間は62日までです' using errcode = '22023';
  end if;
  if p_end < v_today - 31 then
    raise exception '終わってから1か月以上たった期間は共有できません' using errcode = '22023';
  end if;
  if p_deadline is not null and p_deadline < v_today then
    raise exception '回答期限は今日以降にしてください' using errcode = '22023';
  end if;
  -- 予定を選んだ場合: そのチームの練習・公式戦で、開催日が共有期間内のものだけ
  if p_event_ids is not null and cardinality(p_event_ids) > 0 and v_kinds && array['events', 'attendance']::text[] then
    select array_agg(distinct e) into v_selected from unnest(p_event_ids) e;
    select array_agg(s.id) into v_sessions from public.practice_sessions s
     where s.id = any(v_selected) and s.team_id = p_team_id and s.session_date between p_start and p_end;
    select array_agg(g.id) into v_games from public.games g
     where g.id = any(v_selected) and g.team_id = p_team_id and g.game_type = 'official' and g.game_date between p_start and p_end;
    if cardinality(v_selected) > 100 or coalesce(cardinality(v_sessions), 0) + coalesce(cardinality(v_games), 0) <> cardinality(v_selected) then
      raise exception '選んだ予定が共有する期間内にありません。期間か予定を選び直してください' using errcode = '22023';
    end if;
    -- 選んだ予定がある場合、選ばなかった種類(列が null)は「なし」として扱う(期間内のすべてにはしない。schedule_share_events を参照)
  end if;
  v_expires := ((greatest(p_end, coalesce(p_deadline, p_end)) + 8)::timestamp at time zone 'Asia/Tokyo');
  if v_expires <= now() then
    raise exception 'リンクの有効期限がすでに過ぎる設定のため発行できません' using errcode = '22023';
  end if;
  if v_expires > now() + interval '120 days' then
    raise exception 'リンクの有効期限が発行から120日を超えるため発行できません。期間の終了日・回答期限を近くしてください' using errcode = '22023';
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
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, p_start, p_end,
          v_sessions, v_games, 2,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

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
      'title', s.title, 'deadline', s.deadline
    ),
    'events', case when s.kinds && array['events', 'attendance']::text[] then coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'kind', x.kind, 'game_type', x.kind, 'opponent_name', x.opponent_name, 'game_date', x.event_date,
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
        select jsonb_agg(jsonb_build_object('game_id', ea.event_id, 'kind', ea.event_kind, 'response', ea.response, 'schedule_key', ea.schedule_key))
          from public.event_attendance ea
          join app_private.schedule_share_events(s) x on x.kind = ea.event_kind and x.id = ea.event_id
         where ea.player_id = p_player_id and ea.team_id = s.team_id and ea.response is not null
      ), '[]'::jsonb) else '[]'::jsonb end
    ));
  end if;
  return v_result;
end;
$$;

create or replace function public.save_shared_attendance(p_token text, p_game_id uuid, p_player_id uuid, p_response text, p_schedule_key text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  x record;
  v_key text;
  v_cutoff date := app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date);
begin
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  if not ('attendance' = any(s.kinds))
     or not exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null) then
    return jsonb_build_object('status', 'forbidden');
  end if;
  if (p_response is not null and p_response not in ('yes', 'maybe', 'no')) or p_schedule_key is null or char_length(p_schedule_key) > 300 then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  select * into x from app_private.schedule_share_events(s) e where e.id = p_game_id;
  if x.id is null or x.event_date < v_cutoff then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  -- 予定の行をロックし(同時に予定が変更されても、どちらか一方の後に処理される)、ロック後の最新の内容で照合する
  if x.kind = 'practice' then
    select app_private.practice_session_key(ps) into v_key from public.practice_sessions ps
     where ps.id = x.id and ps.team_id = s.team_id and ps.session_date between s.start_date and s.end_date for share;
  else
    select app_private.schedule_key_of(g) into v_key from public.games g
     where g.id = x.id and g.team_id = s.team_id and g.game_type = 'official' and g.game_date between s.start_date and s.end_date for share;
  end if;
  if v_key is null then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  if p_schedule_key is distinct from v_key then
    return jsonb_build_object('status', 'stale');
  end if;

  insert into public.event_attendance (team_id, event_kind, event_id, player_id, response, schedule_key)
  values (s.team_id, x.kind, x.id, p_player_id, p_response, case when p_response is null then null else v_key end)
  on conflict (event_kind, event_id, player_id) do update set response = excluded.response, schedule_key = excluded.schedule_key
   where public.event_attendance.team_id = excluded.team_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

alter table public.schedule_shares drop column if exists tournament_ids;

drop function if exists app_private.tournament_key(public.tournaments);

alter table public.tournaments drop constraint if exists tournaments_time_order;
alter table public.tournaments drop column if exists start_time;
alter table public.tournaments drop column if exists end_time;

notify pgrst, 'reload schema';

commit;
