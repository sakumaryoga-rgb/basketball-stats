-- 037: 有料拡張機能の共通基盤(利用権限・Stripe契約・決済記録・管理者操作履歴)
--
-- 前提: 036_practice_schedule.sql を適用済みであること(036の app_private.team_has_feature を置き換える)。
--
-- 方針
--   ・有料機能の利用可否は app_private.team_has_feature(team_id, feature_key) だけで判定する。
--       = チームのメンバーである
--         かつ 機能が提供中(メンテナンスで停止していない)
--         かつ (有効な無料開放がある または 有効な有料契約がある)
--     期限はすべてDBの now()(サーバー時刻)で判定する。端末の時計やWebhookの到着には依存しない。
--   ・有料契約(team_subscriptions)と無料開放(team_feature_grants)は別テーブル。どちらか一方が有効なら利用できる。
--   ・有料契約の利用期限(access_until)は契約の写しを保存するたびにDBで計算する。
--       契約中: 現在の請求期間の終わり + 2日(更新のWebhookが遅れても利用が途切れないための余裕)
--       解約予定: 現在の請求期間の終わりまで
--       支払い失敗: 請求期間の始まり + 猶予日数(paid_features.past_due_grace_days、初期値14日)
--       それ以外(解約済み・未払い確定など): 利用不可
--     Webhookが届かなくなっても、期限を過ぎた契約で使い続けることはできない。
--   ・課金関連のテーブルは service_role(サーバーAPI)だけが読み書きできる。一般ユーザーは
--     public.get_team_entitlements(画面表示用)と public.get_my_billing_contracts(契約者用)だけを使う。
--   ・テスト環境(Stripeテストモード)と本番(ライブモード)の記録は mode 列で分け、利用権限として有効にする
--     モードは billing_settings.entitlement_mode(本番DBでは live)だけ。
--   ・有料契約が終わっていないチームは削除できない(DBのトリガーで防ぐ)。契約・決済の記録はチーム削除後も残す。
--   ・チームの属性(team_attributes)として「開発・テスト専用チーム」を無料開放とは別に管理する。
--     管理ダッシュボードの利用状況の集計は、テスト専用チームを含む/含まないを切り替えられる(admin_usage_metrics 等)。
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されず、036の状態(誰も利用できない)のまま。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('app_private.team_has_feature(uuid, text)') is null then
    raise exception '先に 036_practice_schedule.sql を適用してください';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 設定・有料機能・料金
-- ---------------------------------------------------------------------------

-- 環境ごとの設定(1行だけ)。本番DBは live、開発用DBは test にする(初期値は live)
create table if not exists billing_settings (
  id boolean primary key default true check (id),
  entitlement_mode text not null default 'live' check (entitlement_mode in ('test', 'live')),
  updated_at timestamptz not null default now()
);
insert into billing_settings (id) values (true) on conflict (id) do nothing;

