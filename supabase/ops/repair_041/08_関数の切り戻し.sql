-- 生成: tests/db/repair_041/gen_repair_041.py(手で編集しない。Migration 036〜046 の原本は変更しない)
-- 本番DBへの接続・実行は、ChatGPT のレビューと運営者の承認の後に、運営者が Supabase の SQL Editor で行う(Claude Code は実行しない)。
-- 08 修復の切り戻し(関数の切り戻し。データは変更しない)。07_緊急停止と切り戻し手順.txt の「② 関数の切り戻し」で使う
--
-- 方針: 公開範囲を広げない・データを変更しないことを最優先にする
--   ・schedule_share_events・create_schedule_share・save_shared_attendance を修復前(040)の定義に戻し、event_scope の既定値を 2 に戻す
--     → 修復後に発行したリンク(event_scope = 3)は、040 の定義では対象の予定がなくなる(公開範囲が狭まるだけで、広がらない)。
--       大会だけを選んだリンクも「期間内のすべて」にはならない(040 の定義は event_scope = 2 のリンクだけを対象にする)
--     → 修復前からあるリンク(event_scope 1・2)の対象は、修復の前・後・切り戻しの後で同じ
--     → 切り戻しの後に発行するリンクは event_scope = 2(040 の定義。大会を含めない)
--   ・tournament_ids の列・CHECK (1, 2, 3) は残す(列を消すと、大会だけを選んだリンクが「期間内のすべて」として扱われる危険があるため。
--     event_scope = 3 のリンクが残るため、CHECK も (1, 2) には戻さない)
--   ・tournament_key・event_attendance_validate は修復後の定義のまま(文字の欠落を戻さない。正規表現の意味は修復の前後で同じ)
--   ・GRANT・REVOKE はしない(実行権限・緊急停止の状態はそのまま)
-- 切り戻しの後に再び修復する場合は、状態が修復SQLの前提(tournament_ids がない)と違うため、修復SQLは中断する。別途レビューする。
-- 前提: 04 の state が 'C: 修復済み'。全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

lock table public.tournaments, public.event_attendance, public.schedule_shares in access exclusive mode;

do $$
begin
  if (case
    when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '2' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '040' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '040' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '040' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = 'unicode_stripped' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = 'unicode_stripped' and (select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')) in ('040', 'unicode_stripped') then 'A: 修復の対象(報告された本番の不整合と一致)'
    when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '3' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '041' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '041' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '041' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = 'repaired' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = 'repaired' then 'C: 修復済み(修復SQLは適用しない)'
    when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '3' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '041' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '041' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '041' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = '041' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = '043' then 'B: 正常(041 が正しく適用済み。修復SQLは適用しない)'
    else 'X: 想定外(修復SQLを実行せず、結果をレビューに回す)' end) not like 'C:%' then
    raise exception '修復済みの状態ではないため中断します(何も変更していません): %', 'tk=' || coalesce((select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')), 'missing') || ' ' || 'val=' || coalesce((select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')), 'missing') || ' ' || 'sse=' || coalesce((select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')), 'missing') || ' ' || 'css=' || coalesce((select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')), 'missing') || ' ' || 'ssa=' || coalesce((select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')), 'missing') || ' ' || 'gss=' || coalesce((select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')), 'missing') || ' ' || 'ssan=' || coalesce((select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')), 'missing') || ' ' || 'cnt=' || coalesce((select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')), 'missing') || ' ' || 'purge=' || coalesce((select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')), 'missing') || ' ' || 'ebt=' || coalesce((select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')), 'missing') || ' ' || 'psk=' || coalesce((select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')), 'missing');
  end if;
end;
$$;

create temp table repair041_rb_before on commit drop as
  select (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s|%s', p.oid::regprocedure, pg_get_userbyid(p.proowner),
            coalesce(p.proacl::text, '(default)'), p.prosecdef, coalesce(p.proconfig::text, ''), p.provolatile, p.prorettype::regtype, p.prokind),
            E'\n' order by p.oid::regprocedure::text), ''))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private')) as fn_props,
         (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s', c.oid::regclass, c.relkind, pg_get_userbyid(c.relowner),
            coalesce(c.relacl::text, '(default)'), c.relrowsecurity, c.relforcerowsecurity), E'\n' order by c.oid::regclass::text), ''))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'v', 'm', 'p', 'S')) as rel,
         (select md5(coalesce(string_agg(format('%s|%s|%s', a.attrelid::regclass, a.attname, a.attacl::text), E'\n'
            order by a.attrelid::regclass::text, a.attname), ''))
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and a.attnum > 0 and not a.attisdropped and a.attacl is not null
      and not (a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids')) as col_acl,
         (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s', schemaname, tablename, policyname, permissive, roles::text, cmd,
            coalesce(qual, '') || '|' || coalesce(with_check, '')), E'\n' order by schemaname, tablename, policyname), ''))
     from pg_policies where schemaname in ('public', 'app_private')) as policies,
         (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', t.tgrelid::regclass, t.tgname, t.tgfoid::regprocedure, t.tgenabled, t.tgtype),
            E'\n' order by t.tgrelid::regclass::text, t.tgname), ''))
     from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and not t.tgisinternal) as triggers,
         (select count(*) || ':' || md5(coalesce(string_agg((to_jsonb(s) - 'tournament_ids')::text, E'\n' order by s.id), ''))
     from public.schedule_shares s) as shares,
         (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(a)::text, E'\n' order by a.event_kind, a.event_id, a.player_id), ''))
     from public.event_attendance a) as attendance,
         (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(t)::text, E'\n' order by t.id), '')) from public.tournaments t) as tournaments;
