-- 036_practice_schedule.sql のロールバック(SQL Editorで手動実行する。migrationsフォルダではないので自動では実行されない)
-- 注意: 入力済みの参加可能日時・出欠、練習の開始/終了時刻は削除される(元に戻せない)。
-- アプリは036が無い状態でも「スケジュール機能は準備中」と表示して動作し、既存の試合・練習の記録には影響しない。
-- 037(課金基盤)を適用済みの場合は、先に037のロールバックを実行すること。

begin;

set local lock_timeout = '5s';

-- 037(課金基盤)が残っている場合は先に037をロールバックする(037の判定関数がこのスキーマを使うため)
do $$
begin
  if to_regclass('public.paid_features') is not null then
    raise exception '先に 037_paid_features_rollback.sql を実行してください';
  end if;
end;
$$;

-- 036の初期版ではRealtimeに登録していたため、念のため登録されていれば外す
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'player_availability') then
    alter publication supabase_realtime drop table player_availability;
  end if;
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'practice_attendance') then
    alter publication supabase_realtime drop table practice_attendance;
  end if;
end;
$$;

drop table if exists practice_attendance;
drop table if exists player_availability;

drop function if exists app_private.schedule_touch_updated_at();
drop function if exists app_private.team_has_feature(uuid, text);
drop function if exists app_private.is_team_practice_game(uuid, uuid);
drop function if exists app_private.is_team_regular_player(uuid, uuid);
-- 036で作ったスキーマ。他のオブジェクトが入っている場合は消さずに失敗する(restrict)
drop schema if exists app_private;

alter table games drop constraint if exists games_practice_time_order;
alter table games drop column if exists end_time;
alter table games drop column if exists start_time;

-- 管理ダッシュボードの集計関数を032/033の定義に戻す
create or replace function admin_daily_games_by_type(since timestamptz)
returns table(day date, game_type text, count bigint)
language sql
stable
as $$
  select date(created_at at time zone 'Asia/Tokyo') as day, game_type, count(*)
  from games
  where created_at >= since
  group by 1, 2
  order by 1;
$$;

create or replace function admin_games_series(since timestamptz, granularity text)
returns table(bucket date, game_type text, count bigint)
language sql
stable
as $$
  select date_trunc(granularity, created_at at time zone 'Asia/Tokyo')::date as bucket,
         game_type,
         count(*)
  from games
  where created_at >= since
  group by 1, 2
  order by 1;
$$;

revoke execute on function admin_daily_games_by_type(timestamptz) from public, anon, authenticated;
revoke execute on function admin_games_series(timestamptz, text) from public, anon, authenticated;
grant execute on function admin_daily_games_by_type(timestamptz) to service_role;
grant execute on function admin_games_series(timestamptz, text) to service_role;

commit;
