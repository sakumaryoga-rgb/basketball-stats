-- [R08a] 自動削除ジョブの登録(R08 = 038_enable_retention_job.sql)の直前の確認(読み取りのみ。何も変更しない)
-- 目的: 初回の自動削除が、改定後のプライバシーポリシー(保存期間・自動削除を定めた版)の施行前に実行されないことを確かめる。
--       ジョブは登録した時点では実行されず、登録後の最初の 03:30(日本時間)に初めて実行される(cron の式 '30 18 * * *' は UTC)。
-- 期待値:
--   after_effective = true(施行日時 2026-12-09 00:00 JST を過ぎている)
--   cron_timezone = 'GMT' または null(pg_cron の既定。'30 18 * * *' が日本時間の 03:30 になる。'Asia/Tokyo' などの場合は
--     日本時間の 18:30 に実行されるため、登録しない)
--   job_already_registered = false
--   first_run_jst = 登録した場合の初回の実行日時(日本時間)。施行日時より後であること(first_run_after_effective = true)
-- 停止条件: いずれかが期待値と異なる / 正式リリース(v24.0.0)の本番反映と本番での確認が終わっていない
--   ※ 施行日時は、正式リリースの実施が遅れた場合は実際の実施日時に読み替える(下の effective_at を実際の日時に変えて実行する)
with p as (
  select timestamptz '2026-12-09 00:00:00+09' as effective_at, now() as now_at
), nxt as (
  -- 次の 03:30 JST(= 18:30 UTC)
  select case when (p.now_at at time zone 'UTC')::time < time '18:30'
              then ((p.now_at at time zone 'UTC')::date + time '18:30') at time zone 'UTC'
              else ((p.now_at at time zone 'UTC')::date + 1 + time '18:30') at time zone 'UTC' end as first_run
    from p
)
select to_char(p.now_at at time zone 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI') as now_jst,
       to_char(p.effective_at at time zone 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI') as effective_jst,
       p.now_at >= p.effective_at as after_effective,
       current_setting('cron.timezone', true) as cron_timezone,
       coalesce(current_setting('cron.timezone', true), 'GMT') in ('GMT', 'UTC', 'Etc/UTC', 'Etc/GMT') as cron_timezone_ok,
       case when to_regclass('cron.job') is null then false
            else (xpath('/row/c/text()', nullif(query_to_xml('select count(*) > 0 as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')::text, '')::xml))[1]::text::boolean end
         as job_already_registered,
       to_char(nxt.first_run at time zone 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI') as first_run_jst,
       nxt.first_run > p.effective_at as first_run_after_effective
  from p, nxt;
