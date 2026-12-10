-- 緊急対応: 日付を個別に選んだ共有リンク(047)の新規発行だけを止める(発行済みのリンクの閲覧・回答・データはそのまま)。
-- 再開は 047_enable_share_dates.sql。共有リンク全体(閲覧・回答・発行)を止める場合は、従来どおり 043_disable_share_links.sql
-- (047 の発行の関数は、既存の発行の関数の実行権限がない間は発行しないため、043 の手順でも止まる)。
-- 発行済みの 047 のリンクを個別に止める場合は、アプリの「発行済みのリンク」から無効化する。
begin;
revoke execute on function public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date) from authenticated;
commit;

-- 期待値: create_dates = false(停止中)
select has_function_privilege('authenticated', 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', 'execute') as create_dates;
