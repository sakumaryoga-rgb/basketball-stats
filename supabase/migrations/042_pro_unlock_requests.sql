-- 042: プロ版の開放リクエスト(正式な提供開始前の、チーム単位の需要の把握)
--
-- 前提: 037 を適用済みであること(is_team_member・管理ダッシュボードの service_role での参照)。036〜041 は変更しない。
--
-- 仕様
--   ・1チームにつき1件(主キー = team_id)。同じチームの複数のメンバー・連打・同時のリクエストでも1件のまま(on conflict do nothing)
--   ・リクエストできるのは、ログイン済みで、そのチームに所属しているユーザーだけ(関数の中で確認。フロントエンドの制御に依存しない)
--   ・保存するのはチームID・リクエスト日時・管理状態だけ(リクエストしたユーザー・端末・連絡先などの個人情報は保存しない)
--   ・リクエストしても、プロ版の利用権限(team_feature_grants・team_subscriptions)は変わらない。契約・支払いも発生しない
--   ・決済の受付(paid_features.accepting_new)とは独立している(受付停止中でもリクエストできる)
--
-- 権限
--   ・テーブルは RLS を有効にし、一般ユーザー(anon・authenticated)からの直接の読み書きはできない(管理ダッシュボードは service_role)
--   ・アプリからは2つの関数だけを使う(どちらも所属するチームの分だけ。他のチームの状態は返さない・登録できない)。
--     関数は SECURITY DEFINER・search_path = ''(空)に固定し、実行できるのは authenticated だけ(PUBLIC・anon・service_role は不可)
--       request_pro_unlock(p_team_id)       … リクエストする(既にあればその日時を返す)
--       get_pro_unlock_request(p_team_id)   … リクエスト済みか(日時)を返す
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.paid_features') is null or to_regprocedure('public.is_team_member(uuid)') is null then
    raise exception '先に 037_paid_features.sql を適用してください';
  end if;
  if to_regclass('public.pro_unlock_requests') is not null
     or to_regprocedure('public.request_pro_unlock(uuid)') is not null
     or to_regprocedure('public.get_pro_unlock_request(uuid)') is not null then
    raise exception '042 はすでに適用されているか、042 の一部が残っています。適用状況の確認SQL(041_042_applied_status.sql)で状態を確かめてください';
  end if;
end;
$$;

create table public.pro_unlock_requests (
  team_id uuid primary key references public.teams(id) on delete cascade,
  requested_at timestamptz not null default now(),
  status text not null default 'requested' check (status in ('requested', 'contacted', 'closed')),
  updated_at timestamptz not null default now()
);
create index idx_pro_unlock_requests_requested on public.pro_unlock_requests(requested_at desc);

alter table public.pro_unlock_requests enable row level security;
revoke all on table public.pro_unlock_requests from public, anon, authenticated;
grant all on table public.pro_unlock_requests to service_role;

-- リクエストする(所属するチームだけ)。既にリクエスト済みなら、新しく登録せずに最初の日時を返す
create or replace function public.request_pro_unlock(p_team_id uuid)
returns table (requested_at timestamptz, created boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_created boolean := false;
begin
  if auth.uid() is null or p_team_id is null or not public.is_team_member(p_team_id) then
    raise exception 'このチームのメンバーのみリクエストできます' using errcode = '42501';
  end if;
  insert into public.pro_unlock_requests (team_id) values (p_team_id)
  on conflict (team_id) do nothing;
  v_created := found;
  return query select r.requested_at, v_created from public.pro_unlock_requests r where r.team_id = p_team_id;
end;
$$;
-- 実行権限: PUBLIC・anon・authenticated・service_role の既存の権限をすべて外してから、authenticated だけに付与する(039・040 と同じ方針)
revoke all on function public.request_pro_unlock(uuid) from public, anon, authenticated, service_role;
grant execute on function public.request_pro_unlock(uuid) to authenticated;

-- リクエスト済みか(所属するチームだけ。所属していないチームは何も返さない)
create or replace function public.get_pro_unlock_request(p_team_id uuid)
returns table (requested_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.requested_at from public.pro_unlock_requests r
   where r.team_id = p_team_id and auth.uid() is not null and public.is_team_member(p_team_id);
$$;
revoke all on function public.get_pro_unlock_request(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_pro_unlock_request(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
