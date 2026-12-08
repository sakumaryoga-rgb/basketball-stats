-- 039: スケジュール共有リンク(LINE等で送るURLから、ログインせずに練習予定の確認・参加可能時間の入力・出欠の回答をする)
--
-- 前提: 036・037・038を適用済みであること(038の削除処理 purge_expired_schedule_data を置き換えるため)。
--
-- 方針
--   ・共有リンクは共有専用の256bitのランダムなトークン。DBにはSHA-256のハッシュだけを保存し、平文は発行時に1回だけ返す。
--   ・リンクを開いた人はログインしない(Supabaseの anon ロールのまま)。auth.users・team_members は作らず、既存のRLSも変えない。
--     閲覧・保存は、トークンを引数にとる下の3つの関数(security definer)だけで行い、呼ばれるたびに次を確認する:
--       トークンのハッシュの一致 → 無効化されていない → 有効期限内 → 1日の呼び出し回数の上限
--       (ここまでを満たす場合だけ呼び出し回数を数え、共有の行ロックを取って最新の状態で判定し直す)
--       → チームの機能利用権限(team_feature_active) → 操作が共有内容に含まれる
--       → 共有期間内の対象の予定か(予定を選んだ共有でも、常に共有期間内であること) → 選手がそのチームの通常選手
--       → 保存期間の基準日(038と同じ。日本時間の今日の1年前)以降
--   ・リンク用の関数は、拒否するときも例外を出さずに { status } を返す(トランザクションを取り消さないため、
--     拒否されたリクエストも呼び出し回数に数えられる)。入力の形式の誤りも関数の中で受け止めて status を返す。
--   ・回答は既存の player_availability・practice_attendance にそのまま保存する(共有用に二重に持たない)。
--   ・出欠は、回答者が画面で見ていた予定の schedule_key(日付|開始|終了|場所)を受け取り、予定の行をロックしたうえで
--     DBで作った現在の schedule_key と照合する。一致しない(予定が変更された)場合は保存せず stale を返す。
--     保存する schedule_key はDBで作った値(端末から受け取った値はそのまま保存しない)。
--   ・返すのは回答に必要な最小限のデータだけ: 共有の表示に使う設定、対象の予定、メンバーの選択肢、指定した1人の回答。
--     ほかのメンバーの回答・人数・スタッツ・期間外のデータは返さない。
--   ・リンクの有効期限 = 対象期間の終了日か回答期限の遅い方の7日後の終わり(日本時間)。発行から120日を超える設定、
--     発行時点ですでに期限が過ぎている設定は発行しない。回答期限は共有期間の終了日より後でもよい(発行日以降)。
--   ・期限切れ・無効化から30日を過ぎた共有は、038の日次処理(この migration で置き換える)で削除する。
--     削除処理が動いていなくても行が増え続けないよう、チームごとに有効なリンク100件・全体300件・24時間の発行50件までとする。
--
-- テーブル1つ(schedule_shares)、関数6つ:
--   メンバー用(authenticated): create_schedule_share / list_schedule_shares / manage_schedule_share
--   リンク用(anon・authenticated): get_shared_schedule / save_shared_availability / save_shared_attendance
--   (内部の関数は app_private に置き、一般ユーザー・service_role は実行できない)
-- 自動削除は開始しない(pg_cron には触れない。038の運用SQLで開始するまで、削除処理は誰も実行しない)。
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('app_private.team_feature_active(uuid, text)') is null then
    raise exception '先に 037_paid_features.sql を適用してください';
  end if;
  if to_regprocedure('app_private.purge_expired_schedule_data(date, text)') is null then
    raise exception '先に 038_schedule_retention.sql を適用してください';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 共有の設定
