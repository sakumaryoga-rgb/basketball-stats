-- 038: スケジュール関連データの保存期間(対象日から1年)と、期限切れデータの削除処理
--
-- 前提: 036・037を適用済みであること。
--
-- 削除するもの(この2つだけ)
--   ・player_availability(参加できる日時): その行の日付(date)から1年を経過したもの
--   ・practice_attendance(練習予定への出欠): 紐づく練習予定(games)の開催日(game_date)から1年を経過したもの
-- 削除しないもの
--   ・games(練習・試合の記録と、開催日・時刻・場所)、stat_events、shooting_entries、players、teams など、その他すべて
--
-- 「1年を経過」の判定(日本時間の日付で判定する。作成日時・更新日時は使わない)
--   基準日 = 実行時の日本時間の日付 − 1年(PostgreSQLの日付計算。2/29の1年前は2/28)
--   対象日 < 基準日 のものだけを削除する。
--   例: 2027-03-01の実行では 2026-03-01 より前(〜2026-02-28)を削除し、2026-03-01以降は残す。
--       2025-03-01の実行では 2024-03-01 より前(2024-02-29を含む)を削除する。
--   未来の予定・1年以内のデータは削除しない。何度実行しても、削除済みのものは再び対象にならない(冪等)。
--
-- このmigrationは関数と実行記録のテーブルを作るだけで、自動削除は開始しない。
-- 毎日の自動実行は、運営者が対象件数を確認して承認した後に supabase/ops/038_enable_retention_job.sql で開始する(pg_cron)。

begin;

set local lock_timeout = '5s';

-- 実行記録(削除件数・失敗時のエラー)。サーバー(service_role)と運営者だけが読める
create table if not exists schedule_retention_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  run_date date not null,                  -- 実行時の日本時間の日付
  cutoff_date date not null,               -- これより前の対象日を削除した
  availability_deleted integer not null default 0,
  attendance_deleted integer not null default 0,
  status text not null check (status in ('ok', 'error')),
  error_code text,                         -- 失敗時のSQLSTATE
  error_message text,                      -- 失敗時のメッセージ(先頭500文字)
  triggered_by text not null default 'cron'
);
create index if not exists idx_schedule_retention_runs_ran_at on schedule_retention_runs(ran_at desc);
alter table schedule_retention_runs enable row level security;
revoke all on table schedule_retention_runs from public, anon, authenticated, service_role;
grant select on table schedule_retention_runs to service_role;

-- 基準日(これより前の対象日が削除対象)
create or replace function app_private.schedule_retention_cutoff(p_today date)
returns date
language sql immutable set search_path = '' as $$
  select (p_today - interval '1 year')::date;
$$;

-- 削除対象の件数(読み取りのみ。自動削除を始める前の確認用)
create or replace function app_private.count_expired_schedule_data(p_today date default (now() at time zone 'Asia/Tokyo')::date)
returns table (cutoff_date date, availability_rows bigint, attendance_rows bigint)
language sql stable security definer set search_path = '' as $$
  select app_private.schedule_retention_cutoff(p_today),
         (select count(*) from public.player_availability a where a.date < app_private.schedule_retention_cutoff(p_today)),
         (select count(*) from public.practice_attendance pa join public.games g on g.id = pa.game_id
           where g.game_date < app_private.schedule_retention_cutoff(p_today));
$$;

-- 期限切れデータの削除。結果を schedule_retention_runs に記録して返す。
-- 失敗した場合は削除を取り消し(サブトランザクション)、失敗の記録だけを残す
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

-- 一般ユーザー(anon・authenticated)からは実行できない。app_privateはAPIに公開していないスキーマ
revoke all on function app_private.schedule_retention_cutoff(date) from public, anon, authenticated;
revoke all on function app_private.count_expired_schedule_data(date) from public, anon, authenticated;
revoke all on function app_private.purge_expired_schedule_data(date, text) from public, anon, authenticated;

commit;
