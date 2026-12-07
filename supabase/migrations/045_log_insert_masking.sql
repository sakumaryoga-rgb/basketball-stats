-- 045: 記録(client_errors・page_views)の追加の直前に、DB 側で秘密情報を伏せる(旧版のクライアント対策。本番への適用は運営者の承認後)
--
-- 目的: 更新前の PWA・開いたままのタブ・旧 Preview など、修正前のクライアントが送る記録にも、アプリの修正版
--   (src/lib/sanitizeErrorText.js・src/lib/logPath.js)と同じ考え方の伏せ字を、クライアントの版に関係なく適用する。
-- 対象: 追加(INSERT)だけ。既存の行・更新(UPDATE)は対象外。user_consents は対象外。
-- 伏せる内容(client_errors の message・stack):
--   ・URL のクエリ文字列(?t= の共有トークンなど)を除く
--   ・URL のフラグメント(スケジュール共有リンク /s#トークン など)を #[redacted] に
--   ・パスを伴わない「#」+ base64url の20文字以上を #[redacted] に
--   ・チーム招待URLの /t/ 以降(大文字・小文字を区別しない。base64url。旧版の伏せ字 /t/[redacted] の後ろに残ったトークンの一部を含む)を /t/[redacted] に。
--     大会の画面 /games/t/… は伏せない
--   ・Bearer トークン(大文字・小文字を区別しない)、JWT 形式、access_token・refresh_token・token・apikey・api_key・password・secret の「キー=値」「"キー":"値"」
--     (引用符で囲まれた値は引用符の中を全部、閉じていない引用符はその行の終わりまで、引用符のない値は区切りの手前まで)
-- 伏せる内容(path。client_errors・page_views):
--   ・「?」以降・「#」以降を除く。招待URL(/t/…。大文字・小文字を区別しない)は /t/:token に
-- アプリの修正版との違い: アプリはさらにメールアドレス・電話番号・引用符の値を伏せ、一覧にない画面の ID を :param に置き換える。
--   DB 側は明確な秘密情報だけを対象にし、通常のエラーの調査に必要な情報を減らさない(自由記述の個人情報を完全に除くものではない)。
-- 冪等: 伏せ字済みの値(/t/[redacted]、#[redacted]、Bearer [redacted]、[redacted-jwt]、キー=[redacted]、キー="[redacted]"、キー='[redacted]'、/t/:token)はもう一度処理しても変わらない。
-- 文字数: 伏せ字で長くなる場合があるため、最後に DB の制約(message 500・stack 2000・path 200)の文字数に切り詰める(追加の失敗を防ぐ)。
-- 構成: 関数は既存の内部用スキーマ app_private に置き、SECURITY INVOKER(既定)・search_path を固定。実行権限は public・anon・authenticated・service_role から(043 の内部関数と同じ)
--   取り消す(トリガーから呼ばれる関数の実行権限は、トリガーの作成時にだけ確認される)。関数は表を読み書きしない。
--   RLS・ポリシー・テーブルの権限(044)・既存の関数は変更しない。
-- 何度実行しても同じ結果になる(冪等)。

begin;

do $$
begin
  if to_regnamespace('app_private') is null then
    raise exception '045: スキーマ app_private がありません(036〜043 の適用を確認してください)';
  end if;
  if to_regclass('public.client_errors') is null or to_regclass('public.page_views') is null then
    raise exception '045: client_errors・page_views がありません';
  end if;
end $$;

create or replace function app_private.log_mask_on_insert() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v text[];
  i int;
  p text;
begin
  -- 画面のパス(client_errors・page_views 共通)
  if new.path is not null then
    p := pg_catalog.split_part(pg_catalog.split_part(new.path, '?', 1), '#', 1);
    if p = '' and new.path <> '' then
      p := '/';
    end if;
    -- 招待URL: アプリのルーティング(react-router)は大文字・小文字を区別しないため、/T/… も招待URLとして扱う
    if p ~* '^/t/.' then
      p := '/t/:token';
    end if;
    new.path := pg_catalog.left(p, 200);
  end if;

  -- エラーの本文・スタック(client_errors だけ。トリガーの引数 'errors' で区別する)
  if tg_argv[0] = 'errors' then
    v := array[new.message, new.stack];
    for i in 1..2 loop
      if v[i] is not null and v[i] <> '' then
        v[i] := pg_catalog.regexp_replace(v[i], '\?[^\s"'')]+', '', 'g');
        v[i] := pg_catalog.regexp_replace(v[i], '(/[^\s"''()#]*)#[^\s"'')]+', '\1#[redacted]', 'g');
        v[i] := pg_catalog.regexp_replace(v[i], '#[A-Za-z0-9_-]{20,}', '#[redacted]', 'g');
        -- 招待URL(大文字・小文字を区別しない)。大会の画面 /games/t/… は招待URLではないため伏せない
        v[i] := pg_catalog.regexp_replace(v[i], '(?<!/[Gg][Aa][Mm][Ee][Ss])/[Tt]/[^\s/?#"'')]+', '/t/[redacted]', 'g');
        v[i] := pg_catalog.regexp_replace(v[i], 'Bearer\s+[A-Za-z0-9._~+/=-]+', 'Bearer [redacted]', 'gi');
        v[i] := pg_catalog.regexp_replace(v[i], 'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', '[redacted-jwt]', 'g');
        -- 認証情報のキーと値(既知のキーだけ。大文字・小文字を区別しない)。値の形で4つに分ける:
        --   (1) 二重引用符で囲まれた値(空白・カンマ・記号・単引用符・エスケープされた \" を含む)→ キー="[redacted]"
        --   (2) 単引用符で囲まれた値(同上。エスケープされた \')→ キー='[redacted]'
        --   (3) 閉じていない引用符で始まる値 → その行の終わりまでを伏せる(キー="[redacted] / キー='[redacted])
        --   (4) 引用符のない値 → 空白・& ・引用符・カンマ・) ・} の手前までを伏せる(引用符のない値は区切りが分からないため、従来どおり)
        v[i] := pg_catalog.regexp_replace(v[i],
          '\y(access_token|refresh_token|token|apikey|api_key|password|secret)(["'']?\s*[:=]\s*)"(?:[^"\\]|\\.)*"',
          '\1\2"[redacted]"', 'gi');
        v[i] := pg_catalog.regexp_replace(v[i],
          '\y(access_token|refresh_token|token|apikey|api_key|password|secret)(["'']?\s*[:=]\s*)''(?:[^''\\]|\\.)*''',
          '\1\2''[redacted]''', 'gi');
        v[i] := pg_catalog.regexp_replace(v[i],
          '\y(access_token|refresh_token|token|apikey|api_key|password|secret)(["'']?\s*[:=]\s*)"(?:[^"\\\n]|\\.)*(?=\n|$)',
          '\1\2"[redacted]', 'gi');
        v[i] := pg_catalog.regexp_replace(v[i],
          '\y(access_token|refresh_token|token|apikey|api_key|password|secret)(["'']?\s*[:=]\s*)''(?:[^''\\\n]|\\.)*(?=\n|$)',
          '\1\2''[redacted]', 'gi');
        v[i] := pg_catalog.regexp_replace(v[i],
          '\y(access_token|refresh_token|token|apikey|api_key|password|secret)(["'']?\s*[:=]\s*)(?!["''])[^\s&"'',)}]+',
          '\1\2[redacted]', 'gi');
      end if;
    end loop;
    new.message := pg_catalog.left(v[1], 500);
    new.stack := pg_catalog.left(v[2], 2000);
  end if;
  return new;
end;
$$;

comment on function app_private.log_mask_on_insert() is
  '045: client_errors・page_views への追加の直前に、招待トークン・共有リンクのフラグメント・クエリ・JWT/Bearer・認証情報のキーと値を伏せる';

revoke all on function app_private.log_mask_on_insert() from public, anon, authenticated, service_role;

drop trigger if exists log_mask_on_insert on public.client_errors;
create trigger log_mask_on_insert
  before insert on public.client_errors
  for each row execute function app_private.log_mask_on_insert('errors');

drop trigger if exists log_mask_on_insert on public.page_views;
create trigger log_mask_on_insert
  before insert on public.page_views
  for each row execute function app_private.log_mask_on_insert('views');

commit;