-- ---------------------------------------------------------------------------
create table if not exists schedule_shares (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),   -- トークンのSHA-256(平文は保存しない)
  kinds text[] not null check (
    cardinality(kinds) between 1 and 3 and kinds <@ array['events', 'availability', 'attendance']::text[]
  ),                                                                       -- events=練習予定 / availability=参加可能時間 / attendance=出欠
  start_date date not null,
  end_date date not null,
  event_ids uuid[] check (event_ids is null or cardinality(event_ids) between 1 and 100), -- null = 共有期間内の練習予定すべて
  title text not null default '' check (char_length(title) <= 40),        -- 「今週」など(表示用)
  deadline date,                                                           -- 回答期限(任意。共有期間の終了日より後でもよい。過ぎても回答はできる)
  expires_at timestamptz not null,                                         -- リンクの有効期限
  revoked_at timestamptz,                                                  -- 無効化した日時
  created_at timestamptz not null default now(),
  last_used_at timestamptz,                                                -- 最後に受け付けた呼び出しの日時
  calls_on date,                                                           -- 呼び出し回数の上限用(日本時間の日付)
  calls_today integer not null default 0,
  check (end_date >= start_date and end_date - start_date <= 61),
  -- 有効期限は「終了日か回答期限の遅い方」の7日後の終わり(日本時間)。発行から120日まで
  check (expires_at = ((greatest(end_date, coalesce(deadline, end_date)) + 8)::timestamp at time zone 'Asia/Tokyo')),
  check (expires_at <= created_at + interval '120 days')
);

create index if not exists idx_schedule_shares_team on schedule_shares(team_id, created_at desc);
create index if not exists idx_schedule_shares_expires on schedule_shares(expires_at);

-- 関数からだけ読み書きする(一般ユーザーには権限を付けない。RLSも有効にしてポリシーは作らない)
alter table schedule_shares enable row level security;
revoke all on table schedule_shares from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 内部の関数(app_private: APIに公開されない。一般ユーザー・service_role は実行できない)
-- ---------------------------------------------------------------------------

