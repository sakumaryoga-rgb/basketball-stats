-- ローカル検証専用(本番DBでは実行しない)。生成: tests/db/repair_041/gen_repair_041.py
-- Migration 036〜045 を適用したローカルDBを、2026-12-08 に報告された本番の構成不整合と同じ状態にする。
--   ・schedule_share_events・create_schedule_share・save_shared_attendance を 040 の定義に戻す(原本どおり)
--   ・schedule_shares.tournament_ids を外し、event_scope の CHECK を (1, 2)・既定値を 2 にする
--   ・tournament_key(041)・event_attendance_validate(043 の最新版)を、U+2028・U+2029 を取り除いた本体にする
-- 前提: 041 以降に発行した共有リンク(event_scope = 3)がない
begin;
do $$ begin
  if exists (select 1 from public.schedule_shares where event_scope = 3) then raise exception 'event_scope = 3 のリンクがあるため再現できません'; end if;
end $$;
create or replace function app_private.schedule_share_events(p_share public.schedule_shares)
returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text)
language sql stable security definer set search_path = '' as $$
  select 'practice', s.id, s.session_date, s.start_time, s.end_time, s.location, null::text, app_private.practice_session_key(s)
    from public.practice_sessions s
   where p_share.event_scope = 2
     and s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null) or s.id = any(coalesce(p_share.event_ids, '{}')))
  union all
  select 'official', g.id, g.game_date, g.start_time, g.end_time, g.location, g.opponent_name, app_private.schedule_key_of(g)
    from public.games g
   where p_share.event_scope = 2
     and g.team_id = p_share.team_id
     and g.game_type = 'official'
     and g.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null) or g.id = any(coalesce(p_share.official_game_ids, '{}')));
$$;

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
  -- 予定を選んだ場合: そのチームの練習・公式戦で、開催日が共有期間内のものだけ
  if p_event_ids is not null and cardinality(p_event_ids) > 0 and v_kinds && array['events', 'attendance']::text[] then
    select array_agg(distinct e) into v_selected from unnest(p_event_ids) e;
    select array_agg(s.id) into v_sessions from public.practice_sessions s
     where s.id = any(v_selected) and s.team_id = p_team_id and s.session_date between p_start and p_end;
    select array_agg(g.id) into v_games from public.games g
     where g.id = any(v_selected) and g.team_id = p_team_id and g.game_type = 'official' and g.game_date between p_start and p_end;
    if cardinality(v_selected) > 100 or coalesce(cardinality(v_sessions), 0) + coalesce(cardinality(v_games), 0) <> cardinality(v_selected) then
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
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, p_start, p_end,
          v_sessions, v_games, 2,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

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

alter table public.schedule_shares drop column tournament_ids;
alter table public.schedule_shares drop constraint schedule_shares_event_scope_check;
alter table public.schedule_shares add constraint schedule_shares_event_scope_check check (event_scope in (1, 2));
alter table public.schedule_shares alter column event_scope set default 2;

create or replace function app_private.tournament_key(p_tournament public.tournaments)
returns text
language sql immutable set search_path = '' as $$
  select p_tournament.game_date::text || '|' || coalesce(left(p_tournament.start_time::text, 5), '') || '|'
      || coalesce(left(p_tournament.end_time::text, 5), '') || '|'
      || regexp_replace(coalesce(p_tournament.location, ''),
           '^[[:space:]   -   　﻿]+|[[:space:]   -   　﻿]+$',
           '', 'g');
$$;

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
    new.note := regexp_replace(new.note, '^[[:space:]   -   　﻿]+|[[:space:]   -   　﻿]+$', '', 'g');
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
commit;
