-- 041 の完全な切り戻しで変更される共有リンクの一覧(読み取りのみ。何も変更しない)。041 の適用後に実行する
-- action:
--   revoke    … 大会だけを選んだ有効なリンク。切り戻しで無効化する(列を消すと「期間内のすべて」になり、範囲が広がるため)
--   narrow    … そのほかの 041 以降のリンク。event_scope = 2(練習・公式戦だけ)に戻す(大会が対象から外れるだけで、範囲は広がらない)
--   unchanged_revoked … すでに無効化済みの大会だけのリンク(event_scope だけ 2 に戻す)
-- 0行なら、切り戻しで変わる共有リンクはない。トークンは表示しない(DBにはハッシュしかない)
select s.id, s.team_id, t.name as team_name, s.title, s.kinds, s.start_date, s.end_date,
       coalesce(cardinality(s.event_ids), 0) as practices, coalesce(cardinality(s.official_game_ids), 0) as official_games,
       coalesce(cardinality(s.tournament_ids), 0) as tournaments,
       s.created_at, s.expires_at, s.revoked_at,
       case
         when s.tournament_ids is not null and s.event_ids is null and s.official_game_ids is null and s.revoked_at is null then 'revoke'
         when s.tournament_ids is not null and s.event_ids is null and s.official_game_ids is null then 'unchanged_revoked'
         else 'narrow'
       end as action
  from public.schedule_shares s
  left join public.teams t on t.id = s.team_id
 where s.event_scope = 3
 order by action, s.created_at;