-- トークンから共有を引き、使える状態かを確認する。
--   1. まずロックなしで読み、不明・無効化・期限切れ・今日の上限に達している場合は、行を更新せずに拒否する
--      (使えないリンクや上限に達したリンクに大量に呼ばれても、DBへの書き込みは起きない)
--   2. 使える見込みがある場合だけ UPDATE で呼び出し回数を数える。これにより
--      ・その共有の行ロックを取り、無効化・削除と同時に実行されても、どちらか一方の後に順番に処理される
--        (判定には、ロックを取った時点の最新の行を使う。無効化が先に確定していれば、この呼び出しは拒否される)
--      ・同時に呼ばれても回数を数え漏らさず、上限を超えて通ることがない
--   回数は、上限に達するまでは、その後に拒否される呼び出し(範囲外・権限なし)も含めて数える。
-- status: ok / invalid(不明なトークン) / revoked / expired / unavailable(機能利用権限なし) / rate_limited
create or replace function app_private.schedule_share_open(p_token text, out share public.schedule_shares, out status text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_hash text;
  v_limit constant integer := 5000;  -- 1つの共有につき、1日(日本時間)の呼び出し回数(閲覧・保存の合計。通常の使い方では届かない値)
begin
  -- トークンの形式(base64url 43文字)でなければ照合しない
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    status := 'invalid';
    return;
  end if;
  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');

  select * into share from public.schedule_shares s where s.token_hash = v_hash;
  if not found then
    share := null;
    status := 'invalid';
    return;
  end if;
  if share.revoked_at is not null then
    status := 'revoked';
    return;
  end if;
  if share.expires_at <= now() then
    status := 'expired';
    return;
  end if;
  if share.calls_on = v_today and share.calls_today >= v_limit then
    status := 'rate_limited';
    return;
  end if;

  update public.schedule_shares s
     set calls_today = case when s.calls_on = v_today then s.calls_today + 1 else 1 end,
         calls_on = v_today,
         last_used_at = now()
   where s.token_hash = v_hash
  returning s.* into share;
  if not found then
    share := null;   -- 読んだ後に削除された
    status := 'invalid';
    return;
  end if;
  if share.revoked_at is not null then
    status := 'revoked';
    return;
  end if;
  if share.expires_at <= now() then
    status := 'expired';
    return;
  end if;
  if share.calls_today > v_limit then
    status := 'rate_limited';
    return;
  end if;
  if not app_private.team_feature_active(share.team_id, 'schedule') then
    status := 'unavailable';
    return;
  end if;
  status := 'ok';
end;
$$;

-- 共有の対象の予定: そのチームの練習・シューティングで、開催日が共有期間内のもの。
-- 予定を選んだ共有は、そのうえで選んだ予定だけ(選んだ予定が後から共有期間外へ移された場合は対象外)
create or replace function app_private.schedule_share_games(p_share public.schedule_shares)
returns setof public.games
language sql stable security definer set search_path = '' as $$
  select g.* from public.games g
   where g.team_id = p_share.team_id
     and g.game_type in ('practice', 'shooting')
     and g.game_date between p_share.start_date and p_share.end_date
     and (p_share.event_ids is null or g.id = any(p_share.event_ids));
$$;

-- 予定の日時・場所の識別子(アプリの scheduleKey と同じ形式: 日付|開始HH:MM|終了HH:MM|場所)。
-- 場所の前後の空白は、アプリ(JavaScriptの trim)と同じく、全角スペースなどのUnicodeの空白も取り除く
create or replace function app_private.schedule_key_of(p_game public.games)
returns text
language sql immutable set search_path = '' as $$
  select p_game.game_date::text || '|' || coalesce(left(p_game.start_time::text, 5), '') || '|'
      || coalesce(left(p_game.end_time::text, 5), '') || '|'
      || regexp_replace(coalesce(p_game.location, ''),
           '^[[:space:]   -     　﻿]+|[[:space:]   -     　﻿]+$',
           '', 'g');
$$;

revoke all on function app_private.schedule_share_open(text) from public, anon, authenticated, service_role;
revoke all on function app_private.schedule_share_games(public.schedule_shares) from public, anon, authenticated, service_role;
revoke all on function app_private.schedule_key_of(public.games) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- メンバー用(アプリ内。authenticated)
-- ---------------------------------------------------------------------------

-- 共有リンクを発行する。平文のトークンはこの戻り値でだけ1回返す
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
  v_events uuid[];
  v_expires timestamptz;
  v_token text;
  v_id uuid;
begin
  -- メンバーであること・機能利用権限があること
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
  -- 予定を選んだ場合: そのチームの練習・シューティングで、開催日が共有期間内のものだけ(練習予定・出欠を共有するときだけ使う)
  if p_event_ids is not null and cardinality(p_event_ids) > 0 and v_kinds && array['events', 'attendance']::text[] then
    select array_agg(distinct e) into v_events from unnest(p_event_ids) e;
    if cardinality(v_events) > 100 or exists (
      select 1 from unnest(v_events) e
       where not exists (
         select 1 from public.games g
          where g.id = e and g.team_id = p_team_id and g.game_type in ('practice', 'shooting')
            and g.game_date between p_start and p_end
       )
    ) then
      raise exception '選んだ練習予定が共有する期間内にありません。期間か練習予定を選び直してください' using errcode = '22023';
    end if;
  end if;
  -- 有効期限: 対象期間の終了日か回答期限の遅い方の7日後の終わり(日本時間)
  v_expires := ((greatest(p_end, coalesce(p_deadline, p_end)) + 8)::timestamp at time zone 'Asia/Tokyo');
  if v_expires <= now() then
    raise exception 'リンクの有効期限がすでに過ぎる設定のため発行できません' using errcode = '22023';
  end if;
  if v_expires > now() + interval '120 days' then
    raise exception 'リンクの有効期限が発行から120日を超えるため発行できません。期間の終了日・回答期限を近くしてください' using errcode = '22023';
  end if;
  -- 発行数の上限(同じチームの発行は1件ずつ順番に処理し、同時に発行しても上限を超えない):
  --   有効なリンク100件まで / 無効化・期限切れを含めた全体300件まで(削除処理が動いていなくても行が増え続けない) / 24時間の発行50件まで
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
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, title, deadline, expires_at)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, p_start, p_end, v_events,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

