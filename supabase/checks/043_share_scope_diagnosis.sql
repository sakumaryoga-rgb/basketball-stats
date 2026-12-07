-- 共有リンクに大会が表示されない場合の切り分け(読み取りのみ。何も変更しない。043 の適用前・適用後のどちらでも実行できる)
-- 有効な(無効化・期限切れでない)共有リンクを、範囲(event_scope)・共有する内容(kinds)・予定の指定ごとに数える。
-- チームID・トークンは表示しない
--   event_scope = 1・2: 041 の適用前に発行したリンク。公開範囲を広げないため、大会は表示しない(仕様。新しいリンクの発行が必要)
--   event_scope = 3   : 041 の適用後に発行したリンク。出欠回答を含むリンクでは、期間内の大会(または選んだ大会)を表示する
--   kinds に attendance・events がないリンク(参加可能時間だけ): 練習・公式戦・大会のどれも表示しない(039 以来の仕様)
--   selection = 'selected-without-tournament': 予定を選んで発行し、大会を選んでいないリンク(大会は表示しない)
select event_scope,
       array_to_string(kinds, ',') as kinds,
       case when event_ids is null and official_game_ids is null and (event_scope < 3 or tournament_ids is null) then 'all-in-period'
            when event_scope = 3 and tournament_ids is not null then 'selected-with-tournament'
            else 'selected-without-tournament' end as selection,
       count(*) as active_links,
       min(created_at)::date as first_created,
       max(created_at)::date as last_created
  from public.schedule_shares
 where revoked_at is null and expires_at > now()
 group by 1, 2, 3
 order by 1, 2, 3;
