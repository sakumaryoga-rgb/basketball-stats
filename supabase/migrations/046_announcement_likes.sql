-- 046: お知らせのいいね
--
-- 前提: 045 まで適用済みであること(036〜045 は変更しない)。047(スケジュール共有)とは独立(どちらの順でも単独で適用・切り戻しできる)。お知らせの記事本文は引き続き Markdown(src/content/announcements/)で管理し、
--       データベースには「いいねを受け付ける記事の ID」と「いいね」だけを保存する。
--
-- 仕様
--   ・記事ごとに、アプリ全体で共通のいいね数を集計する(チーム単位ではない。チームへの所属は不要)
--   ・1つの匿名アカウント(Supabase Auth の user_id)につき、1記事に1件まで(主キー = (announcement_id, user_id))。
--     匿名認証のため、端末・ブラウザの変更やセッションの消失で別の匿名アカウントになると、別の利用者として数えられる
--     (厳密な個人単位の重複排除ではなく、匿名アカウント単位の制御)
--   ・いいねできるのは、announcement_like_targets に登録され、公開日時を過ぎ、受付中(accepting)かつ公開中(visible)の記事だけ。
--     記事の非公開(visible = false)ではいいね数も返さない(データは残す)。記事の削除(登録の削除)では、その記事のいいねも削除する
--     (on delete cascade。supabase/ops/046_unpublish_announcement.sql)
--     任意の文字列を記事 ID として大量に登録されることを防ぐ(記事を追加したときは supabase/ops/046_register_announcement.sql で登録する)
--   ・いいね数は保存せず、その都度 announcement_likes の行数から数える(クライアントから合計数を変更する手段はない。集計の不整合が起きない)
--   ・同時の操作・連打: 「いいねする/取り消す」は状態の指定(トグルではない)で、登録は on conflict do nothing、取り消しは delete のため、
--     何度実行しても結果は同じ(重複登録・二重の取り消しは起きない)
--   ・匿名アカウントが削除されると、そのアカウントのいいねも削除される(auth.users の on delete cascade)
--   ・Vercel の Preview から誤って登録・取り消しをしないよう、ブラウザが付ける Origin ヘッダーが Preview の URL の呼び出しを拒否する。
--     これは誤操作の防止にすぎない。Origin は呼び出し側が自由に付けられ、Preview も本番DBにつながっているため、
--     本番と Preview の環境の分離は実現できていない(分離されているとはみなさない)
--   ・登録・取り消しの条件(サーバー側で判定。アプリの表示・端末の保存内容・ビルド時の設定には依存しない):
--       - 受付の全体スイッチ(announcement_like_settings.writes_enabled)が有効であること。
--         Migration の適用直後は無効(既定値 false)。アプリのビルド時の設定(VITE_ANNOUNCEMENT_LIKES)にかかわらず、サーバーで登録・取り消しを拒否する。
--         いいねに対応したプライバシーポリシーの施行・要求する版の設定(046_set_required_consent.sql)・運営者の承認の後に、
--         supabase/ops/046_resume_like_writes.sql で有効にする(緊急停止: supabase/ops/046_stop_like_writes.sql)
--       - 本人(auth.uid())が、要求する版の利用規約・プライバシーポリシーに同意した記録(user_consents)があること
--         (要求する版は announcement_like_settings で管理し、規約の改定時に supabase/ops/046_set_required_consent.sql で更新する)
--       - 呼び出しの回数の上限: 1つの匿名アカウントにつき、10分間に announcement_like_settings.max_calls_per_window 回まで
--         数える対象: 受付中(writes_enabled = true)の、ログイン済みの呼び出しすべて(無効な記事ID・不正なパラメータ・同意なし・Preview の Origin を含む)。
--         拒否の理由は例外ではなく戻り値(status)で返すため、拒否した呼び出しの回数も取り消されない。
--         上限に達した後の呼び出しは、回数を増やさず、書き込みもせずに拒否する。同じ匿名アカウントの同時の呼び出しは行のロックで順に数える。
--         回数の記録は announcement_like_calls に匿名アカウントごとに1行だけ持ち(区切りの開始時刻と回数)、呼び出しのたびに上書きする。
--         10分を過ぎても行は消えず、次の呼び出しで区切りの開始時刻と回数を上書きする。行は匿名アカウントの削除で消える
--         匿名アカウントの大量作成への対策(Supabase Auth の匿名サインインの上限)は、この関数の制限とは別に扱う
--   ・新しい個人情報は集めない(いいねの行 = 記事ID・匿名アカウントの識別子・登録日時。回数の記録 = 匿名アカウントの識別子・区切りの開始時刻・回数)
--
-- 権限
--   ・2つのテーブルは RLS を有効にし、anon・authenticated からの直接の読み書きはできない(service_role のみ)。
--     他の利用者の user_id・個別のいいねは、どの関数からも返さない
--   ・アプリからは3つの関数だけを使う。どちらも SECURITY DEFINER・search_path = ''(空)に固定。
--       get_announcement_like(p_announcement_id)          … いいね数と、自分がいいね済みか(anon・authenticated。未ログインは liked = false)
--       get_announcement_likes(p_announcement_ids)        … 一覧用。複数の記事のいいね数と自分の状態を1回で取得(最大50件。同じ権限)
--       set_announcement_like(p_announcement_id, p_liked) … 自分のいいねを登録/取り消し(authenticated のみ。auth.uid() の行だけを変更。戻り値 like_count・liked・status)
--     PUBLIC・service_role の実行権限は外す
--   ・Realtime の publication には追加しない(画面は表示時と操作時にだけ取得する)
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.user_consents') is null then
    raise exception '046 の前提(同意の記録 user_consents)がありません';
  end if;
  if to_regclass('public.announcement_like_targets') is not null
     or to_regclass('public.announcement_likes') is not null
     or to_regprocedure('public.get_announcement_like(text)') is not null
     or to_regprocedure('public.set_announcement_like(text, boolean)') is not null
     or to_regprocedure('public.get_announcement_likes(text[])') is not null
     or to_regclass('public.announcement_like_settings') is not null
     or to_regclass('public.announcement_like_calls') is not null then
    raise exception '046 はすでに適用されているか、046 の一部が残っています。適用状況の確認SQL(supabase/checks/046_postcheck.sql)で状態を確かめてください';
  end if;
