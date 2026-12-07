-- 043_attendance_notes.sql の完全な切り戻し(データの削除を伴う。043 の適用前 = 041 の状態に戻す)
--
-- ※ 通常の障害対応では、このSQLではなく「緊急対応(データを保持)」の手順を使う(supabase/ops/043_緊急対応手順.txt)。
--    043 を適用したまま、メモの保存の停止(043_disable_notes.sql)・アプリの切り戻しで対応でき、旧バージョンのアプリもそのまま動く。
--
-- 失われるデータ(実行前に 043_rollback_counts.sql で件数を確認する):
--   ・出欠のメモ(event_attendance.note)… 列ごと削除する
--   ・メモだけの行(回答がなく、メモだけがある出欠の行)… 行を削除する(041 の画面・関数は回答のない行を表示しないため、残しても使われない)
-- 新しいデータの削除の防止:
--   メモが1件でもある場合は、既定では何も変更せずに中断する。
--   削除を承認する場合だけ、下の v_approve を 'DELETE-043-NOTES' に書き換えて実行する(承認なしにメモを削除しない)
-- 変わらないもの: 出欠の回答(response・schedule_key)、予定・選手・スタッツ、共有リンクの設定と公開範囲
-- 関数:
--   ・app_private.event_attendance_validate / public.get_shared_schedule は 041 の定義に戻す(シグネチャ・実行権限は同じ。
--     共有リンクの緊急停止中の状態も変わらない)
--   ・public.save_shared_attendance_note は削除する
--   ・メモの保存の停止・再開の設定(app_private.attendance_note_switch・attendance_note_saving_enabled・get_attendance_note_status)、
--     停止中の削除の防止(trg_event_attendance_note_delete_guard)、共有リンクのメモの公開の可否(schedule_shares.notes_allowed)は削除する
--   ・変更した権限は 041 の状態に戻す(event_attendance の authenticated のテーブル単位の挿入・更新・削除。RLS のポリシーは 043 で変更していない)
--   ・メモの保存の停止(043_disable_notes.sql)で付けた列単位の権限が残っていれば、041 と同じテーブル単位の権限に戻す
-- ロック: 出欠のテーブルだけを最初に取得する(043 の適用SQLと同じ)。5秒以内に取れなければ中断する(何も変更されない)
-- 全体を1つのトランザクションで実行する。再適用は 043_attendance_notes.sql をそのまま実行する

begin;

set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note') then
    raise exception '043 が適用されていない(または一部だけの)状態のため中断します。適用状況の確認SQL(043_applied_status.sql)で状態を確かめてください';
  end if;
end;
$$;

lock table public.event_attendance in access exclusive mode;

do $$
declare
  v_approve text := 'NO';   -- ← 削除を承認する場合だけ 'DELETE-043-NOTES' に書き換える
  v_notes bigint;
  v_note_only bigint;
begin
  select count(*) into v_notes from public.event_attendance where note is not null;
  select count(*) into v_note_only from public.event_attendance where note is not null and response is null;
  raise notice 'メモのある出欠: % 件(うち回答のないメモだけの行: % 件)', v_notes, v_note_only;
  if v_notes > 0 and v_approve <> 'DELETE-043-NOTES' then
    raise exception '043 のメモがあるため中断しました(何も変更していません)。メモ % 件(うちメモだけの行 % 件)。削除する場合は v_approve を承認の値に書き換えてください',
      v_notes, v_note_only;
  end if;
end;
$$;

drop function if exists public.save_shared_attendance_note(text, uuid, uuid, text);

-- メモの保存の停止中の削除の防止(043 で追加したトリガー)を外す(メモだけの行の削除の前に外す)
drop trigger if exists trg_event_attendance_note_delete_guard on public.event_attendance;
drop function if exists app_private.event_attendance_note_delete_guard();

-- メモだけの行(回答なし)を削除し、列・制約を外す
delete from public.event_attendance where response is null and note is not null;
alter table public.event_attendance drop constraint if exists event_attendance_note_kind;
alter table public.event_attendance drop constraint if exists event_attendance_note_length;
alter table public.event_attendance drop column note;
-- 共有リンクごとのメモの公開の可否(043 で追加)。リンクの公開範囲(kinds・event_scope・期間・対象)は変わらない
alter table public.schedule_shares drop column if exists notes_allowed;

-- 列単位の権限(043_disable_notes.sql)が残っていれば外し、041 と同じテーブル単位の権限に戻す
revoke insert, update on table public.event_attendance from authenticated;
grant insert, update on table public.event_attendance to authenticated;

-- 041 の定義に戻す
create or replace function app_private.event_attendance_validate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_date date;
begin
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
  if new.response is null then
    new.schedule_key := null;
  else
    if v_date < app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date) then
      raise exception 'schedule_expired' using errcode = '22023', hint = '保存期間を過ぎた予定には回答できません';
    end if;
    if new.schedule_key is distinct from v_key then
      raise exception 'schedule_stale' using errcode = '40001', hint = '予定の日時・場所が変更されています';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function app_private.event_attendance_validate() from public, anon, authenticated, service_role;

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
    'share', jsonb_build_object(
      'id', s.id, 'team_id', s.team_id,
      'team_name', (select t.name from public.teams t where t.id = s.team_id),
      'kinds', to_jsonb(s.kinds), 'start_date', s.start_date, 'end_date', s.end_date,
      'title', s.title, 'deadline', s.deadline
    ),
    'events', case when s.kinds && array['events', 'attendance']::text[] then coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'kind', x.kind, 'game_type', x.kind,
               'opponent_name', case when x.kind = 'tournament' then null else x.opponent_name end,
               'name', case when x.kind = 'tournament' then x.opponent_name end,
               'game_date', x.event_date,
               'start_time', x.start_time, 'end_time', x.end_time, 'location', x.location
             ) order by x.event_date, x.start_time nulls last, x.kind, x.id)
        from app_private.schedule_share_events(s) x
    ), '[]'::jsonb) else '[]'::jsonb end,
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
        select jsonb_agg(jsonb_build_object('game_id', ea.event_id, 'kind', ea.event_kind, 'response', ea.response, 'schedule_key', ea.schedule_key))
          from public.event_attendance ea
          join app_private.schedule_share_events(s) x on x.kind = ea.event_kind and x.id = ea.event_id
         where ea.player_id = p_player_id and ea.team_id = s.team_id and ea.response is not null
      ), '[]'::jsonb) else '[]'::jsonb end
    ));
  end if;
  return v_result;
end;
$$;

-- メモの保存の停止・再開の設定(043 で追加)を削除する(関数を 041 の定義に戻した後。041 の関数はこれらを使わない)
drop function if exists public.get_attendance_note_status();
drop function if exists app_private.attendance_note_saving_enabled();
drop table if exists app_private.attendance_note_switch;

notify pgrst, 'reload schema';

commit;
