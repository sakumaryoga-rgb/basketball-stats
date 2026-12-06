-- 040_practice_sessions.sql のロールバック(SQL Editorで手動実行する。データは削除しない)
--
-- 練習(親)の自動の割り当て(トリガー)を止め、スケジュール共有リンクの関数・保存期間の関数を039(件数確認は038)の定義に戻す。
-- 次のものは削除せずに残す(ロールバックによるデータの消失を防ぐため。039以前のアプリはこれらを参照しないため、残っていても動作に影響しない):
--   ・practice_sessions(練習。040以降に作成した、スクリメージ・シューティングのない練習予定を含む)
--   ・games.practice_session_id(各スクリメージ・シューティングがどの練習に属していたか)
--   ・practice_session_attendance(040以降に練習単位で回答された出欠)
--   ・practice_attendance(元の出欠。040でも変更していない)
-- 040を適用し直すと、残っている練習・出欠をそのまま使って再開できる(移行の処理は何度実行しても重複しない)。
-- これらも完全に取り除く場合は、バックアップを取ったうえで 040_practice_sessions_drop_objects.sql を実行する(元に戻せない)。
--
-- 注意: 040以降に発行した共有リンクの予定の指定(練習のID)は、039の関数では一致しないため、そのリンクでは予定が表示されなくなる。

begin;

set local lock_timeout = '5s';

-- 1. 練習の自動の割り当て・開催日の同期を止める
drop trigger if exists trg_games_practice_session on games;
drop trigger if exists trg_practice_session_date_sync on practice_sessions;

-- 2. スケジュール共有リンクの関数を039の定義に戻す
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

revoke all on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) from public, anon, authenticated, service_role;
revoke all on function public.get_shared_schedule(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_shared_attendance(text, uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) to authenticated;
grant execute on function public.get_shared_schedule(text, uuid) to anon, authenticated;
grant execute on function public.save_shared_attendance(text, uuid, uuid, text, text) to anon, authenticated;

-- 3. 保存期間の関数を戻す(削除処理は039、件数確認は038の定義)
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

revoke all on function app_private.purge_expired_schedule_data(date, text) from public, anon, authenticated, service_role;

create or replace function app_private.count_expired_schedule_data(p_today date default (now() at time zone 'Asia/Tokyo')::date)
returns table (cutoff_date date, availability_rows bigint, attendance_rows bigint)
language sql stable security definer set search_path = '' as $$
  select app_private.schedule_retention_cutoff(p_today),
         (select count(*) from public.player_availability a where a.date < app_private.schedule_retention_cutoff(p_today)),
         (select count(*) from public.practice_attendance pa join public.games g on g.id = pa.game_id
           where g.game_date < app_private.schedule_retention_cutoff(p_today));
$$;

revoke all on function app_private.count_expired_schedule_data(date) from public, anon, authenticated;

commit;
