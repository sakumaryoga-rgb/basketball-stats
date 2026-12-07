-- 041_tournament_schedule_attendance.sql の切り戻し(041 の適用前の状態に戻す)
--
-- 失われるデータ(実行前に件数を確認し、必要なら控える):
--   ・大会単位の出欠(event_attendance の event_kind = 'tournament' の行)… 削除する
--   ・大会の開始・終了時刻(tournaments.start_time / end_time)… 列ごと削除する
-- 変わらないもの: 練習・公式戦の出欠、大会・試合・スタッツのそのほかの列
-- 関数は 040 の定義に戻す(シグネチャ・権限は同じ)。全体を1つのトランザクションで実行する

begin;

set local lock_timeout = '5s';

do $$
declare v_count bigint;
begin
  select count(*) into v_count from public.event_attendance where event_kind = 'tournament';
  raise notice '削除する大会単位の出欠: % 件', v_count;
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

drop function if exists app_private.tournament_key(public.tournaments);

alter table public.tournaments drop constraint if exists tournaments_time_order;
alter table public.tournaments drop column if exists start_time;
alter table public.tournaments drop column if exists end_time;

notify pgrst, 'reload schema';

commit;
