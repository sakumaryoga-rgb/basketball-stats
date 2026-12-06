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
-- 削除されないもの: games(スクリメージ・シューティング・公式戦)とその記録、これまでの出欠(practice_attendance)、参加可能時間、共有リンク。

begin;

set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'trg_games_practice_session') then
    raise exception '先に 040_practice_sessions_rollback.sql を実行してください';
  end if;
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