-- 発行済みの共有の一覧(トークンは返さない)。機能利用権限が切れた後も、無効化・削除のためにメンバーは一覧できる
create or replace function public.list_schedule_shares(p_team_id uuid)
returns table (
  id uuid, kinds text[], start_date date, end_date date, event_ids uuid[], title text, deadline date,
  expires_at timestamptz, revoked_at timestamptz, created_at timestamptz, last_used_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.kinds, s.start_date, s.end_date, s.event_ids, s.title, s.deadline,
         s.expires_at, s.revoked_at, s.created_at, s.last_used_at
    from public.schedule_shares s
   where s.team_id = p_team_id and public.is_team_member(p_team_id)
   order by s.created_at desc
   limit 300;
$$;

-- 共有の無効化(revoke: すぐにリンクが使えなくなる)・削除(delete)。止める方向の操作のため、メンバーであることだけを確認する
create or replace function public.manage_schedule_share(p_share_id uuid, p_action text)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_team uuid;
begin
  select s.team_id into v_team from public.schedule_shares s where s.id = p_share_id;
  if v_team is null or not public.is_team_member(v_team) then
    raise exception 'この共有リンクは操作できません' using errcode = '42501';
  end if;
  if p_action = 'revoke' then
    update public.schedule_shares s set revoked_at = coalesce(s.revoked_at, now()) where s.id = p_share_id;
  elsif p_action = 'delete' then
    delete from public.schedule_shares s where s.id = p_share_id;
  else
    raise exception '不明な操作です' using errcode = '22023';
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- リンク用(ログインしない。anon・authenticated)
-- ---------------------------------------------------------------------------

-- 共有の内容を返す。p_player_id を指定したときだけ、その1人の回答を含める。
-- 使えないリンクのときは { status } だけを返す(不明なトークンはすべて invalid。チームの情報は返さない)
create or replace function public.get_shared_schedule(p_token text, p_player_id uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  v_writable boolean;
  v_result jsonb;
  v_player boolean := false;
begin
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  v_writable := s.kinds && array['availability', 'attendance']::text[];

  v_result := jsonb_build_object(
    'status', 'ok',
    -- 画面の表示に使う項目だけ(対象の予定の一覧・有効期限・呼び出し回数などは返さない)
    'share', jsonb_build_object(
      'id', s.id, 'team_id', s.team_id,
      'team_name', (select t.name from public.teams t where t.id = s.team_id),
      'kinds', to_jsonb(s.kinds), 'start_date', s.start_date, 'end_date', s.end_date,
      'title', s.title, 'deadline', s.deadline
    ),
    'events', case when s.kinds && array['events', 'attendance']::text[] then coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.id, 'game_type', g.game_type, 'opponent_name', g.opponent_name, 'game_date', g.game_date,
               'start_time', g.start_time, 'end_time', g.end_time, 'location', g.location
             ) order by g.game_date, g.start_time nulls last, g.id)
        from app_private.schedule_share_games(s) g
    ), '[]'::jsonb) else '[]'::jsonb end,
    -- メンバーの選択肢(入力を含む共有だけ)。写真・身長・スタッツなどは返さない
    'roster', case when v_writable then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'number', p.number, 'position', p.position)
                       order by p.sort_order, p.number nulls last, p.name)
        from public.players p
       where p.team_id = s.team_id and p.guest_game_id is null
    ), '[]'::jsonb) else '[]'::jsonb end
  );

  if v_writable and p_player_id is not null then
    select exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null)
      into v_player;
  end if;
  if v_player then
    v_result := v_result || jsonb_build_object('member', jsonb_build_object(
      'player_id', p_player_id,
      'availability', case when 'availability' = any(s.kinds) then coalesce((
        select jsonb_agg(jsonb_build_object('date', a.date, 'hour_mask', a.hour_mask) order by a.date)
          from public.player_availability a
         where a.player_id = p_player_id and a.team_id = s.team_id
           and a.date between s.start_date and s.end_date and a.hour_mask is not null
      ), '[]'::jsonb) else '[]'::jsonb end,
      'attendance', case when 'attendance' = any(s.kinds) then coalesce((
        select jsonb_agg(jsonb_build_object('game_id', pa.game_id, 'response', pa.response, 'schedule_key', pa.schedule_key))
          from public.practice_attendance pa
          join app_private.schedule_share_games(s) g on g.id = pa.game_id
         where pa.player_id = p_player_id and pa.response is not null
      ), '[]'::jsonb) else '[]'::jsonb end
    ));
  end if;
  return v_result;
end;
$$;

