-- 完全な切り戻し(データの削除を伴う)の前に、削除・変更されるデータの件数を確認する(読み取りのみ。何も変更しない)
-- 041 と 042 のどちらかだけが適用されている場合も実行できる(未適用の側は null)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 切り戻しSQLは、tournament_attendance・tournaments_with_time・shares_with_tournaments・shares_scope3・pro_requests の
-- どれかが 0 でなければ、承認の値に書き換えない限り中断する
select
  (select count(*) from public.event_attendance where event_kind = 'tournament')              as tournament_attendance,
  case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name = 'start_time')
    then (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.tournaments where start_time is not null or end_time is not null', false, true, '')))[1]::text::bigint
  end                                                                                          as tournaments_with_time,
  case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids')
    then (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.schedule_shares where tournament_ids is not null', false, true, '')))[1]::text::bigint
  end                                                                                          as shares_with_tournaments,
  (select count(*) from public.schedule_shares where event_scope = 3)                          as shares_scope3,
  case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids')
    then (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.schedule_shares where event_scope = 3 and tournament_ids is not null and event_ids is null and official_game_ids is null and revoked_at is null', false, true, '')))[1]::text::bigint
  end                                                                                          as shares_to_revoke,
  case when to_regclass('public.pro_unlock_requests') is not null
    then (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.pro_unlock_requests', false, true, '')))[1]::text::bigint
  end                                                                                          as pro_requests;
