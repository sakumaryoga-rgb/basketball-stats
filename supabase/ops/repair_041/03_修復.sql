-- 生成: tests/db/repair_041/gen_repair_041.py(手で編集しない。Migration 036〜046 の原本は変更しない)
-- 本番DBへの接続・実行は、ChatGPT のレビューと運営者の承認の後に、運営者が Supabase の SQL Editor で行う(Claude Code は実行しない)。
-- 03 Migration 041 の構成不整合の修復(本番DB用の独立した運用SQL。Migration 041 の再実行ではない)
--
-- 対象(2026-12-08 の本番の診断結果。診断の値はすべて Migration 040・041・043 の原本から再計算して一致を確認済み)
--   1. schedule_shares.tournament_ids がない → 041 と同じ定義で追加(null 可・既定値なし。既存の行は null のまま)
--   2. schedule_shares_event_scope_check が (1, 2) → 041 と同じ (1, 2, 3)。3. event_scope の既定値 2 → 3
--   4〜6. schedule_share_events・create_schedule_share・save_shared_attendance が 040 の定義 → 041 の定義(原本と1文字も違わない)
--   7. tournament_key・8. event_attendance_validate: 正規表現の U+2028・U+2029 が欠落 → 041 / 043 の定義に戻す
--      (event_attendance_validate は 043 の最新版。041 の定義には戻さない)
--
-- Unicode の文字の欠落の再発防止
--   ・正規表現のブラケットの中の Unicode の空白文字(U+00A0・U+1680・U+2000〜U+200A・U+2028・U+2029・U+202F・U+205F・U+3000・U+FEFF)を、
--     PostgreSQL の正規表現のエスケープ \uXXXX で書く。このファイルには ASCII 以外の空白文字・制御文字がない(貼り付けで欠落しない)。
--   ・正規表現の意味は変わらない(すべての Unicode の文字 1,112,063 字で、原本の正規表現と結果が同じことをローカルで確認)。
--     関数本体の文字列が変わるため、修復後の MD5 は原本と異なる(期待値: tournament_key 96af4d42e78f9d8e1cbcfd2c02547ce4、event_attendance_validate 1eff237071576e0f757d5ceeae8d01a6)。
--   ・作成した関数の MD5 をこのトランザクションの中で期待値と照合する。貼り付けなどで1文字でも変わっていれば中断する(何も変更されない)。
--
-- 安全のための確認(どれかが想定と違えば、何も変更せずに中断する)
--   ・041 の列・制約・関数のうち、診断で正常だったもの(大会の時刻・大会の出欠・メモ・notes_allowed・event_kind の制約・retention・
--     get_shared_schedule・save_shared_attendance_note・event_belongs_to_team)が最新の定義のまま
--   ・修復の対象が診断どおり(tournament_ids がない・CHECK が (1, 2)・既定値 2・関数の MD5 が 040 の定義 / 文字の欠落)。
--     041 が正しく適用済みの環境・修復済みの環境では中断する(二重適用の防止)
--   ・既存の共有リンクの event_scope が 1・2 だけ。場所の前後に U+2028・U+2029 がある大会がない(修復で既存の回答の照合結果が変わらない)
-- 変更しないもの(トランザクションの中で修復の前後を比べ、違えば中断する)
--   ・既存の共有リンクの全列(event_scope・notes_allowed・トークンのハッシュ・有効期限・無効化・期間・対象の予定・閲覧の回数)、出欠・メモ、大会
--   ・既存の共有リンクの公開範囲(各リンクの対象の予定が修復の前後で同じ。event_scope 1・2 のリンクに大会を加えない)
--   ・関数の所有者・実行権限(緊急停止中かどうかを含む)・SECURITY DEFINER・search_path、テーブル・列の権限、RLS のポリシー、トリガー
--   ・自動削除の関数(count_expired_schedule_data・purge_expired_schedule_data)、043 のメモ機能・緊急停止、044・045 の権限・マスキング
--   ・データの UPDATE・DELETE・TRUNCATE はしない(列の追加は既存の行を書き換えない)
-- ロック: 041 と同じく、最初に 大会 → 出欠 → 共有リンク の順で ACCESS EXCLUSIVE を取得する(5秒以内に取れなければ中断。何も変更されない)。
--   ロックしている間(通常は1秒未満)、大会・出欠・共有リンクの読み書きは待たされる。利用の少ない時間帯に実行する。
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regclass('public.tournaments') is null or to_regclass('public.event_attendance') is null or to_regclass('public.schedule_shares') is null then
    raise exception '前提のテーブルがないため中断します(040・041 の適用状況を確かめてください)';
  end if;