-- 参加可能時間の保存。p_changes: [{ "date": "YYYY-MM-DD", "hour_mask": 0〜16777215 または null(未入力に戻す) }](62日分まで)。
-- hour_mask のキーは必須(キーが無いものは不正なリクエストとして拒否し、null を明示した「取り消し」と区別する)。ほかのキーは受け付けない。
-- 戻り値: { status: ok / invalid / revoked / expired / unavailable / rate_limited / forbidden / out_of_scope / invalid_request, saved }
create or replace function public.save_shared_availability(p_token text, p_player_id uuid, p_changes jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  v_cutoff date := app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date);
  v_count integer;
begin
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  if not ('availability' = any(s.kinds))
     or not exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null) then
    return jsonb_build_object('status', 'forbidden');
  end if;
  -- (配列でない値に jsonb_array_length を使うと例外になるため、先に型だけを確かめる)
  if jsonb_typeof(p_changes) is distinct from 'array' then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  if jsonb_array_length(p_changes) not between 1 and 62 then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  -- 形式: 各要素は { date: "YYYY-MM-DD"(文字列), hour_mask: 整数 または null } のオブジェクトで、ほかのキーを持たない
  if exists (
    select 1 from jsonb_array_elements(p_changes) c
     where jsonb_typeof(c) <> 'object'
        or not (c ? 'date') or not (c ? 'hour_mask')
        or exists (select 1 from jsonb_object_keys(c) k where k not in ('date', 'hour_mask'))
        or jsonb_typeof(c->'date') <> 'string' or (c->>'date') !~ '^\d{4}-\d{2}-\d{2}$'
        or jsonb_typeof(c->'hour_mask') not in ('null', 'number')
        or (jsonb_typeof(c->'hour_mask') = 'number' and (c->>'hour_mask') !~ '^\d{1,8}$')
  ) then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  begin
    -- 範囲: 日付は共有期間内かつ保存期間の基準日以降、値は24時間分のビット
    if exists (
      select 1 from jsonb_array_elements(p_changes) c
       where (c->>'date')::date not between greatest(s.start_date, v_cutoff) and s.end_date
          or (jsonb_typeof(c->'hour_mask') = 'number' and (c->>'hour_mask')::integer > 16777215)
    ) then
      return jsonb_build_object('status', 'out_of_scope');
    end if;

    -- 同じ日付が複数あるときは後の値を使う
    insert into public.player_availability (team_id, player_id, date, hour_mask)
    select s.team_id, p_player_id, x.d, x.m
      from (
        select distinct on ((c.value->>'date')::date) (c.value->>'date')::date as d,
               case when jsonb_typeof(c.value->'hour_mask') = 'number' then (c.value->>'hour_mask')::integer end as m
          from jsonb_array_elements(p_changes) with ordinality as c(value, ord)
         order by (c.value->>'date')::date, c.ord desc
      ) x
    on conflict (player_id, date) do update set hour_mask = excluded.hour_mask
     where public.player_availability.team_id = excluded.team_id;
    get diagnostics v_count = row_count;
  exception when data_exception then
    -- 実在しない日付(2026-02-30 など)など、入力の形式の誤り。保存は取り消し、呼び出し回数は残す
    return jsonb_build_object('status', 'invalid_request');
  end;
  return jsonb_build_object('status', 'ok', 'saved', v_count);
end;
$$;