do $$
begin
  execute format('create function pg_temp.repair041_events_repaired(p_share public.schedule_shares) '
    || 'returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text) '
    || 'language sql stable set search_path = '''' as %L',
    (select p.prosrc from pg_proc p where p.oid = 'app_private.schedule_share_events(public.schedule_shares)'::regprocedure));
end;
$$;

alter table public.schedule_shares alter column event_scope set default 2;

create or replace function app_private.schedule_share_events(p_share public.schedule_shares)
returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text)
language sql stable security definer set search_path = '' as $$
  select 'practice', s.id, s.session_date, s.start_time, s.end_time, s.location, null::text, app_private.practice_session_key(s)
    from public.practice_sessions s
   where p_share.event_scope = 2
     and s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null) or s.id = any(coalesce(p_share.event_ids, '{}')))
  union all
  select 'official', g.id, g.game_date, g.start_time, g.end_time, g.location, g.opponent_name, app_private.schedule_key_of(g)
    from public.games g
   where p_share.event_scope = 2
     and g.team_id = p_share.team_id
     and g.game_type = 'official'
     and g.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null) or g.id = any(coalesce(p_share.official_game_ids, '{}')));
$$;

create or replace function public.create_schedule_share(
  p_team_id uuid,
  p_kinds text[],
  p_start date,
  p_end date,
  p_event_ids uuid[] default null,
  p_title text default '',
  p_deadline date default null
) returns table (id uuid, token text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_kinds text[];
  v_sessions uuid[];
  v_games uuid[];
  v_selected uuid[];
  v_expires timestamptz;
  v_token text;
  v_id uuid;
begin
  if not app_private.team_has_feature(p_team_id, 'schedule') then
    raise exception 'このチームではスケジュールを共有できません' using errcode = '42501';
  end if;
  select array_agg(distinct k order by k) into v_kinds from unnest(p_kinds) k;
  if v_kinds is null or not (v_kinds <@ array['events', 'availability', 'attendance']::text[]) then
    raise exception '共有する内容を選んでください' using errcode = '22023';
  end if;
  if p_start is null or p_end is null or p_end < p_start then
    raise exception '期間の開始日と終了日を確認してください' using errcode = '22023';
  end if;
  if p_end - p_start > 61 then
    raise exception '共有できる期間は62日までです' using errcode = '22023';
  end if;
  if p_end < v_today - 31 then
    raise exception '終わってから1か月以上たった期間は共有できません' using errcode = '22023';
  end if;
  if p_deadline is not null and p_deadline < v_today then
    raise exception '回答期限は今日以降にしてください' using errcode = '22023';
  end if;
  -- 予定を選んだ場合: そのチームの練習・公式戦で、開催日が共有期間内のものだけ
  if p_event_ids is not null and cardinality(p_event_ids) > 0 and v_kinds && array['events', 'attendance']::text[] then
    select array_agg(distinct e) into v_selected from unnest(p_event_ids) e;
    select array_agg(s.id) into v_sessions from public.practice_sessions s
     where s.id = any(v_selected) and s.team_id = p_team_id and s.session_date between p_start and p_end;
    select array_agg(g.id) into v_games from public.games g
     where g.id = any(v_selected) and g.team_id = p_team_id and g.game_type = 'official' and g.game_date between p_start and p_end;
    if cardinality(v_selected) > 100 or coalesce(cardinality(v_sessions), 0) + coalesce(cardinality(v_games), 0) <> cardinality(v_selected) then
      raise exception '選んだ予定が共有する期間内にありません。期間か予定を選び直してください' using errcode = '22023';
    end if;
    -- 選んだ予定がある場合、選ばなかった種類(列が null)は「なし」として扱う(期間内のすべてにはしない。schedule_share_events を参照)
  end if;
  v_expires := ((greatest(p_end, coalesce(p_deadline, p_end)) + 8)::timestamp at time zone 'Asia/Tokyo');
  if v_expires <= now() then
    raise exception 'リンクの有効期限がすでに過ぎる設定のため発行できません' using errcode = '22023';
  end if;
  if v_expires > now() + interval '120 days' then
    raise exception 'リンクの有効期限が発行から120日を超えるため発行できません。期間の終了日・回答期限を近くしてください' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('schedule_shares:' || p_team_id::text, 0));
  if (select count(*) from public.schedule_shares s
       where s.team_id = p_team_id and s.revoked_at is null and s.expires_at > now()) >= 100 then
    raise exception '有効な共有リンクが多すぎます。不要なリンクを無効化してください' using errcode = '54000';
  end if;
  if (select count(*) from public.schedule_shares s where s.team_id = p_team_id) >= 300 then
    raise exception '共有リンクが多すぎます。無効化・期限切れのリンクを削除してください' using errcode = '54000';
  end if;
  if (select count(*) from public.schedule_shares s where s.team_id = p_team_id and s.created_at > now() - interval '24 hours') >= 50 then
    raise exception '短い時間に多くの共有リンクが発行されています。時間をおいてから発行してください' using errcode = '54000';
  end if;

  v_token := rtrim(replace(replace(encode(extensions.gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=');
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, p_start, p_end,
          v_sessions, v_games, 2,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

create or replace function public.save_shared_attendance(p_token text, p_game_id uuid, p_player_id uuid, p_response text, p_schedule_key text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  x record;
  v_key text;
  v_cutoff date := app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date);
begin
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  if not ('attendance' = any(s.kinds))
     or not exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null) then
    return jsonb_build_object('status', 'forbidden');
  end if;
  if (p_response is not null and p_response not in ('yes', 'maybe', 'no')) or p_schedule_key is null or char_length(p_schedule_key) > 300 then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  select * into x from app_private.schedule_share_events(s) e where e.id = p_game_id;
  if x.id is null or x.event_date < v_cutoff then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  -- 予定の行をロックし(同時に予定が変更されても、どちらか一方の後に処理される)、ロック後の最新の内容で照合する
  if x.kind = 'practice' then
    select app_private.practice_session_key(ps) into v_key from public.practice_sessions ps
     where ps.id = x.id and ps.team_id = s.team_id and ps.session_date between s.start_date and s.end_date for share;
  else
    select app_private.schedule_key_of(g) into v_key from public.games g
     where g.id = x.id and g.team_id = s.team_id and g.game_type = 'official' and g.game_date between s.start_date and s.end_date for share;
  end if;
  if v_key is null then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  if p_schedule_key is distinct from v_key then
    return jsonb_build_object('status', 'stale');
  end if;

  insert into public.event_attendance (team_id, event_kind, event_id, player_id, response, schedule_key)
  values (s.team_id, x.kind, x.id, p_player_id, p_response, case when p_response is null then null else v_key end)
  on conflict (event_kind, event_id, player_id) do update set response = excluded.response, schedule_key = excluded.schedule_key
   where public.event_attendance.team_id = excluded.team_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

do $$
declare
  b repair041_rb_before;
  v_diff bigint;
begin
  select * into b from repair041_rb_before;
  if (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) <> '040' or (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) <> '040' or (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) <> '040'
     or (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) <> 'repaired' or (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) <> 'repaired' or (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') is distinct from '2' then
    raise exception '切り戻し後の関数・既定値が想定と違うため中断します: %', 'tk=' || coalesce((select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')), 'missing') || ' ' || 'val=' || coalesce((select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')), 'missing') || ' ' || 'sse=' || coalesce((select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')), 'missing') || ' ' || 'css=' || coalesce((select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')), 'missing') || ' ' || 'ssa=' || coalesce((select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')), 'missing') || ' ' || 'gss=' || coalesce((select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')), 'missing') || ' ' || 'ssan=' || coalesce((select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')), 'missing') || ' ' || 'cnt=' || coalesce((select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')), 'missing') || ' ' || 'purge=' || coalesce((select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')), 'missing') || ' ' || 'ebt=' || coalesce((select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')), 'missing') || ' ' || 'psk=' || coalesce((select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')), 'missing');
  end if;
  if (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s|%s', p.oid::regprocedure, pg_get_userbyid(p.proowner),
            coalesce(p.proacl::text, '(default)'), p.prosecdef, coalesce(p.proconfig::text, ''), p.provolatile, p.prorettype::regtype, p.prokind),
            E'\n' order by p.oid::regprocedure::text), ''))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private')) is distinct from b.fn_props or (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s', c.oid::regclass, c.relkind, pg_get_userbyid(c.relowner),
            coalesce(c.relacl::text, '(default)'), c.relrowsecurity, c.relforcerowsecurity), E'\n' order by c.oid::regclass::text), ''))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'v', 'm', 'p', 'S')) is distinct from b.rel or (select md5(coalesce(string_agg(format('%s|%s|%s', a.attrelid::regclass, a.attname, a.attacl::text), E'\n'
            order by a.attrelid::regclass::text, a.attname), ''))
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and a.attnum > 0 and not a.attisdropped and a.attacl is not null
      and not (a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids')) is distinct from b.col_acl
     or (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s', schemaname, tablename, policyname, permissive, roles::text, cmd,
            coalesce(qual, '') || '|' || coalesce(with_check, '')), E'\n' order by schemaname, tablename, policyname), ''))
     from pg_policies where schemaname in ('public', 'app_private')) is distinct from b.policies or (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', t.tgrelid::regclass, t.tgname, t.tgfoid::regprocedure, t.tgenabled, t.tgtype),
            E'\n' order by t.tgrelid::regclass::text, t.tgname), ''))
     from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and not t.tgisinternal) is distinct from b.triggers then
    raise exception '権限・RLS・トリガーが変わったため中断します';
  end if;
  if (select count(*) || ':' || md5(coalesce(string_agg((to_jsonb(s) - 'tournament_ids')::text, E'\n' order by s.id), ''))
     from public.schedule_shares s) is distinct from b.shares or (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(a)::text, E'\n' order by a.event_kind, a.event_id, a.player_id), ''))
     from public.event_attendance a) is distinct from b.attendance or (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(t)::text, E'\n' order by t.id), '')) from public.tournaments t) is distinct from b.tournaments then
    raise exception 'データが変わったため中断します';
  end if;
  -- 切り戻しの後の対象の予定は、切り戻しの前の対象に含まれる(公開範囲が広がらない)
  select count(*) into v_diff from (
    select s.id, e.* from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e
    except all
    select s.id, e.* from public.schedule_shares s cross join lateral pg_temp.repair041_events_repaired(s) e) d;
  if v_diff <> 0 then raise exception '切り戻しで共有リンクの対象の予定が広がるため中断します(% 件)', v_diff; end if;
end;
$$;

drop function pg_temp.repair041_events_repaired(public.schedule_shares);

notify pgrst, 'reload schema';

commit;

select 'tk=' || coalesce((select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')), 'missing') || ' ' || 'val=' || coalesce((select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')), 'missing') || ' ' || 'sse=' || coalesce((select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')), 'missing') || ' ' || 'css=' || coalesce((select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')), 'missing') || ' ' || 'ssa=' || coalesce((select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')), 'missing') || ' ' || 'gss=' || coalesce((select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')), 'missing') || ' ' || 'ssan=' || coalesce((select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')), 'missing') || ' ' || 'cnt=' || coalesce((select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')), 'missing') || ' ' || 'purge=' || coalesce((select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')), 'missing') || ' ' || 'ebt=' || coalesce((select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')), 'missing') || ' ' || 'psk=' || coalesce((select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')), 'missing') as function_labels, (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') as event_scope_default,
       (select count(*) from public.schedule_shares where event_scope = 3) as scope3_links_now_without_events;
