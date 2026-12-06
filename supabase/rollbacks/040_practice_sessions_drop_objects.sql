-- 040で追加したテーブル・列・関数を完全に取り除く(元に戻せない。SQL Editorで手動実行する)
--
-- 先に 040_practice_sessions_rollback.sql を実行し、次のバックアップを取ってから実行すること:
--   pg_dump "$URL" --format=custom --data-only --no-owner \
--     --table=public.practice_sessions --table=public.practice_session_attendance -f practice-sessions-$(date +%Y%m%d).dump
--   (games.practice_session_id も失われる。必要なら select id, practice_session_id from games where practice_session_id is not null の結果も保存する)
--
-- 削除されるもの: 練習(親)の日付・場所・時刻、スクリメージ・シューティングと練習の対応、練習単位の出欠。
-- 削除されないもの: games(スクリメージ・シューティング・公式戦)とその記録、元の出欠(practice_attendance)、参加可能時間、共有リンク。

begin;

set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'trg_games_practice_session') then
    raise exception '先に 040_practice_sessions_rollback.sql を実行してください';
  end if;
end;
$$;

drop function if exists app_private.backfill_practice_session_attendance();
drop function if exists app_private.backfill_practice_sessions();
drop function if exists app_private.schedule_share_sessions(public.practice_sessions);
drop function if exists app_private.schedule_share_sessions(public.schedule_shares);
drop function if exists app_private.games_practice_session();
drop function if exists app_private.practice_session_date_sync();
drop function if exists app_private.practice_session_for(uuid, date, text, time, time);
drop table if exists practice_session_attendance;
drop function if exists app_private.practice_session_key(public.practice_sessions);
drop function if exists app_private.is_team_practice_session(uuid, uuid);
alter table games drop constraint if exists games_practice_session_type;
drop index if exists idx_games_practice_session;
alter table games drop column if exists practice_session_id;
drop table if exists practice_sessions;

commit;