end;
$$;

-- いいねを受け付ける記事(記事の ID は src/lib/announcementSchema.js の ANNOUNCEMENT_ID_PATTERN と同じ形式)
create table public.announcement_like_targets (
  announcement_id text primary key check (announcement_id ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  published_at timestamptz not null,
  accepting boolean not null default true,
  -- 記事を非公開にしたとき false(いいね数・自分の状態を返さず、登録・取り消しも受け付けない。データは残す。再公開で true)
  visible boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.announcement_likes (
  announcement_id text not null references public.announcement_like_targets(announcement_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (announcement_id, user_id)
);
-- 匿名アカウントの削除(on delete cascade)で使う
create index idx_announcement_likes_user on public.announcement_likes(user_id);

alter table public.announcement_like_targets enable row level security;
alter table public.announcement_likes enable row level security;
revoke all on table public.announcement_like_targets from public, anon, authenticated;
revoke all on table public.announcement_likes from public, anon, authenticated;
grant all on table public.announcement_like_targets to service_role;
grant all on table public.announcement_likes to service_role;

-- いいねの受付の設定(1行だけ)。writes_enabled = false でアプリの公開状態や関数の実行権限と独立に、登録・取り消しを止める。
-- 既定値は false(適用直後は受付を停止した状態。運営者の承認後に supabase/ops/046_resume_like_writes.sql で有効にする)
create table public.announcement_like_settings (
  singleton boolean primary key default true check (singleton),
  writes_enabled boolean not null default false,
  required_terms_version text not null check (char_length(required_terms_version) between 1 and 40),
  required_privacy_version text not null check (char_length(required_privacy_version) between 1 and 40),
  max_calls_per_window integer not null default 30 check (max_calls_per_window between 1 and 1000),
  updated_at timestamptz not null default now()
);
-- 呼び出しの回数(匿名アカウントごとに1行。10分の区切りの開始時刻と回数だけ)。匿名アカウントの削除で消える
create table public.announcement_like_calls (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  calls integer not null check (calls >= 0)
);
alter table public.announcement_like_settings enable row level security;
alter table public.announcement_like_calls enable row level security;
revoke all on table public.announcement_like_settings from public, anon, authenticated;
revoke all on table public.announcement_like_calls from public, anon, authenticated;
grant all on table public.announcement_like_settings to service_role;
grant all on table public.announcement_like_calls to service_role;
-- 要求する版: 適用時点の現行版(src/lib/legal.js の TERMS_VERSION・PRIVACY_VERSION)。
-- プライバシーポリシーをいいねに対応した版へ改定した場合は、その版に更新する(046_set_required_consent.sql)
insert into public.announcement_like_settings (required_terms_version, required_privacy_version)
values ('2026-12-07', '2026-12-07-3');

-- 公開済みの記事(src/content/announcements/2026-12-08-update.md の publishedAt と同じ日時)
insert into public.announcement_like_targets (announcement_id, published_at)
values ('2026-12-08-update', '2026-12-08T17:02:00+09:00');

-- いいね数と、自分がいいね済みか。登録されていない・公開前の記事は何も返さない(アプリはいいねの欄を表示しない)
create or replace function public.get_announcement_like(p_announcement_id text)
returns table (like_count bigint, liked boolean)
language sql stable security definer set search_path = '' as $$
  select
    (select count(*) from public.announcement_likes l where l.announcement_id = t.announcement_id),
    coalesce(auth.uid() is not null and exists (
      select 1 from public.announcement_likes l where l.announcement_id = t.announcement_id and l.user_id = auth.uid()
    ), false)
  from public.announcement_like_targets t
  where t.announcement_id = p_announcement_id and t.published_at <= now() and t.visible;
$$;
revoke all on function public.get_announcement_like(text) from public, anon, authenticated, service_role;
grant execute on function public.get_announcement_like(text) to anon, authenticated;

-- 一覧用: 複数の記事のいいね数と、自分がいいね済みか(記事ごとに呼び出さず、1回で取得する)。
-- 登録されていない・公開前の記事は返さない。記事IDが51件以上・null のときは何も返さない(大量の指定を受け付けない)
create or replace function public.get_announcement_likes(p_announcement_ids text[])
returns table (announcement_id text, like_count bigint, liked boolean)
language sql stable security definer set search_path = '' as $$
  select
    t.announcement_id,
    (select count(*) from public.announcement_likes l where l.announcement_id = t.announcement_id),
    coalesce(auth.uid() is not null and exists (
      select 1 from public.announcement_likes l where l.announcement_id = t.announcement_id and l.user_id = auth.uid()
    ), false)
  from public.announcement_like_targets t
  where cardinality(p_announcement_ids) <= 50
    and t.announcement_id = any(p_announcement_ids) and t.published_at <= now() and t.visible;
$$;
revoke all on function public.get_announcement_likes(text[]) from public, anon, authenticated, service_role;
grant execute on function public.get_announcement_likes(text[]) to anon, authenticated;

-- 自分のいいねを登録(p_liked = true)/取り消し(false)し、その後のいいね数と状態を返す
create or replace function public.set_announcement_like(p_announcement_id text, p_liked boolean)
returns table (like_count bigint, liked boolean, status text)
language plpgsql security definer set search_path = '' as $$
-- 戻り値の status(拒否の理由は例外ではなく戻り値で返す。例外にすると、数えた呼び出しの回数も取り消されるため)
--   ok               … 登録・取り消しをした(like_count・liked は保存後の値)
--   stopped          … 受付の停止中(writes_enabled = false。Migration の適用直後の状態)。回数は数えない(何も書き込まない)
--   rate_limited     … 呼び出しの回数の上限に達している。回数は増やさない(上限に達した後は何も書き込まない)
--   preview          … Preview(本番以外のデプロイ)の Origin からの呼び出し(誤操作の防止。セキュリティの境界ではない)
--   consent_required … 要求する版の利用規約・プライバシーポリシーに同意した記録がない
--   invalid          … パラメータの誤り(NULL・長すぎる記事ID)
--   unavailable      … 登録されていない・公開前・受付終了・非公開の記事
--   stopped・rate_limited 以外は、すべて回数に数える(無効な記事ID・不正なパラメータ・同意なし・Preview を含む)。like_count・liked は ok のときだけ値を返す
-- 未ログイン(auth.uid() が null)は例外(42501)。だれの回数にも数えられないため
declare
  v_uid uuid := auth.uid();
  v_origin text;
  v_settings public.announcement_like_settings;
  v_call public.announcement_like_calls;
begin
  if v_uid is null then
    raise exception 'いいねするにはログインが必要です' using errcode = '42501';
  end if;
  select * into v_settings from public.announcement_like_settings where singleton;
  if v_settings.singleton is null or not v_settings.writes_enabled then
    return query select null::bigint, null::boolean, 'stopped'::text;
    return;
  end if;

  -- 呼び出しの回数の上限(本人の行だけを読み書きする。10分ごとに区切る)
  --   上限に達している間は、ロックも書き込みもせずに拒否する(連打・大量の呼び出しで書き込みの負荷を増やさない)
  select * into v_call from public.announcement_like_calls c where c.user_id = v_uid;
  if found and v_call.window_start > now() - interval '10 minutes' and v_call.calls >= v_settings.max_calls_per_window then
    return query select null::bigint, null::boolean, 'rate_limited'::text;
    return;
  end if;
  --   同じ匿名アカウントの同時の呼び出しは、行のロック(for update)で順に数える(上限を超えて通さない)
  if not found then
    insert into public.announcement_like_calls (user_id, window_start, calls) values (v_uid, now(), 0)
    on conflict (user_id) do nothing;
  end if;
  select * into v_call from public.announcement_like_calls c where c.user_id = v_uid for update;
  if v_call.window_start <= now() - interval '10 minutes' then
    update public.announcement_like_calls c set window_start = now(), calls = 1 where c.user_id = v_uid;
  elsif v_call.calls >= v_settings.max_calls_per_window then
    return query select null::bigint, null::boolean, 'rate_limited'::text;
    return;
  else
    update public.announcement_like_calls c set calls = c.calls + 1 where c.user_id = v_uid;
  end if;

  -- Vercel の Preview(本番以外のデプロイ)の Origin を拒否する。誤操作の防止にすぎない(Origin は利用者が自由に変えられるため、
  -- 本番と Preview の環境の分離にはならない。Preview も本番DBにつながっている)(src/lib/deployEnv.js の isPreviewDeployment と同じ判定)
  v_origin := coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'origin', '');
  if v_origin ~ '^https://basketball-stats-[a-z0-9-]+-sakumaryoga-rgbs-projects\.vercel\.app$'
     and v_origin !~ '^https://basketball-stats-git-main-' then
    return query select null::bigint, null::boolean, 'preview'::text;
    return;
  end if;
  -- 要求する版の利用規約・プライバシーポリシーに、本人が同意した記録があること
  if not exists (select 1 from public.user_consents c
                  where c.user_id = v_uid and c.terms_version = v_settings.required_terms_version
                    and c.privacy_version = v_settings.required_privacy_version) then
    return query select null::bigint, null::boolean, 'consent_required'::text;
    return;
  end if;
  if p_liked is null or p_announcement_id is null or length(p_announcement_id) > 100 then
    return query select null::bigint, null::boolean, 'invalid'::text;
    return;
  end if;
  perform 1 from public.announcement_like_targets t
   where t.announcement_id = p_announcement_id and t.published_at <= now() and t.accepting and t.visible;
  if not found then
    return query select null::bigint, null::boolean, 'unavailable'::text;
    return;
  end if;

  if p_liked then
    insert into public.announcement_likes (announcement_id, user_id) values (p_announcement_id, v_uid)
    on conflict (announcement_id, user_id) do nothing;
  else
    delete from public.announcement_likes l where l.announcement_id = p_announcement_id and l.user_id = v_uid;
  end if;

  return query
    select (select count(*) from public.announcement_likes l where l.announcement_id = p_announcement_id),
           exists (select 1 from public.announcement_likes l where l.announcement_id = p_announcement_id and l.user_id = v_uid),
           'ok'::text;
end;
$$;
revoke all on function public.set_announcement_like(text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_announcement_like(text, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
