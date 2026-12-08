-- 040で追加したテーブル・列・関数を完全に取り除く(元に戻せない。SQL Editorで手動実行する)
--
-- ※ 通常の緊急ロールバックには使わない。緊急時は 040_practice_sessions_rollback.sql(データを残す)を使う。
--   これは、040を今後使わないと決めた後に、バックアップを取ってから実行する。
--
-- 先に 040_practice_sessions_rollback.sql を実行し、次のバックアップを取ってから実行すること:
--   pg_dump "$URL" --format=custom --data-only --no-owner \
--     --table=public.practice_sessions --table=public.event_attendance -f practice-sessions-$(date +%Y%m%d).dump
--   (games.practice_session_id と schedule_shares の event_scope・official_game_ids も失われる。必要なら別途保存する)
--
-- 削除されるもの: 練習(親)の日付・場所・時刻、スクリメージ・シューティングと練習の対応、練習・公式戦の出欠、040以降のリンクの予定の指定。
-- 削除されないもの: games(スクリメージ・シューティング・公式戦)とその記録、これまでの出欠(practice_attendance)、参加可能時間、共有リンクの行。
-- 040以降に発行した共有リンクは、列を削除する前に無効化する(以後は使えない)。

begin;

set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'trg_games_practice_session') then
    raise exception '先に 040_practice_sessions_rollback.sql を実行してください';
  end if;
end;
$$;

-- 040以降に発行した共有リンク(event_scope = 2)を無効化する(予定の指定が練習・公式戦のIDのため、列を削除すると039の関数で範囲が変わる)。
-- 無効化したリンクは、039の保存期間の処理で30日後に削除される
update schedule_shares set revoked_at = now() where event_scope = 2 and revoked_at is null;

-- 共有リンクの関数を039の定義に戻す(event_scope の列を参照しない定義。同じシグネチャのため実行権限・緊急停止の状態は変わらない)
create or replace function app_private.schedule_share_games(p_share public.schedule_shares)
returns setof public.games
language sql stable security definer set search_path = '' as $$
  select g.* from public.games g
   where g.team_id = p_share.team_id
     and g.game_type in ('practice', 'shooting')
     and g.game_date between p_share.start_date and p_share.end_date
     and (p_share.event_ids is null or g.id = any(p_share.event_ids));
$$;

create or replace function public.save_shared_attendance(p_token text, p_game_id uuid, p_player_id uuid, p_response text, p_schedule_key text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  g public.games;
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
  -- 対象の予定(共有期間内・選んだ予定)を、更新されないようロックして読む(予定の変更が先に確定していれば、変更後の行を読む)
  select g2.* into g from public.games g2
   where g2.id = p_game_id and g2.team_id = s.team_id and g2.game_type in ('practice', 'shooting')
     and g2.game_date between s.start_date and s.end_date
     and (s.event_ids is null or g2.id = any(s.event_ids))
     for share;
  if g.id is null or g.game_date < v_cutoff then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  if p_schedule_key is distinct from app_private.schedule_key_of(g) then
    return jsonb_build_object('status', 'stale');
  end if;

  insert into public.practice_attendance (team_id, game_id, player_id, response, schedule_key)
  values (s.team_id, g.id, p_player_id, p_response, case when p_response is null then null else app_private.schedule_key_of(g) end)
  on conflict (game_id, player_id) do update set response = excluded.response, schedule_key = excluded.schedule_key
   where public.practice_attendance.team_id = excluded.team_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

-- 保存期間の関数を、新しい出欠のテーブルを参照しない定義(削除処理は039、件数確認は038)に戻す
create or replace function app_private.purge_expired_schedule_data(
  p_today date default (now() at time zone 'Asia/Tokyo')::date,
  p_triggered_by text default 'cron'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cutoff date := app_private.schedule_retention_cutoff(p_today);
  -- 共有: 実行日(日本時間)の30日前の0時より前に期限切れ・無効化になったもの
  v_share_before timestamptz := ((p_today - 30)::timestamp at time zone 'Asia/Tokyo');
  v_availability integer := 0;
  v_attendance integer := 0;
  v_shares integer := 0;
  v_state text;
  v_message text;
begin
  begin
    delete from public.practice_attendance pa
     using public.games g
     where g.id = pa.game_id and g.game_date < v_cutoff;
    get diagnostics v_attendance = row_count;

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
  values (p_today, v_cutoff, v_availability, v_attendance, v_shares, 'ok', left(p_triggered_by, 40));
  return jsonb_build_object('status', 'ok', 'cutoff_date', v_cutoff, 'availability_deleted', v_availability,
                            'attendance_deleted', v_attendance, 'shares_deleted', v_shares);
end;
$$;

revoke all on function app_private.purge_expired_schedule_data(date, text) from public, anon, authenticated, service_role;

create or replace function app_private.count_expired_schedule_data(p_today date default (now() at time zone 'Asia/Tokyo')::date)
returns table (cutoff_date date, availability_rows bigint, attendance_rows bigint)
language sql stable security definer set search_path = '' as $$
  select app_private.schedule_retention_cutoff(p_today),
         (select count(*) from public.player_availability a where a.date < app_private.schedule_retention_cutoff(p_today)),
         (select count(*) from public.practice_attendance pa join public.games g on g.id = pa.game_id
           where g.game_date < app_private.schedule_retention_cutoff(p_today));
$$;

revoke all on function app_private.count_expired_schedule_data(date) from public, anon, authenticated;

drop function if exists app_private.schedule_share_events(public.schedule_shares);
drop table if exists event_attendance;
drop function if exists app_private.event_attendance_validate();
drop function if exists app_private.is_team_event(uuid, text, uuid);
drop function if exists app_private.event_belongs_to_team(uuid, text, uuid);
drop function if exists app_private.backfill_practice_sessions();
drop function if exists app_private.games_practice_session();
drop function if exists app_private.practice_session_date_sync();
drop function if exists app_private.practice_session_for(uuid, date, text, time, time);
drop function if exists app_private.practice_session_key(public.practice_sessions);
alter table schedule_shares drop column if exists official_game_ids;
alter table schedule_shares drop column if exists event_scope;
alter table games drop constraint if exists games_practice_session_type;
drop index if exists idx_games_practice_session;
drop index if exists idx_games_team_type_date;
alter table games drop column if exists practice_session_id;
drop table if exists practice_sessions;

commit;
