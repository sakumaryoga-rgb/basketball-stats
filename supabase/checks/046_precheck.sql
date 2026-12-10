-- Migration 046(お知らせのいいね)の適用前確認(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値: applied_045 = true、targets_table = false、likes_table = false、get_fn = false、set_fn = false、auth_users_present = true、get_list_fn = false、consents_table = true、settings_tables = false
select
  to_regprocedure('app_private.log_mask_on_insert()') is not null                          as applied_045,
  to_regclass('public.announcement_like_targets') is not null                                as targets_table,
  to_regclass('public.announcement_likes') is not null                                       as likes_table,
  to_regprocedure('public.get_announcement_like(text)') is not null                          as get_fn,
  to_regprocedure('public.set_announcement_like(text, boolean)') is not null                 as set_fn,
  to_regclass('auth.users') is not null                                                      as auth_users_present,
  to_regprocedure('public.get_announcement_likes(text[])') is not null                       as get_list_fn,
  to_regclass('public.user_consents') is not null                                            as consents_table,
  to_regclass('public.announcement_like_settings') is not null or to_regclass('public.announcement_like_calls') is not null as settings_tables;