-- 出欠の保存。p_response: yes / maybe / no、null = 回答の取り消し。
-- p_schedule_key: 回答者が画面で見ていた予定の schedule_key。予定の行をロックし(同時に予定が変更されても、どちらか一方の後に
-- 処理される)、DBで作った現在の schedule_key と一致しなければ保存せずに stale を返す(画面は最新の予定を取り直して回答し直す)。
-- 戻り値は save_shared_availability と同じ形(加えて stale)
create or replace function public.save_shared_attendance(p_token text, p_game_id uuid, p_player_id uuid, p_response text, p_schedule_key text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  g public.games;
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
  -- 対象の予定(共有期間内・選んだ予定)を、更新されないようロックして読む(予定の変更が先に確定していれば、変更後の行を読む)
  select g2.* into g from public.games g2
   where g2.id = p_game_id and g2.team_id = s.team_id and g2.game_type in ('practice', 'shooting')
     and g2.game_date between s.start_date and s.end_date
     and (s.event_ids is null or g2.id = any(s.event_ids))
     for share;
  if g.id is null or g.game_date < v_cutoff then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  if p_schedule_key is distinct from app_private.schedule_key_of(g) then
    return jsonb_build_object('status', 'stale');
  end if;

  insert into public.practice_attendance (team_id, game_id, player_id, response, schedule_key)
  values (s.team_id, g.id, p_player_id, p_response, case when p_response is null then null else app_private.schedule_key_of(g) end)
  on conflict (game_id, player_id) do update set response = excluded.response, schedule_key = excluded.schedule_key
   where public.practice_attendance.team_id = excluded.team_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

-- 実行権限は明示する(Supabaseの既定では、新しい関数に PUBLIC・anon・authenticated・service_role の実行権限が付く)。
-- いったんすべて外し、必要なロールにだけ付ける。service_role(サーバー)はどれも使わない
revoke all on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) from public, anon, authenticated, service_role;
revoke all on function public.list_schedule_shares(uuid) from public, anon, authenticated, service_role;
revoke all on function public.manage_schedule_share(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.get_shared_schedule(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_shared_availability(text, uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.save_shared_attendance(text, uuid, uuid, text, text) from public, anon, authenticated, service_role;
-- メンバー用(アプリ内のログイン済みセッション)
grant execute on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) to authenticated;
grant execute on function public.list_schedule_shares(uuid) to authenticated;
grant execute on function public.manage_schedule_share(uuid, text) to authenticated;
-- リンク用(ログインしない anon。共有リンクを開いた端末にログイン済みのセッションがあっても使えるよう authenticated にも付ける)
grant execute on function public.get_shared_schedule(text, uuid) to anon, authenticated;
grant execute on function public.save_shared_availability(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.save_shared_attendance(text, uuid, uuid, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 保存期間: 038の日次の削除処理に、期限切れ・無効化から30日を過ぎた共有の削除を加える
-- (関数名・引数・戻り値の形は038と同じ。登録済みのpg_cronのジョブはそのまま新しい処理を実行する)
-- ---------------------------------------------------------------------------
alter table schedule_retention_runs add column if not exists shares_deleted integer not null default 0;

create or replace function app_private.purge_expired_schedule_data(
  p_today date default (now() at time zone 'Asia/Tokyo')::date,
  p_triggered_by text default 'cron'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cutoff date := app_private.schedule_retention_cutoff(p_today);
  -- 共有: 実行日(日本時間)の30日前の0時より前に期限切れ・無効化になったもの
  v_share_before timestamptz := ((p_today - 30)::timestamp at time zone 'Asia/Tokyo');
  v_availability integer := 0;
  v_attendance integer := 0;
  v_shares integer := 0;
  v_state text;
  v_message text;
begin
  begin
    delete from public.practice_attendance pa
     using public.games g
     where g.id = pa.game_id and g.game_date < v_cutoff;
    get diagnostics v_attendance = row_count;

    delete from public.player_availability a where a.date < v_cutoff;
    get diagnostics v_availability = row_count;

    delete from public.schedule_shares s
     where s.expires_at < v_share_before or s.revoked_at < v_share_before;
    get diagnostics v_shares = row_count;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    insert into public.schedule_retention_runs(run_date, cutoff_date, status, error_code, error_message, triggered_by)
    values (p_today, v_cutoff, 'error', v_state, left(v_message, 500), left(p_triggered_by, 40));
    return jsonb_build_object('status', 'error', 'cutoff_date', v_cutoff, 'error_code', v_state);
  end;

  insert into public.schedule_retention_runs(run_date, cutoff_date, availability_deleted, attendance_deleted, shares_deleted, status, triggered_by)
  values (p_today, v_cutoff, v_availability, v_attendance, v_shares, 'ok', left(p_triggered_by, 40));
  return jsonb_build_object('status', 'ok', 'cutoff_date', v_cutoff, 'availability_deleted', v_availability,
                            'attendance_deleted', v_attendance, 'shares_deleted', v_shares);
end;
$$;

-- 削除処理は運営者(SQL Editor・pg_cron。どちらも関数の所有者の権限で動く)だけが実行する。
-- 038では PUBLIC・anon・authenticated から外している。039では service_role からも明示的に外す
revoke all on function app_private.purge_expired_schedule_data(date, text) from public, anon, authenticated, service_role;

commit;
