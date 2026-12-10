-- 047_disable_share_dates.sql で止めた、日付を個別に選んだ共有リンクの発行を再開する
begin;
grant execute on function public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date) to authenticated;
commit;

-- 期待値: create_dates = true
select has_function_privilege('authenticated', 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', 'execute') as create_dates;
