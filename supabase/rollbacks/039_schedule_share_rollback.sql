-- 039_schedule_share.sql のロールバック(SQL Editorで手動実行する)
--
-- 共有リンク(schedule_shares)と関数を削除し、日次の削除処理(purge_expired_schedule_data)を038の定義に戻す。
-- 共有リンクから保存された参加可能時間・出欠は既存のテーブル(player_availability・practice_attendance)にあるので、削除されない。
-- 発行済みの共有リンクはすべて使えなくなる(戻す方法はない。必要なら039を再適用して発行し直す)。
-- 038をロールバックする場合は、先にこのSQLを実行する。

begin;

set local lock_timeout = '5s';

drop function if exists public.get_shared_schedule(text, uuid);
drop function if exists public.save_shared_availability(text, uuid, jsonb);
drop function if exists public.save_shared_attendance(text, uuid, uuid, text, text);
drop function if exists public.create_schedule_share(uuid, text[], date, date, uuid[], text, date);
drop function if exists public.list_schedule_shares(uuid);
drop function if exists public.manage_schedule_share(uuid, text);
drop function if exists app_private.schedule_share_open(text);
drop function if exists app_private.schedule_share_games(public.schedule_shares);
drop function if exists app_private.schedule_key_of(public.games);
drop table if exists schedule_shares;

-- 削除処理を038の定義に戻す
create or replace function app_private.purge_expired_schedule_data(
  p_today date default (now() at time zone 'Asia/Tokyo')::date,
  p_triggered_by text default 'cron'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cutoff date := app_private.schedule_retention_cutoff(p_today);
  v_availability integer := 0;
  v_attendance integer := 0;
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
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    insert into public.schedule_retention_runs(run_date, cutoff_date, status, error_code, error_message, triggered_by)
    values (p_today, v_cutoff, 'error', v_state, left(v_message, 500), left(p_triggered_by, 40));
    return jsonb_build_object('status', 'error', 'cutoff_date', v_cutoff, 'error_code', v_state);
  end;

  insert into public.schedule_retention_runs(run_date, cutoff_date, availability_deleted, attendance_deleted, status, triggered_by)
  values (p_today, v_cutoff, v_availability, v_attendance, 'ok', left(p_triggered_by, 40));
  return jsonb_build_object('status', 'ok', 'cutoff_date', v_cutoff, 'availability_deleted', v_availability, 'attendance_deleted', v_attendance);
end;
$$;
revoke all on function app_private.purge_expired_schedule_data(date, text) from public, anon, authenticated;
-- (039で外した service_role の実行権限は、外したままにする。038の定義でも service_role には実行させない)

alter table schedule_retention_runs drop column if exists shares_deleted;

commit;
