-- [R01] Migration 036〜045 の適用状態の最終確認(読み取りのみ。何も変更しない)。自動削除の作業の最初に実行する
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値: 10個の applied_0xx がすべて true、applied_046 = false(いいねは後続リリース。正式リリースでは適用しない)
-- 1つでも期待値と異なる場合は、以降の手順に進まない
select
  to_regclass('public.practice_attendance') is not null and to_regclass('public.player_availability') is not null as applied_036,
  to_regclass('public.paid_features') is not null and to_regprocedure('public.is_team_member(uuid)') is not null   as applied_037,
  to_regclass('public.schedule_retention_runs') is not null
    and to_regprocedure('app_private.purge_expired_schedule_data(date, text)') is not null                         as applied_038,
  to_regclass('public.schedule_shares') is not null                                                               as applied_039,
  to_regclass('public.practice_sessions') is not null and to_regclass('public.event_attendance') is not null       as applied_040,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name = 'start_time') as applied_041,
  to_regclass('public.pro_unlock_requests') is not null                                                          as applied_042,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note') as applied_043,
  not has_table_privilege('authenticated', 'public.page_views', 'select')                                        as applied_044,
  to_regprocedure('app_private.log_mask_on_insert()') is not null                                                as applied_045,
  to_regclass('public.announcement_likes') is not null                                                           as applied_046;
