-- Migration 046(お知らせのいいね)の適用後確認(読み取りのみ。何も変更しない。個別のいいね・user_id は表示しない)
-- 期待値:
--   targets_table = true、likes_table = true、rls_targets = true、rls_likes = true
--   table_privs_anon_auth = 0(anon・authenticated はテーブルを直接読み書きできない)
--   get_anon = true、get_auth = true、get_public = false、get_service = false
--   set_auth = true、set_anon = false、set_public = false、set_service = false
--   functions_definer_empty_path = 2(get_announcement_like・set_announcement_like の2つとも SECURITY DEFINER・search_path = '')
--   registered_targets = 1(2026-12-08-update)、like_rows = 0(適用直後)、in_realtime_publication = false
--   一覧用の関数 get_announcement_likes: list_anon = true、list_auth = true、list_public = false、list_service = false、list_definer_empty_path = true
--   追加の確認(046 の最終レビューで追加): settings_rls_no_grants = true(設定・回数の表は RLS 有効・anon/authenticated の権限なし)、
--   writes_enabled = false(適用直後は受付を停止。プライバシーポリシーの新版の施行・要求する版の設定・運営者の承認の後に 046_resume_like_writes.sql で有効にする)、
--   required_versions = '2026-12-07/2026-12-07-3'、max_calls = 30、call_rows = 0、set_definer_volatile = true、
--   set_returns_status = true(set_announcement_like の戻り値が like_count・liked・status。拒否の理由を戻り値で返し、回数の記録を取り消さない)
-- 期待値(1行): t|t|t|t|0|t|t|f|f|t|f|f|f|2|1|0|f|t|t|f|f|t|t|f|2026-12-07/2026-12-07-3|30|0|t|t
select
  to_regclass('public.announcement_like_targets') is not null                                as targets_table,
  to_regclass('public.announcement_likes') is not null                                       as likes_table,
  (select relrowsecurity from pg_class where oid = 'public.announcement_like_targets'::regclass) as rls_targets,
  (select relrowsecurity from pg_class where oid = 'public.announcement_likes'::regclass)     as rls_likes,
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and table_name in ('announcement_like_targets', 'announcement_likes')
      and grantee in ('anon', 'authenticated', 'PUBLIC'))                                     as table_privs_anon_auth,
  has_function_privilege('anon', 'public.get_announcement_like(text)', 'execute')            as get_anon,
  has_function_privilege('authenticated', 'public.get_announcement_like(text)', 'execute')   as get_auth,
  exists (select 1 from aclexplode((select proacl from pg_proc where oid = 'public.get_announcement_like(text)'::regprocedure)) a
           where a.grantee = 0)                                                               as get_public,
  has_function_privilege('service_role', 'public.get_announcement_like(text)', 'execute')    as get_service,
  has_function_privilege('authenticated', 'public.set_announcement_like(text, boolean)', 'execute') as set_auth,
  has_function_privilege('anon', 'public.set_announcement_like(text, boolean)', 'execute')   as set_anon,
  exists (select 1 from aclexplode((select proacl from pg_proc where oid = 'public.set_announcement_like(text, boolean)'::regprocedure)) a
           where a.grantee = 0)                                                               as set_public,
  has_function_privilege('service_role', 'public.set_announcement_like(text, boolean)', 'execute') as set_service,
  (select count(*) from pg_proc
    where oid in ('public.get_announcement_like(text)'::regprocedure, 'public.set_announcement_like(text, boolean)'::regprocedure)
      and prosecdef and proconfig @> array['search_path=""'])                                as functions_definer_empty_path,
  (select count(*) from public.announcement_like_targets)                                   as registered_targets,
  (select count(*) from public.announcement_likes)                                          as like_rows,
  exists (select 1 from pg_publication_tables where tablename in ('announcement_like_targets', 'announcement_likes')) as in_realtime_publication,
  has_function_privilege('anon', 'public.get_announcement_likes(text[])', 'execute')          as list_anon,
  has_function_privilege('authenticated', 'public.get_announcement_likes(text[])', 'execute') as list_auth,
  exists (select 1 from aclexplode((select proacl from pg_proc where oid = 'public.get_announcement_likes(text[])'::regprocedure)) a
           where a.grantee = 0)                                                               as list_public,
  has_function_privilege('service_role', 'public.get_announcement_likes(text[])', 'execute')  as list_service,
  (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.get_announcement_likes(text[])'::regprocedure) as list_definer_empty_path,
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.announcement_like_settings'::regclass, 'public.announcement_like_calls'::regclass))
    and not exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
                     and table_name in ('announcement_like_settings', 'announcement_like_calls') and grantee in ('anon', 'authenticated', 'PUBLIC')) as settings_rls_no_grants,
  (select writes_enabled from public.announcement_like_settings)                          as writes_enabled,
  (select required_terms_version || '/' || required_privacy_version from public.announcement_like_settings) as required_versions,
  (select max_calls_per_window from public.announcement_like_settings)                    as max_calls,
  (select count(*) from public.announcement_like_calls)                                   as call_rows,
  (select prosecdef and proconfig @> array['search_path=""'] and provolatile = 'v' from pg_proc where oid = 'public.set_announcement_like(text, boolean)'::regprocedure) as set_definer_volatile,
  pg_get_function_result('public.set_announcement_like(text, boolean)'::regprocedure) = 'TABLE(like_count bigint, liked boolean, status text)' as set_returns_status;