end;
$$;

lock table public.tournaments, public.event_attendance, public.schedule_shares in access exclusive mode;

-- ---------------------------------------------------------------------------
-- 1. 修復前の確認(診断どおりの状態でなければ中断する)
-- ---------------------------------------------------------------------------
do $$
declare
  v_state text := case
    when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '2' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '040' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '040' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '040' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = 'unicode_stripped' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = 'unicode_stripped' and (select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')) in ('040', 'unicode_stripped') then 'A: 修復の対象(報告された本番の不整合と一致)'
    when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '3' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '041' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '041' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '041' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = 'repaired' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = 'repaired' then 'C: 修復済み(修復SQLは適用しない)'
    when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '3' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '041' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '041' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '041' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = '041' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = '043' then 'B: 正常(041 が正しく適用済み。修復SQLは適用しない)'
    else 'X: 想定外(修復SQLを実行せず、結果をレビューに回す)' end;
  v_bad text[] := '{}';
begin
  if v_state like 'B:%' then
    raise exception '041 は正しく適用されています。修復は不要のため中断します(何も変更していません)';
  elsif v_state like 'C:%' then
    raise exception 'すでに修復済みです。二重に適用しないため中断します(何も変更していません)';
  elsif v_state not like 'A:%' then
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') then v_bad := v_bad || 'schedule_shares.tournament_ids が存在する'::text; end if;
    if (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') is distinct from '2' then v_bad := v_bad || ('event_scope の既定値: ' || coalesce((select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope'), 'なし')); end if;
    if (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') is distinct from 'CHECK ((event_scope = ANY (ARRAY[1, 2])))' then v_bad := v_bad || 'event_scope の CHECK 制約が (1, 2) ではない'::text; end if;
    v_bad := v_bad || ('関数: ' || 'tk=' || coalesce((select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')), 'missing') || ' ' || 'val=' || coalesce((select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')), 'missing') || ' ' || 'sse=' || coalesce((select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')), 'missing') || ' ' || 'css=' || coalesce((select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')), 'missing') || ' ' || 'ssa=' || coalesce((select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')), 'missing') || ' ' || 'gss=' || coalesce((select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')), 'missing') || ' ' || 'ssan=' || coalesce((select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')), 'missing') || ' ' || 'cnt=' || coalesce((select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')), 'missing') || ' ' || 'purge=' || coalesce((select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')), 'missing') || ' ' || 'ebt=' || coalesce((select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')), 'missing') || ' ' || 'psk=' || coalesce((select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')), 'missing'));
    raise exception '想定外の状態のため中断します(何も変更していません): %', array_to_string(v_bad, ' / ');
  end if;
  -- 診断で正常だった 041・043 の部分
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name in ('start_time', 'end_time')) <> 2
     or (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.tournaments'::regclass and c.conname = 'tournaments_time_order') is distinct from 'CHECK (((start_time IS NULL) OR (end_time IS NULL) OR (end_time > start_time)))'
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'tournament_id')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'notes_allowed')
     or (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.event_attendance'::regclass and c.conname = 'event_attendance_event_kind_check') is distinct from 'CHECK ((event_kind = ANY (ARRAY[''practice''::text, ''official''::text, ''tournament''::text])))'
     or to_regclass('app_private.attendance_note_switch') is null then
    raise exception '041・043 の列・制約が診断の結果と違うため中断します(何も変更していません)';
  end if;
  if (select count(*) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) ilike '%event_scope%') <> 1
     or exists (select 1 from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_tournament_ids_check') then
    raise exception 'schedule_shares の制約が想定と違うため中断します(何も変更していません)';
  end if;
  if exists (select 1 from (select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where (n.nspname, p.proname) in (('app_private', 'tournament_key'), ('app_private', 'event_attendance_validate'), ('app_private', 'schedule_share_events'), ('public', 'create_schedule_share'), ('public', 'save_shared_attendance'), ('public', 'get_shared_schedule'), ('public', 'save_shared_attendance_note'), ('app_private', 'count_expired_schedule_data'), ('app_private', 'purge_expired_schedule_data'), ('app_private', 'event_belongs_to_team'), ('app_private', 'practice_session_key')) group by n.nspname, p.proname having count(*) > 1) d) then
    raise exception '同名の関数が重複して定義されているため中断します(何も変更していません)';
  end if;
  if exists (select 1 from public.schedule_shares where event_scope not in (1, 2)) then
    raise exception 'event_scope が 1・2 以外の共有リンクがあるため中断します(何も変更していません)';
  end if;
  if (select count(*) from public.tournaments t where t.location is not null and regexp_replace(t.location, '^[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g') is distinct from regexp_replace(t.location, '^[[:space:]\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+|[[:space:]\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+$', '', 'g')) > 0 then
    raise exception '場所の前後に U+2028・U+2029 がある大会が % 件あります。修復で既存の回答の照合結果が変わるため中断します(何も変更していません)', (select count(*) from public.tournaments t where t.location is not null and regexp_replace(t.location, '^[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g') is distinct from regexp_replace(t.location, '^[[:space:]\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+|[[:space:]\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+$', '', 'g'));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. 修復前の記録(このトランザクションの中だけの一時テーブル・一時関数。コミット時に消える)
-- ---------------------------------------------------------------------------
create temp table repair041_before on commit drop as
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
create temp table repair041_tkey_before on commit drop as
  select t.id, app_private.tournament_key(t) as k from public.tournaments t;
-- 修復前の共有の対象の判定(現在の関数の本体をそのまま写した一時関数。修復後の関数と同じ時点のデータで比べるため)
do $$
begin
  execute format('create function pg_temp.repair041_events_before(p_share public.schedule_shares) '
    || 'returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text) '
    || 'language sql stable set search_path = '''' as %L',
    (select p.prosrc from pg_proc p where p.oid = 'app_private.schedule_share_events(public.schedule_shares)'::regprocedure));
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. 列・制約・既定値(041 と同じ定義)
-- ---------------------------------------------------------------------------
alter table public.schedule_shares add column tournament_ids uuid[]
  check (tournament_ids is null or cardinality(tournament_ids) between 1 and 100);
alter table public.schedule_shares drop constraint schedule_shares_event_scope_check;
alter table public.schedule_shares add constraint schedule_shares_event_scope_check check (event_scope in (1, 2, 3));
alter table public.schedule_shares alter column event_scope set default 3;

-- ---------------------------------------------------------------------------
-- 4. 大会の識別子(041 の定義。正規表現の Unicode の空白文字だけを \uXXXX で表記)
-- ---------------------------------------------------------------------------
create or replace function app_private.tournament_key(p_tournament public.tournaments)
returns text
language sql immutable set search_path = '' as $$
  select p_tournament.game_date::text || '|' || coalesce(left(p_tournament.start_time::text, 5), '') || '|'
      || coalesce(left(p_tournament.end_time::text, 5), '') || '|'
      || regexp_replace(coalesce(p_tournament.location, ''),
           '^[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
           '', 'g');
$$;

-- ---------------------------------------------------------------------------
-- 5. 出欠の行の整合性(043 の最新版。正規表現の Unicode の空白文字だけを \uXXXX で表記。041 の定義には戻さない)
-- ---------------------------------------------------------------------------
create or replace function app_private.event_attendance_validate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_date date;
  v_note_only boolean;
  v_same_ident boolean := false;
  v_note_changed boolean;
begin
  -- メモ: 前後の空白(Unicodeの空白を含む)を除き、空なら未設定(null)
  if new.note is not null then
    new.note := regexp_replace(new.note, '^[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g');
    if new.note = '' then
      new.note := null;
    end if;
  end if;

  if new.event_kind = 'practice' then
    select app_private.practice_session_key(ps), ps.session_date into v_key, v_date
      from public.practice_sessions ps where ps.id = new.event_id and ps.team_id = new.team_id for share;
  elsif new.event_kind = 'official' then
    select app_private.schedule_key_of(g), g.game_date into v_key, v_date
      from public.games g where g.id = new.event_id and g.team_id = new.team_id and g.game_type = 'official' for share;
  elsif new.event_kind = 'tournament' then
    select app_private.tournament_key(t), t.game_date into v_key, v_date
      from public.tournaments t where t.id = new.event_id and t.team_id = new.team_id for share;
  end if;
  if v_date is null then
    raise exception 'この予定には回答できません' using errcode = '42501';
  end if;
  if not exists (select 1 from public.players p where p.id = new.player_id and p.team_id = new.team_id and p.guest_game_id is null) then
    raise exception 'この選手は回答できません' using errcode = '42501';
  end if;

  -- 識別情報(チーム・予定の種類・予定・選手)が変わらない更新か
  v_same_ident := tg_op = 'UPDATE'
    and new.team_id = old.team_id and new.event_kind = old.event_kind
    and new.event_id = old.event_id and new.player_id = old.player_id;
  -- メモの変更(識別情報が変わる更新は、メモを別の行へ移す操作としてメモの変更に含める)
  v_note_changed := (tg_op = 'INSERT' and new.note is not null)
    or (tg_op = 'UPDATE' and (new.note is distinct from old.note or (not v_same_ident and new.note is not null)));

  -- メモの保存の停止中(043_disable_notes.sql)は、メモの登録・変更・削除を拒否する(note を送らない出欠の保存はそのまま)
  if v_note_changed then
    if not app_private.attendance_note_saving_enabled() then
      raise exception 'attendance_note_disabled' using errcode = '42501', hint = 'メモの保存を停止しています';
    end if;
  end if;

  -- 回答を変えない更新(識別情報・回答・schedule_key がすべて同じ。メモだけの変更・同じメモの再送を含む)は回答の照合をしない。
  -- 回答・schedule_key は書き換わらないため、再確認待ちの回答は再確認待ちのまま残り、確定済みにはならない。
  -- 識別情報が変わる更新は、回答の照合・保存期間・チーム・選手・予定の確認をすべて行う(メモだけの変更として扱わない)。
  -- (PostgREST の upsert・共有リンクの関数は、INSERT の段階でもこのトリガーを通る。回答を送る保存は INSERT の段階で照合される)
  v_note_only := v_same_ident
    and new.response is not distinct from old.response
    and new.schedule_key is not distinct from old.schedule_key;

  if new.response is null then
    new.schedule_key := null;
  elsif not v_note_only then
    if v_date < app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date) then
      raise exception 'schedule_expired' using errcode = '22023', hint = '保存期間を過ぎた予定には回答できません';
    end if;
    if new.schedule_key is distinct from v_key then
      raise exception 'schedule_stale' using errcode = '40001', hint = '予定の日時・場所が変更されています';
    end if;
  end if;

  -- 保存期間を過ぎた予定には、新しいメモを付けない(メモの削除 = null はできる)
  if new.note is not null and v_note_changed
     and v_date < app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date) then
    raise exception 'schedule_expired' using errcode = '22023', hint = '保存期間を過ぎた予定にはメモを登録できません';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. 共有の対象の予定(041 の定義)
-- ---------------------------------------------------------------------------
create or replace function app_private.schedule_share_events(p_share public.schedule_shares)
returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text)
language sql stable security definer set search_path = '' as $$
  select 'practice', s.id, s.session_date, s.start_time, s.end_time, s.location, null::text, app_private.practice_session_key(s)
    from public.practice_sessions s
   where p_share.event_scope in (2, 3)
     and s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or s.id = any(coalesce(p_share.event_ids, '{}')))
  union all
  select 'official', g.id, g.game_date, g.start_time, g.end_time, g.location, g.opponent_name, app_private.schedule_key_of(g)
    from public.games g
   where p_share.event_scope in (2, 3)
     and g.team_id = p_share.team_id
     and g.game_type = 'official'
     and g.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or g.id = any(coalesce(p_share.official_game_ids, '{}')))
  union all
  -- 大会(041。event_scope = 3 のリンクだけ。opponent_name の列には大会名を入れて返す)
  select 'tournament', t.id, t.game_date, t.start_time, t.end_time, t.location, t.name, app_private.tournament_key(t)
    from public.tournaments t
   where p_share.event_scope = 3
     and t.team_id = p_share.team_id
     and t.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or t.id = any(coalesce(p_share.tournament_ids, '{}')));
$$;

-- ---------------------------------------------------------------------------
-- 7. 共有リンクの発行(041 の定義)
-- ---------------------------------------------------------------------------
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
  v_tournaments uuid[];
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
  -- 予定を選んだ場合: そのチームの練習・公式戦・大会で、開催日が共有期間内のものだけ
  if p_event_ids is not null and cardinality(p_event_ids) > 0 and v_kinds && array['events', 'attendance']::text[] then
    select array_agg(distinct e) into v_selected from unnest(p_event_ids) e;
    select array_agg(s.id) into v_sessions from public.practice_sessions s
     where s.id = any(v_selected) and s.team_id = p_team_id and s.session_date between p_start and p_end;
    select array_agg(g.id) into v_games from public.games g
     where g.id = any(v_selected) and g.team_id = p_team_id and g.game_type = 'official' and g.game_date between p_start and p_end;
    select array_agg(t.id) into v_tournaments from public.tournaments t
     where t.id = any(v_selected) and t.team_id = p_team_id and t.game_date between p_start and p_end;
    if cardinality(v_selected) > 100
       or coalesce(cardinality(v_sessions), 0) + coalesce(cardinality(v_games), 0) + coalesce(cardinality(v_tournaments), 0) <> cardinality(v_selected) then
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
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, tournament_ids, event_scope, title, deadline, expires_at)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, p_start, p_end,
          v_sessions, v_games, v_tournaments, 3,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. 共有リンクからの出欠の保存(041 の定義)
-- ---------------------------------------------------------------------------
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
  elsif x.kind = 'tournament' then
    select app_private.tournament_key(t) into v_key from public.tournaments t
     where t.id = x.id and t.team_id = s.team_id and t.game_date between s.start_date and s.end_date for share;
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

-- 権限: create or replace は所有者・実行権限・SECURITY DEFINER・search_path を変えない(同じシグネチャ)。GRANT・REVOKE は実行しない
-- (緊急停止中の状態もそのまま残す)。次の確認で修復の前後が同じことを確かめる。

-- ---------------------------------------------------------------------------
-- 9. 修復後の確認(1つでも違えば中断する。何も変更されない)
-- ---------------------------------------------------------------------------
do $$
declare
  b repair041_before;
  v_diff bigint;
begin
  select * into b from repair041_before;
  -- 関数本体が期待どおり(貼り付けなどで文字が変わっていない)
  if 'tk=' || coalesce((select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')), 'missing') || ' ' || 'val=' || coalesce((select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')), 'missing') || ' ' || 'sse=' || coalesce((select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')), 'missing') || ' ' || 'css=' || coalesce((select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')), 'missing') || ' ' || 'ssa=' || coalesce((select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')), 'missing') || ' ' || 'gss=' || coalesce((select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')), 'missing') || ' ' || 'ssan=' || coalesce((select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')), 'missing') || ' ' || 'cnt=' || coalesce((select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')), 'missing') || ' ' || 'purge=' || coalesce((select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')), 'missing') || ' ' || 'ebt=' || coalesce((select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')), 'missing') || ' ' || 'psk=' || coalesce((select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')), 'missing') is distinct from 'tk=repaired val=repaired sse=041 css=041 ssa=041 gss=043 ssan=043 cnt=041 purge=041 ebt=041' || ' psk=' || (select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')) then
    raise exception '修復後の関数の MD5 が期待値と違うため中断します(貼り付けで文字が変わった可能性があります): %', 'tk=' || coalesce((select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')), 'missing') || ' ' || 'val=' || coalesce((select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')), 'missing') || ' ' || 'sse=' || coalesce((select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')), 'missing') || ' ' || 'css=' || coalesce((select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')), 'missing') || ' ' || 'ssa=' || coalesce((select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')), 'missing') || ' ' || 'gss=' || coalesce((select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')), 'missing') || ' ' || 'ssan=' || coalesce((select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')), 'missing') || ' ' || 'cnt=' || coalesce((select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')), 'missing') || ' ' || 'purge=' || coalesce((select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')), 'missing') || ' ' || 'ebt=' || coalesce((select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')), 'missing') || ' ' || 'psk=' || coalesce((select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')), 'missing');
  end if;
  -- 列・制約・既定値
  if (select format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull from pg_attribute a
       where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids' and not a.attisdropped) is distinct from 'uuid[]:false'
     or exists (select 1 from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
                 where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids')
     or (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_tournament_ids_check') is distinct from 'CHECK (((tournament_ids IS NULL) OR ((cardinality(tournament_ids) >= 1) AND (cardinality(tournament_ids) <= 100))))'
     or (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') is distinct from 'CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))'
     or (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') is distinct from '3' then
    raise exception '修復後の列・制約・既定値が 041 の定義と違うため中断します';
  end if;
  -- 権限・所有者・SECURITY DEFINER・search_path・RLS・トリガーが修復の前後で同じ
  if (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s|%s', p.oid::regprocedure, pg_get_userbyid(p.proowner),
            coalesce(p.proacl::text, '(default)'), p.prosecdef, coalesce(p.proconfig::text, ''), p.provolatile, p.prorettype::regtype, p.prokind),
            E'\n' order by p.oid::regprocedure::text), ''))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private')) is distinct from b.fn_props then raise exception '関数の所有者・権限・属性が変わったため中断します'; end if;
  if (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s', c.oid::regclass, c.relkind, pg_get_userbyid(c.relowner),
            coalesce(c.relacl::text, '(default)'), c.relrowsecurity, c.relforcerowsecurity), E'\n' order by c.oid::regclass::text), ''))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'v', 'm', 'p', 'S')) is distinct from b.rel then raise exception 'テーブルの権限・RLS の設定が変わったため中断します'; end if;
  if (select md5(coalesce(string_agg(format('%s|%s|%s', a.attrelid::regclass, a.attname, a.attacl::text), E'\n'
            order by a.attrelid::regclass::text, a.attname), ''))
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and a.attnum > 0 and not a.attisdropped and a.attacl is not null
      and not (a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids')) is distinct from b.col_acl then raise exception '列の権限が変わったため中断します'; end if;
  if (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s', schemaname, tablename, policyname, permissive, roles::text, cmd,
            coalesce(qual, '') || '|' || coalesce(with_check, '')), E'\n' order by schemaname, tablename, policyname), ''))
     from pg_policies where schemaname in ('public', 'app_private')) is distinct from b.policies then raise exception 'RLS のポリシーが変わったため中断します'; end if;
  if (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', t.tgrelid::regclass, t.tgname, t.tgfoid::regprocedure, t.tgenabled, t.tgtype),
            E'\n' order by t.tgrelid::regclass::text, t.tgname), ''))
     from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and not t.tgisinternal) is distinct from b.triggers then raise exception 'トリガーが変わったため中断します'; end if;
  -- 既存のデータが修復の前後で同じ
  if (select count(*) || ':' || md5(coalesce(string_agg((to_jsonb(s) - 'tournament_ids')::text, E'\n' order by s.id), ''))
     from public.schedule_shares s) is distinct from b.shares then raise exception '既存の共有リンクが変わったため中断します'; end if;
  if (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(a)::text, E'\n' order by a.event_kind, a.event_id, a.player_id), ''))
     from public.event_attendance a) is distinct from b.attendance then raise exception '出欠・メモが変わったため中断します'; end if;
  if (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(t)::text, E'\n' order by t.id), '')) from public.tournaments t) is distinct from b.tournaments then raise exception '大会が変わったため中断します'; end if;
  if exists (select 1 from public.schedule_shares where tournament_ids is not null) then raise exception '既存の共有リンクに大会が設定されたため中断します'; end if;
  -- 既存の共有リンクの対象の予定(公開範囲)が修復の前後で同じ(同じ時点のデータで、修復前の関数と修復後の関数の結果を比べる)
  select count(*) into v_diff from (
    (select s.id as share_id, e.* from public.schedule_shares s cross join lateral pg_temp.repair041_events_before(s) e
     except all
     select s.id, e.* from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e)
    union all
    (select s.id, e.* from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e
     except all
     select s.id as share_id, e.* from public.schedule_shares s cross join lateral pg_temp.repair041_events_before(s) e)) d;
  if v_diff <> 0 then raise exception '既存の共有リンクの対象の予定が変わるため中断します(% 件)', v_diff; end if;
  if exists (select 1 from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e where e.kind = 'tournament') then
    raise exception '既存の共有リンクの対象に大会が加わるため中断します';
  end if;
  -- 既存の大会の識別子(回答の照合に使う値)が修復の前後で同じ
  select count(*) into v_diff from repair041_tkey_before x join public.tournaments t on t.id = x.id
   where x.k is distinct from app_private.tournament_key(t);
  if v_diff <> 0 then raise exception '既存の大会の識別子が変わるため中断します(% 件)', v_diff; end if;
end;
$$;

drop function pg_temp.repair041_events_before(public.schedule_shares);

-- PostgREST のスキーマキャッシュを更新する(コミットの時点で通知される。追加した列をすぐに使えるようにする)
notify pgrst, 'reload schema';

commit;

-- 結果(コミット後。期待値: state = 'C: 修復済み(修復SQLは適用しない)'。詳しくは 04・05・06 を実行する)
select case
    when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '2' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '040' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '040' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '040' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = 'unicode_stripped' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = 'unicode_stripped' and (select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')) in ('040', 'unicode_stripped') then 'A: 修復の対象(報告された本番の不整合と一致)'
    when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '3' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '041' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '041' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '041' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = 'repaired' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = 'repaired' then 'C: 修復済み(修復SQLは適用しない)'
    when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') and (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope') = '3' and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check') = 'CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))'
         and (select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')) = '041' and (select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) = '041' and (select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')) = '041' and (select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')) = '043' and (select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')) = '043' and (select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')) = '041' and (select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')) = '041' and (select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) = '041' and (select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')) = '041' and (select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')) = '043' then 'B: 正常(041 が正しく適用済み。修復SQLは適用しない)'
    else 'X: 想定外(修復SQLを実行せず、結果をレビューに回す)' end as state,
       'tk=' || coalesce((select (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.tournament_key(public.tournaments)')), 'missing') || ' ' || 'val=' || coalesce((select (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_attendance_validate()')), 'missing') || ' ' || 'sse=' || coalesce((select (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.schedule_share_events(public.schedule_shares)')), 'missing') || ' ' || 'css=' || coalesce((select (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)')), 'missing') || ' ' || 'ssa=' || coalesce((select (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')), 'missing') || ' ' || 'gss=' || coalesce((select (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.get_shared_schedule(text, uuid)')), 'missing') || ' ' || 'ssan=' || coalesce((select (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)')), 'missing') || ' ' || 'cnt=' || coalesce((select (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.count_expired_schedule_data(date)')), 'missing') || ' ' || 'purge=' || coalesce((select (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.purge_expired_schedule_data(date, text)')), 'missing') || ' ' || 'ebt=' || coalesce((select (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.event_belongs_to_team(uuid, text, uuid)')), 'missing') || ' ' || 'psk=' || coalesce((select (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) from pg_proc p where p.oid = to_regprocedure('app_private.practice_session_key(public.practice_sessions)')), 'missing') as function_labels;