create table if not exists paid_features (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null,
  description text not null default '',
  price_jpy integer not null check (price_jpy > 0),          -- 税込の月額(新規契約に適用する料金の表示用)
  is_public boolean not null default false,                  -- アプリに表示する
  accepting_new boolean not null default false,              -- 新規契約を受け付ける
  service_enabled boolean not null default true,             -- false = メンテナンス等で全チームへの提供を停止
  past_due_grace_days integer not null default 14 check (past_due_grace_days between 0 and 14), -- 有料機能利用規約: 最大14日間
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- StripeのPrice(料金)。Priceは変更できないため、料金を変えるときは新しいPriceを作って新規契約にだけ使う。
-- 既存の契約は契約時のPriceのまま(自動で金額が変わることはない)
create table if not exists feature_prices (
  id uuid primary key default gen_random_uuid(),
  feature_key text not null references paid_features(key) on delete restrict,
  mode text not null check (mode in ('test', 'live')),
  stripe_product_id text not null,
  stripe_price_id text not null unique,
  unit_amount integer not null check (unit_amount > 0),
  currency text not null default 'jpy' check (currency = 'jpy'),
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index if not exists idx_feature_prices_current on feature_prices(feature_key, mode) where is_current;

-- ---------------------------------------------------------------------------
-- 無料開放(開発者チーム・特別無料開放)
-- ---------------------------------------------------------------------------
create table if not exists team_feature_grants (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  feature_key text not null references paid_features(key) on delete restrict,
  grant_type text not null check (grant_type in ('developer', 'complimentary')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,                                    -- null = 無期限
  reason text not null check (length(trim(reason)) > 0),
  created_by text not null default 'admin',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_reason text,
  check (expires_at is null or expires_at > starts_at)
);
create unique index if not exists idx_team_feature_grants_active
  on team_feature_grants(team_id, feature_key, grant_type) where revoked_at is null;
create index if not exists idx_team_feature_grants_team on team_feature_grants(team_id);

-- ---------------------------------------------------------------------------
-- Stripeの顧客・申し込み・契約・決済
-- ---------------------------------------------------------------------------

-- 契約ごとのStripe Customer(チーム × 契約者)。メールアドレスが同じでも別の契約者・別チームとは共有しない
create table if not exists billing_customers (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('test', 'live')),
  team_id uuid references teams(id) on delete set null,
  team_name_snapshot text,
  owner_user_id uuid not null,
  stripe_customer_id text not null unique,
  created_at timestamptz not null default now()
);
create unique index if not exists idx_billing_customers_team_owner on billing_customers(mode, team_id, owner_user_id) where team_id is not null;

-- 申し込み(Stripe Checkout)。同じチーム・機能で同時に開いている申し込みは1件まで(複数端末からの同時申し込みを防ぐ)
create table if not exists billing_checkout_sessions (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('test', 'live')),
  team_id uuid references teams(id) on delete set null,
  team_name_snapshot text,
  feature_key text not null references paid_features(key) on delete restrict,
  owner_user_id uuid not null,
  stripe_price_id text not null,
  stripe_customer_id text,
  stripe_session_id text unique,
  url text,
  status text not null default 'creating' check (status in ('creating', 'open', 'completed', 'expired', 'failed')),
  terms_version text not null,                               -- 申し込み時に同意した有料機能の利用規約の版
  privacy_version text not null,                             -- 申し込み時に同意したプライバシーポリシーの版
  agreed_at timestamptz not null default now(),              -- アプリの確認画面で同意した日時
  stripe_subscription_id text,                               -- 申し込みの完了で作られた契約(同意記録と契約を結び付ける)
  stripe_terms_consent text,                                 -- Stripe Checkoutでの規約への同意(accepted)
  completed_at timestamptz,
  expires_at timestamptz not null default (now() + interval '35 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists idx_billing_checkout_open
  on billing_checkout_sessions(mode, team_id, feature_key) where status in ('creating', 'open');

-- Stripeの契約の写し。Stripeから取得した最新の状態だけを保存する(fetched_atが古い情報で上書きしない)
create table if not exists team_subscriptions (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('test', 'live')),
  team_id uuid references teams(id) on delete set null,
  team_name_snapshot text,
  feature_key text not null references paid_features(key) on delete restrict,
  owner_user_id uuid,
  stripe_customer_id text not null,
  stripe_subscription_id text not null unique,
  stripe_price_id text not null,
  unit_amount integer not null,
  status text not null check (status in ('incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  cancel_at timestamptz,
  canceled_at timestamptz,
  ended_at timestamptz,
  started_at timestamptz,
  access_until timestamptz,                                  -- この日時まで利用できる(DBで計算)
  is_duplicate boolean not null default false,               -- 同じチーム・機能に有効な契約が既にあった(二重契約)
  fetched_at timestamptz not null,                           -- Stripeから状態を取得した日時
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- 二重契約の防止: 終わっていない契約は同じチーム・機能・モードで1件まで
create unique index if not exists idx_team_subscriptions_one_live
  on team_subscriptions(mode, team_id, feature_key)
  where team_id is not null and not is_duplicate
    and status in ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused');
create index if not exists idx_team_subscriptions_team on team_subscriptions(team_id, feature_key);
create index if not exists idx_team_subscriptions_owner on team_subscriptions(owner_user_id);

-- 請求(Stripeの請求書)ごとの実績。手数料・返金はStripeの実績値で、取得できていない間はnull(0円とは扱わない)
create table if not exists billing_payments (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('test', 'live')),
  stripe_invoice_id text not null unique,
  stripe_charge_id text,
  stripe_subscription_id text,
  team_id uuid references teams(id) on delete set null,
  team_name_snapshot text,
  feature_key text references paid_features(key) on delete restrict,
  status text not null,                                      -- paid / open / uncollectible / void / payment_failed
  amount_paid integer not null default 0,                    -- 実際に支払われた額(税込)
  currency text not null default 'jpy',
  paid_at timestamptz,
  period_start timestamptz,
  period_end timestamptz,
  payments_fee integer,                                      -- Stripe Payments の手数料(実績)
  refunded_amount integer not null default 0,
  fee_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_billing_payments_paid_at on billing_payments(mode, paid_at);

create table if not exists billing_refunds (
  stripe_refund_id text primary key,
  mode text not null check (mode in ('test', 'live')),
  stripe_charge_id text,
  stripe_invoice_id text,
  amount integer not null,
  status text not null,
  refunded_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- Stripe Billing の手数料など、請求書に紐づかない手数料(Stripeの残高取引から取り込む)
create table if not exists billing_fee_records (
  stripe_balance_transaction_id text primary key,
  mode text not null check (mode in ('test', 'live')),
  category text not null check (category in ('billing', 'other')),
  description text,
  amount integer not null,                                   -- 手数料の額(正の値)
  occurred_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- Webhookの受信記録(イベントIDで重複処理を防ぐ。失敗したイベントは再処理できる)
create table if not exists stripe_webhook_events (
  id text primary key,                                       -- Stripeのイベント ID
  mode text not null check (mode in ('test', 'live')),
  type text not null,
  stripe_created timestamptz,
  status text not null check (status in ('processing', 'processed', 'failed', 'ignored')),
  attempts integer not null default 1,
  last_error text,
  received_at timestamptz not null default now(),
  processing_started_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists idx_stripe_webhook_events_status on stripe_webhook_events(status, received_at);

-- 管理者の操作履歴
create table if not exists admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor text not null default 'admin',
  actor_ip_hash text,
  action text not null,
  target_team_id uuid,
  target_team_name text,
  feature_key text,
  before_value jsonb,
  after_value jsonb,
  reason text,
  result text not null default 'ok'
);
create index if not exists idx_admin_audit_logs_created on admin_audit_logs(created_at desc);

-- チームの属性(運営者が管理)。「開発・テスト専用チーム」は無料開放(team_feature_grants)とは別の概念で、
-- 利用状況の集計から除外するかどうかの判断に使う。チームIDで管理する(チーム名には依存しない)
create table if not exists team_attributes (
  team_id uuid primary key references teams(id) on delete cascade,
  is_test_team boolean not null default false,
  note text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 権限: 課金関連テーブルはservice_role(サーバーAPI)だけ。RLSを有効にし、一般ユーザー向けのポリシーは作らない
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['billing_settings', 'paid_features', 'feature_prices', 'team_feature_grants', 'billing_customers',
                           'billing_checkout_sessions', 'team_subscriptions', 'billing_payments', 'billing_refunds',
                           'billing_fee_records', 'stripe_webhook_events', 'admin_audit_logs', 'team_attributes']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 利用権限の判定
-- ---------------------------------------------------------------------------

-- 所属確認を含まない判定(security definerの関数の中からだけ使う。誰にも実行権限を付けない)
create or replace function app_private.team_feature_active(p_team_id uuid, p_feature text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.paid_features f where f.key = p_feature and f.service_enabled)
     and (
       exists (
         select 1 from public.team_feature_grants g
          where g.team_id = p_team_id and g.feature_key = p_feature and g.revoked_at is null
            and g.starts_at <= now() and (g.expires_at is null or g.expires_at > now())
       )
       or exists (
         select 1 from public.team_subscriptions s
          where s.team_id = p_team_id and s.feature_key = p_feature
            and s.mode = (select b.entitlement_mode from public.billing_settings b where b.id)
            and s.status in ('active', 'trialing', 'past_due')
            and s.access_until is not null and s.access_until > now()
       )
     );
$$;
revoke all on function app_private.team_feature_active(uuid, text) from public, anon, authenticated;

-- 036の「常にfalse」を、所属確認 + 有料契約・無料開放による判定に置き換える(RLSのRESTRICTIVEポリシーが使う)
create or replace function app_private.team_has_feature(p_team_id uuid, p_feature text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_team_member(p_team_id) and app_private.team_feature_active(p_team_id, p_feature), false);
$$;
revoke all on function app_private.team_has_feature(uuid, text) from public, anon;
grant execute on function app_private.team_has_feature(uuid, text) to authenticated;

-- 有料契約の利用期限(サーバー時刻で判定するための値)を契約の写しから計算する
create or replace function app_private.subscription_access_until(
  p_status text, p_period_start timestamptz, p_period_end timestamptz, p_cancel_at_period_end boolean, p_grace_days integer
) returns timestamptz
language sql immutable set search_path = '' as $$
  select case
    when p_status in ('active', 'trialing') and p_cancel_at_period_end then p_period_end
    when p_status in ('active', 'trialing') then p_period_end + interval '2 days'
    when p_status = 'past_due' then least(p_period_end, p_period_start + make_interval(days => p_grace_days))
    else null
  end;
$$;
revoke all on function app_private.subscription_access_until(text, timestamptz, timestamptz, boolean, integer) from public, anon, authenticated;

-- 画面表示用: 自分が所属するチームの有料機能の利用状況。支払い方法・顧客IDなどは返さない。
-- team_attributes を参照するため、この関数はテーブル定義(team_attributes)より後に作る
create or replace function public.get_team_entitlements(p_team_id uuid)
returns table (
  feature_key text, name text, description text, price_jpy integer,
  is_public boolean, accepting_new boolean, service_enabled boolean,
  active boolean, source text, access_until timestamptz, cancel_at_period_end boolean,
  subscription_status text, is_owner boolean, checkout_pending boolean, is_test_team boolean
)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid),
  mode as (select b.entitlement_mode as m from public.billing_settings b where b.id),
  sub as (
    select distinct on (s.feature_key) s.*
      from public.team_subscriptions s, mode
     where s.team_id = p_team_id and s.mode = mode.m and not s.is_duplicate
     order by s.feature_key, (s.status in ('active', 'trialing', 'past_due')) desc, s.created_at desc
  ),
  grant_ as (
    select distinct on (g.feature_key) g.*
      from public.team_feature_grants g
     where g.team_id = p_team_id and g.revoked_at is null and g.starts_at <= now()
       and (g.expires_at is null or g.expires_at > now())
     order by g.feature_key, (g.grant_type = 'developer') desc, g.expires_at desc nulls first
  )
  select f.key, f.name, f.description, f.price_jpy, f.is_public, f.accepting_new, f.service_enabled,
         app_private.team_feature_active(p_team_id, f.key) as active,
         case
           when not app_private.team_feature_active(p_team_id, f.key) then null
           when sub.status in ('active', 'trialing', 'past_due') and sub.access_until > now() then 'subscription'
           else grant_.grant_type
         end as source,
         case
           when sub.status in ('active', 'trialing', 'past_due') and sub.access_until > now() then sub.access_until
           else grant_.expires_at
         end as access_until,
         coalesce(sub.cancel_at_period_end, false),
         sub.status,
         (sub.owner_user_id is not null and sub.owner_user_id = (select uid from me)),
         exists (
           select 1 from public.billing_checkout_sessions c, mode
            where c.team_id = p_team_id and c.feature_key = f.key and c.mode = mode.m
              and c.status in ('creating', 'open') and c.expires_at > now()
         ),
         -- 開発・テスト専用チームか(Previewで、テスト専用チーム以外への書き込みを画面側で止めるために使う)
         coalesce((select a.is_test_team from public.team_attributes a where a.team_id = p_team_id), false)
    from public.paid_features f
    left join sub on sub.feature_key = f.key
    left join grant_ on grant_.feature_key = f.key
   where public.is_team_member(p_team_id) and (f.is_public or app_private.team_feature_active(p_team_id, f.key))
   order by f.sort_order, f.key;
$$;
revoke all on function public.get_team_entitlements(uuid) from public, anon;
grant execute on function public.get_team_entitlements(uuid) to authenticated;

-- 契約者用: 自分が申し込んだ契約の一覧(チームから退出していても見られる)。支払い方法は返さない
create or replace function public.get_my_billing_contracts()
returns table (
  subscription_id uuid, team_id uuid, team_name text, feature_key text, feature_name text,
  status text, unit_amount integer, current_period_start timestamptz, current_period_end timestamptz, cancel_at_period_end boolean,
  access_until timestamptz, is_member boolean
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.team_id, coalesce(t.name, s.team_name_snapshot), s.feature_key, f.name,
         s.status, s.unit_amount, s.current_period_start, s.current_period_end, s.cancel_at_period_end, s.access_until,
         (s.team_id is not null and public.is_team_member(s.team_id))
    from public.team_subscriptions s
    join public.paid_features f on f.key = s.feature_key
    left join public.teams t on t.id = s.team_id
   where auth.uid() is not null and s.owner_user_id = auth.uid()
     and s.mode = (select b.entitlement_mode from public.billing_settings b where b.id)
   order by s.created_at desc;
$$;
revoke all on function public.get_my_billing_contracts() from public, anon;
grant execute on function public.get_my_billing_contracts() to authenticated;

-- ---------------------------------------------------------------------------
-- サーバーAPI(service_role)専用の関数
-- ---------------------------------------------------------------------------

-- 契約の写しを保存する。古い取得結果(fetched_atが古い)では上書きしない。
-- 同じチーム・機能に有効な契約が既にある場合は is_duplicate として保存し 'duplicate' を返す(サーバーがStripe側で解約する)
create or replace function public.billing_upsert_subscription(p jsonb)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_grace integer;
  v_access timestamptz;
  v_rows integer;
  v_team_name text;
begin
  select f.past_due_grace_days into v_grace from public.paid_features f where f.key = p->>'feature_key';
  if v_grace is null then
    raise exception 'unknown feature %', p->>'feature_key';
  end if;
  v_access := app_private.subscription_access_until(
    p->>'status', (p->>'current_period_start')::timestamptz, (p->>'current_period_end')::timestamptz,
    coalesce((p->>'cancel_at_period_end')::boolean, false), v_grace);
  select t.name into v_team_name from public.teams t where t.id = (p->>'team_id')::uuid;

  begin
    insert into public.team_subscriptions as s (
      mode, team_id, team_name_snapshot, feature_key, owner_user_id, stripe_customer_id, stripe_subscription_id,
      stripe_price_id, unit_amount, status, current_period_start, current_period_end, cancel_at_period_end,
      cancel_at, canceled_at, ended_at, started_at, access_until, fetched_at, last_synced_at
    ) values (
      p->>'mode', (p->>'team_id')::uuid, v_team_name, p->>'feature_key', (p->>'owner_user_id')::uuid,
      p->>'stripe_customer_id', p->>'stripe_subscription_id', p->>'stripe_price_id', (p->>'unit_amount')::integer,
      p->>'status', (p->>'current_period_start')::timestamptz, (p->>'current_period_end')::timestamptz,
      coalesce((p->>'cancel_at_period_end')::boolean, false), (p->>'cancel_at')::timestamptz,
      (p->>'canceled_at')::timestamptz, (p->>'ended_at')::timestamptz, (p->>'started_at')::timestamptz,
      v_access, (p->>'fetched_at')::timestamptz, now()
    )
    on conflict (stripe_subscription_id) do update set
      status = excluded.status,
      stripe_price_id = excluded.stripe_price_id,
      unit_amount = excluded.unit_amount,
      current_period_start = excluded.current_period_start,
      current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end,
      cancel_at = excluded.cancel_at,
      canceled_at = excluded.canceled_at,
      ended_at = excluded.ended_at,
      access_until = excluded.access_until,
      team_name_snapshot = coalesce(excluded.team_name_snapshot, s.team_name_snapshot),
      fetched_at = excluded.fetched_at,
      last_synced_at = now(),
      updated_at = now()
    where s.fetched_at <= excluded.fetched_at;
    get diagnostics v_rows = row_count;
    return case when v_rows = 0 then 'stale' else 'ok' end;
  exception when unique_violation then
    insert into public.team_subscriptions as s (
      mode, team_id, team_name_snapshot, feature_key, owner_user_id, stripe_customer_id, stripe_subscription_id,
      stripe_price_id, unit_amount, status, current_period_start, current_period_end, cancel_at_period_end,
      cancel_at, canceled_at, ended_at, started_at, access_until, is_duplicate, fetched_at, last_synced_at
    ) values (
      p->>'mode', (p->>'team_id')::uuid, v_team_name, p->>'feature_key', (p->>'owner_user_id')::uuid,
      p->>'stripe_customer_id', p->>'stripe_subscription_id', p->>'stripe_price_id', (p->>'unit_amount')::integer,
      p->>'status', (p->>'current_period_start')::timestamptz, (p->>'current_period_end')::timestamptz,
      coalesce((p->>'cancel_at_period_end')::boolean, false), (p->>'cancel_at')::timestamptz,
      (p->>'canceled_at')::timestamptz, (p->>'ended_at')::timestamptz, (p->>'started_at')::timestamptz,
      null, true, (p->>'fetched_at')::timestamptz, now()
    )
    on conflict (stripe_subscription_id) do update set
      status = excluded.status, is_duplicate = true, access_until = null,
      cancel_at_period_end = excluded.cancel_at_period_end, canceled_at = excluded.canceled_at,
      ended_at = excluded.ended_at, fetched_at = excluded.fetched_at, last_synced_at = now(), updated_at = now()
    where s.fetched_at <= excluded.fetched_at;
    return 'duplicate';
  end;
end;
$$;
revoke all on function public.billing_upsert_subscription(jsonb) from public, anon, authenticated;
grant execute on function public.billing_upsert_subscription(jsonb) to service_role;

-- Webhookイベントの処理開始。'process' = 処理する / 'skip' = 処理済み / 'busy' = 他の処理が実行中(Stripeに再送させる)。
-- 失敗したイベントと、5分以上「処理中」のまま止まっているイベントは再処理できる
create or replace function public.billing_claim_webhook_event(p_id text, p_mode text, p_type text, p_created timestamptz)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  insert into public.stripe_webhook_events as e (id, mode, type, stripe_created, status)
  values (p_id, p_mode, p_type, p_created, 'processing')
  on conflict (id) do update set
    status = 'processing', attempts = e.attempts + 1, processing_started_at = now(), last_error = null
  where e.status = 'failed' or (e.status = 'processing' and e.processing_started_at < now() - interval '5 minutes')
  returning 'process' into v_status;
  if v_status is not null then
    return v_status;
  end if;
  select case when e.status in ('processed', 'ignored') then 'skip' else 'busy' end into v_status
    from public.stripe_webhook_events e where e.id = p_id;
  return coalesce(v_status, 'busy');
end;
$$;
revoke all on function public.billing_claim_webhook_event(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_claim_webhook_event(text, text, text, timestamptz) to service_role;

create or replace function public.billing_finish_webhook_event(p_id text, p_status text, p_error text)
returns void
language sql security definer set search_path = '' as $$
  update public.stripe_webhook_events
     set status = p_status, last_error = p_error,
         processed_at = case when p_status in ('processed', 'ignored') then now() else processed_at end
   where id = p_id;
$$;
revoke all on function public.billing_finish_webhook_event(text, text, text) from public, anon, authenticated;
grant execute on function public.billing_finish_webhook_event(text, text, text) to service_role;

-- サーバーAPI用: 指定チームの有料機能が有効か(所属確認はAPI側で別途行う)
create or replace function public.billing_team_feature_active(p_team_id uuid, p_feature text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.team_feature_active(p_team_id, p_feature);
$$;
revoke all on function public.billing_team_feature_active(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_team_feature_active(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 管理ダッシュボードの利用状況(開発・テスト専用チームを含む/含まないを切り替えられる)。service_role専用
-- ---------------------------------------------------------------------------
create or replace function public.admin_usage_metrics(
  p_exclude_test boolean, p_day_start timestamptz, p_since_7d timestamptz, p_since_30d timestamptz,
  p_since_60d timestamptz, p_month_start timestamptz, p_prev_since timestamptz, p_prev_until timestamptz
) returns jsonb
language sql stable security definer set search_path = '' as $$
  with test as (
    select a.team_id from public.team_attributes a where p_exclude_test and a.is_test_team
  ),
  pv as (
    select v.user_id, v.team_id, v.created_at from public.page_views v
     where v.team_id is null or v.team_id not in (select team_id from test)
  ),
  g as (
    select x.game_type from public.games x where x.team_id not in (select team_id from test)
  )
  select jsonb_build_object(
    'excludedTestTeams', (select count(*) from test),
    'totalTeams', (select count(*) from public.teams t where t.id not in (select team_id from test)),
    'activeTeams30d', (select count(distinct team_id) from pv where team_id is not null and created_at >= p_since_30d),
    'activeTeams30dPrev', (select count(distinct team_id) from pv where team_id is not null and created_at >= p_since_60d and created_at < p_since_30d),
    'teamMemberUserCount', (select count(distinct m.user_id) from public.team_members m where m.team_id not in (select team_id from test)),
    'dau', (select count(distinct user_id) from pv where created_at >= p_day_start),
    'wau', (select count(distinct user_id) from pv where created_at >= p_since_7d),
    'mau', (select count(distinct user_id) from pv where created_at >= p_month_start),
    'mauPrev', (select count(distinct user_id) from pv where created_at >= p_prev_since and created_at < p_prev_until),
    'pvTotal', (select count(*) from pv),
    'pvMonth', (select count(*) from pv where created_at >= p_month_start),
    'pvMonthPrev', (select count(*) from pv where created_at >= p_prev_since and created_at < p_prev_until),
    'pv7d', (select count(*) from pv where created_at >= p_since_7d),
    'totalPlayers', (select count(*) from public.players p where p.guest_game_id is null and p.team_id not in (select team_id from test)),
    'officialGames', (select count(*) from g where game_type = 'official'),
    'practiceGames', (select count(*) from g where game_type = 'practice'),
    'shootingGames', (select count(*) from g where game_type = 'shooting')
  );
$$;
revoke all on function public.admin_usage_metrics(boolean, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_usage_metrics(boolean, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz) to service_role;

-- 推移グラフ用(granularityはAPI側で許可リストに限定している)
create or replace function public.admin_usage_series(p_since timestamptz, p_granularity text, p_exclude_test boolean)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with test as (
    select a.team_id from public.team_attributes a where p_exclude_test and a.is_test_team
  ),
  pv as (
    select v.user_id, v.team_id, v.path, v.created_at from public.page_views v
     where v.created_at >= p_since and (v.team_id is null or v.team_id not in (select team_id from test))
  ),
  g as (
    select x.game_type, x.created_at from public.games x
     where x.created_at >= p_since and x.team_id not in (select team_id from test)
       and not (
         x.game_type in ('practice', 'shooting') and x.status = 'scheduled'
         and not exists (select 1 from public.stat_events e where e.game_id = x.id)
         and not exists (select 1 from public.shooting_entries s where s.game_id = x.id)
       )
  )
  select jsonb_build_object(
    'activeUsers', coalesce((select jsonb_agg(r order by r.bucket) from (
        select date_trunc(p_granularity, created_at at time zone 'Asia/Tokyo')::date as bucket, count(distinct user_id) as count
          from pv group by 1) r), '[]'::jsonb),
    'pageViews', coalesce((select jsonb_agg(r order by r.bucket) from (
        select date_trunc(p_granularity, created_at at time zone 'Asia/Tokyo')::date as bucket, count(*) as count
          from pv group by 1) r), '[]'::jsonb),
    'gamesByType', coalesce((select jsonb_agg(r order by r.bucket) from (
        select date_trunc(p_granularity, created_at at time zone 'Asia/Tokyo')::date as bucket, game_type, count(*) as count
          from g group by 1, 2) r), '[]'::jsonb),
    'pvByPage', coalesce((select jsonb_agg(r order by r.count desc) from (
        select path, count(*) as count from pv group by 1) r), '[]'::jsonb)
  );
$$;
revoke all on function public.admin_usage_series(timestamptz, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_usage_series(timestamptz, text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 有料契約が終わっていないチームは削除できない(画面だけでなくDBで防ぐ。Stripeで請求が続く状態を作らない)
-- ---------------------------------------------------------------------------
create or replace function app_private.prevent_team_delete_with_billing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.team_subscriptions s
     where s.team_id = old.id
       and s.status in ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused')
  ) then
    raise exception 'このチームには終了していない有料契約があるため削除できません。契約を解約し、利用期間が終わってから削除してください'
      using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.billing_checkout_sessions c
     where c.team_id = old.id and c.status in ('creating', 'open') and c.expires_at > now()
  ) then
    raise exception '有料機能の申し込み手続き中のため、このチームは削除できません。しばらくしてからお試しください'
      using errcode = 'P0001';
  end if;
  -- 契約・決済の記録に、削除後も分かるようチーム名を残す
  update public.team_subscriptions set team_name_snapshot = coalesce(team_name_snapshot, old.name) where team_id = old.id;
  update public.billing_payments set team_name_snapshot = coalesce(team_name_snapshot, old.name) where team_id = old.id;
  update public.billing_customers set team_name_snapshot = coalesce(team_name_snapshot, old.name) where team_id = old.id;
  return old;
end;
$$;
revoke all on function app_private.prevent_team_delete_with_billing() from public, anon, authenticated;

drop trigger if exists trg_prevent_team_delete_with_billing on teams;
create trigger trg_prevent_team_delete_with_billing before delete on teams
  for each row execute function app_private.prevent_team_delete_with_billing();

-- ---------------------------------------------------------------------------
-- 初期データ: スケジュール調整・出欠管理(税込200円/月)。
-- 第1段階(限定先行リリース)に合わせ、非公開(is_public = false: 無料開放チーム以外には表示しない)・
-- 新規契約の受付停止(accepting_new = false)で作成する。正式リリース時に管理ダッシュボードで公開・受付を開始する
-- (受付の開始は、事業者情報・規約の確定・Stripeの設定・料金の登録がすべて揃うまでサーバー側で拒否される)。
-- 開発者チームなどの無料開放は、適用後に管理ダッシュボードから付与する(このファイルにチームIDは書かない)
-- ---------------------------------------------------------------------------
insert into paid_features (key, name, description, price_jpy, is_public, accepting_new, service_enabled, sort_order)
values (
  'schedule',
  'スケジュール調整・出欠管理',
  'メンバーの参加できる日時の入力、参加可能人数の見える化、練習予定への出欠回答',
  200, false, false, true, 10
)
on conflict (key) do nothing;

commit;
