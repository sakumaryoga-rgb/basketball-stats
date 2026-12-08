-- 046: お知らせのいいね
--
-- 前提: 045 まで適用済みであること(036〜045 は変更しない)。お知らせの記事本文は引き続き Markdown(src/content/announcements/)で管理し、
--       データベースには「いいねを受け付ける記事の ID」と「いいね」だけを保存する。
--
-- 仕様
--   ・記事ごとに、アプリ全体で共通のいいね数を集計する(チーム単位ではない。チームへの所属は不要)
--   ・1つの匿名アカウント(Supabase Auth の user_id)につき、1記事に1件まで(主キー = (announcement_id, user_id))。
--     匿名認証のため、端末・ブラウザの変更やセッションの消失で別の匿名アカウントになると、別の利用者として数えられる
--     (厳密な個人単位の重複排除ではなく、匿名アカウント単位の制御)
--   ・いいねできるのは、announcement_like_targets に登録され、公開日時を過ぎ、受付中(accepting)の記事だけ。
--     任意の文字列を記事 ID として大量に登録されることを防ぐ(記事を追加したときは supabase/ops/046_register_announcement.sql で登録する)
--   ・いいね数は保存せず、その都度 announcement_likes の行数から数える(クライアントから合計数を変更する手段はない。集計の不整合が起きない)
--   ・同時の操作・連打: 「いいねする/取り消す」は状態の指定(トグルではない)で、登録は on conflict do nothing、取り消しは delete のため、
--     何度実行しても結果は同じ(重複登録・二重の取り消しは起きない)
--   ・匿名アカウントが削除されると、そのアカウントのいいねも削除される(auth.users の on delete cascade)
--   ・Vercel の Preview(本番DBにつながっている)からの登録・取り消しは、ブラウザが付ける Origin ヘッダーで拒否する(アプリ側の制限に加えた多重の防止)
--
-- 権限
--   ・2つのテーブルは RLS を有効にし、anon・authenticated からの直接の読み書きはできない(service_role のみ)。
--     他の利用者の user_id・個別のいいねは、どの関数からも返さない
--   ・アプリからは3つの関数だけを使う。どちらも SECURITY DEFINER・search_path = ''(空)に固定。
--       get_announcement_like(p_announcement_id)          … いいね数と、自分がいいね済みか(anon・authenticated。未ログインは liked = false)
--       get_announcement_likes(p_announcement_ids)        … 一覧用。複数の記事のいいね数と自分の状態を1回で取得(最大50件。同じ権限)
--       set_announcement_like(p_announcement_id, p_liked) … 自分のいいねを登録/取り消し(authenticated のみ。auth.uid() の行だけを変更)
--     PUBLIC・service_role の実行権限は外す
--   ・Realtime の publication には追加しない(画面は表示時と操作時にだけ取得する)
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.announcement_like_targets') is not null
     or to_regclass('public.announcement_likes') is not null
     or to_regprocedure('public.get_announcement_like(text)') is not null
     or to_regprocedure('public.set_announcement_like(text, boolean)') is not null
     or to_regprocedure('public.get_announcement_likes(text[])') is not null then
    raise exception '046 はすでに適用されているか、046 の一部が残っています。適用状況の確認SQL(supabase/checks/046_postcheck.sql)で状態を確かめてください';
  end if;
end;
$$;

-- いいねを受け付ける記事(記事の ID は src/lib/announcementSchema.js の ANNOUNCEMENT_ID_PATTERN と同じ形式)
create table public.announcement_like_targets (
  announcement_id text primary key check (announcement_id ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  published_at timestamptz not null,
  accepting boolean not null default true,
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
  where t.announcement_id = p_announcement_id and t.published_at <= now();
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
    and t.announcement_id = any(p_announcement_ids) and t.published_at <= now();
$$;
revoke all on function public.get_announcement_likes(text[]) from public, anon, authenticated, service_role;
grant execute on function public.get_announcement_likes(text[]) to anon, authenticated;

-- 自分のいいねを登録(p_liked = true)/取り消し(false)し、その後のいいね数と状態を返す
create or replace function public.set_announcement_like(p_announcement_id text, p_liked boolean)
returns table (like_count bigint, liked boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_origin text;
begin
  if v_uid is null then
    raise exception 'いいねするにはログインが必要です' using errcode = '42501';
  end if;
  if p_liked is null or p_announcement_id is null then
    raise exception 'パラメータが正しくありません' using errcode = '22023';
  end if;
  -- Vercel の Preview(本番以外のデプロイ)からの変更を拒否する(src/lib/deployEnv.js の isPreviewDeployment と同じ判定)
  v_origin := coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'origin', '');
  if v_origin ~ '^https://basketball-stats-[a-z0-9-]+-sakumaryoga-rgbs-projects\.vercel\.app$'
     and v_origin !~ '^https://basketball-stats-git-main-' then
    raise exception 'Preview からはいいねを変更できません' using errcode = '42501';
  end if;
  perform 1 from public.announcement_like_targets t
   where t.announcement_id = p_announcement_id and t.published_at <= now() and t.accepting;
  if not found then
    raise exception 'このお知らせにはいいねできません' using errcode = '22023';
  end if;

  if p_liked then
    insert into public.announcement_likes (announcement_id, user_id) values (p_announcement_id, v_uid)
    on conflict (announcement_id, user_id) do nothing;
  else
    delete from public.announcement_likes l where l.announcement_id = p_announcement_id and l.user_id = v_uid;
  end if;

  return query
    select (select count(*) from public.announcement_likes l where l.announcement_id = p_announcement_id),
           exists (select 1 from public.announcement_likes l where l.announcement_id = p_announcement_id and l.user_id = v_uid);
end;
$$;
revoke all on function public.set_announcement_like(text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_announcement_like(text, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
