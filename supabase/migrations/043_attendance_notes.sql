-- 043: 出欠の回答に付けるメモ(練習・大会ごと、選手ごと)
--
-- 前提: 041 を適用済みであること。036〜042 は変更しない(041 の関数は同じシグネチャのまま置き換える)。
--
-- 1. メモの保存方式(新しいテーブルは作らない)
--   既存の event_attendance に note(text、null = 未設定)を追加する。1行 = 1つの予定 × 1人の選手 のため、
--   メモも練習・大会ごと、選手ごとに1件になる(同じ選手でも予定ごとに別のメモ)。
--   ・上限 300文字(CHECK 制約 event_attendance_note_length)。前後の空白(全角・Unicodeの空白を含む)はトリガーで除き、
--     空文字・空白だけは null(未設定)にする
--   ・メモを付けられるのは練習・大会だけ(CHECK 制約 event_attendance_note_kind。公式戦の個別の試合には付けない)
--   ・出欠の回答がなくても(未回答・回答の解除後も)メモだけを残せる
--   ・HTMLとしては扱わない(アプリはテキストとして表示する)
--
-- 2. 出欠とメモの整合性(トリガー app_private.event_attendance_validate を置き換える)
--   ・回答・schedule_key が変わる保存は、これまでどおり予定の最新の日時・場所と照合する(schedule_stale)・保存期間を確認する
--   ・メモだけを変える保存(回答・schedule_key が変わらない)は照合しない。日時・場所の変更で「再確認待ち」になっている回答は、
--     メモを変えても再確認待ちのまま(回答の schedule_key を書き換えないため、確定済みにはならない)
--   ・保存期間(開催日から1年)を過ぎた予定には、新しいメモを付けられない(削除はできる)
--   ・チーム・選手(ゲストは不可)・予定の確認は 041 と同じ
--   ・メモを入力しない既存のアプリ(note を送らない)からの出欠の保存では、note は変わらない
--     (PostgREST の upsert は送った列だけを更新する。共有リンクの save_shared_attendance も note を更新しない)
--
-- 3. 権限
--   ・event_attendance の RLS・テーブルの権限は変更しない。メモも出欠と同じく
--     「メンバー + 通常選手 + そのチームの予定 + スケジュール調整(プロ版)の利用権限」でだけ読み書きできる。
--     利用権限のないチームでは、メモも読めない・書けない(RESTRICTIVE ポリシー schedule feature required)
--   ・スケジュール共有リンク:
--     - get_shared_schedule(同じシグネチャで置き換え): 選んだ選手1人分の出欠に、その選手のメモだけを加える
--       (ほかの選手のメモ・チーム全体のメモは返さない)。share に event_scope と notes = true を加える(旧リンクの案内用)
--     - save_shared_attendance_note(新規): 選んだ選手1人分のメモの保存。トークンの検証・有効期限・無効化・呼び出し回数の上限・
--       プロ版の利用権限(schedule_share_open)、出欠回答を含むリンクであること、リンクの対象の予定(公開範囲。event_scope 1・2 の
--       リンクは大会を含まない)であること、保存期間を、出欠の保存と同じく確認する
--     - 共有リンクの緊急停止: 新しい関数は、出欠の保存(save_shared_attendance)を anon が実行できないとき(039 の緊急停止中)は
--       何も保存しない。適用時に共有リンクが緊急停止中なら、新しい関数にも実行権限を付けない(停止の状態を変えない)
--   ・メモの保存の停止・再開(緊急対応): 共有リンクの停止・再開とは別の状態として、app_private.attendance_note_switch
--     (1行だけの設定)の saving_enabled で管理する。停止中は、トリガーがメモの登録・変更・削除を拒否し(アプリ・共有リンク・
--     旧クライアントのどの経路からも)、共有リンクのメモの保存は 'unavailable' を返す。共有リンクを停止・再開しても
--     この設定は変わらないため、メモの保存は止めたままになる(逆に、メモの保存を再開しても共有リンクの停止は解除されない)。
--     停止・再開は supabase/ops/043_disable_notes.sql / 043_enable_notes.sql だけで行う。
--     アプリは get_attendance_note_status()(authenticated だけ。停止の状態だけを返す)・共有画面は get_shared_schedule の
--     share.notes で停止中かを知り、停止中は新しいメモの入力欄を出さない(設定のテーブルは公開しない)
--     停止中は、メモのある出欠の行をアプリ・共有リンクから直接削除することもできない(トリガー trg_event_attendance_note_delete_guard。
--     予定・選手・チームの削除に伴う連鎖削除・保存期間の削除処理・運営者の操作は止めない)
--   ・既存の共有リンクのメモ: 043 の適用前に発行したリンクではメモを取得・保存しない(schedule_shares.notes_allowed = false)。
--     043 の適用後に発行したリンクだけがメモに対応する。既存のリンクの公開範囲(練習・公式戦・大会・出欠・参加可能時間)は変えない
--   ・保存期間: メモは出欠の行と一緒に、開催日から1年で削除の対象になる(既存の削除処理のまま。自動削除は開始しない)
--   ・予定の削除: 出欠の行と一緒にメモも削除される(既存の外部キーの ON DELETE CASCADE)
--
-- 後方互換性
--   ・追加の列は null 可・既定値なし。既存の行・主キー・列は変わらない
--   ・既存の関数のシグネチャは変えない(重複定義を作らない)。PostgREST の関数の解決・実行権限はそのまま
--
-- 安全のための確認(どれかが想定と違えば、何も変更せずに中断する)
--   ・041 が適用済みで、043 がまだ適用されていない(note 列・新しい関数がない)
--   ・置き換える関数が 041 の定義で存在し、出欠の RLS が 040/041 のまま
-- ロック: 出欠のテーブル(event_attendance)だけを最初に取得する。5秒以内に取れなければ中断する(何も変更されない)
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'tournament_id')
     or to_regprocedure('app_private.tournament_key(public.tournaments)') is null then
    raise exception '先に 041_tournament_schedule_attendance.sql を適用してください';
  end if;
end;
$$;

lock table public.event_attendance in access exclusive mode;

do $$
declare
  v_missing text;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note')
     or to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is not null
     or to_regclass('app_private.attendance_note_switch') is not null
     or to_regprocedure('public.get_attendance_note_status()') is not null
     or exists (select 1 from pg_constraint where conname in ('event_attendance_note_length', 'event_attendance_note_kind')) then
    raise exception '043 はすでに適用されているか、043 の一部が残っています。適用状況の確認SQL(043_applied_status.sql)で状態を確かめてください';
  end if;
  select string_agg(f, ', ') into v_missing
    from unnest(array[
      'app_private.event_attendance_validate()',
      'app_private.schedule_share_open(text)',
      'app_private.schedule_share_events(public.schedule_shares)',
      'app_private.schedule_retention_cutoff(date)',
      'public.get_shared_schedule(text, uuid)',
      'public.save_shared_attendance(text, uuid, uuid, text, text)'
    ]) f
   where to_regprocedure(f) is null;
  if v_missing is not null then
    raise exception '041 の関数が見つかりません(%)。041 の適用状況を確かめてください', v_missing;
  end if;
  if pg_get_functiondef('app_private.event_attendance_validate()'::regprocedure) not like '%tournament_key%' then
    raise exception 'event_attendance_validate が 041 の定義ではないため中断します';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'event_attendance'
                  and policyname = 'schedule feature required' and permissive = 'RESTRICTIVE') then
    raise exception '出欠の RLS(schedule feature required)が 041 のままではないため中断します';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'notes_allowed')
     or exists (select 1 from pg_trigger where tgrelid = 'public.event_attendance'::regclass and tgname = 'trg_event_attendance_note_delete_guard') then
    raise exception '043 の一部が残っています。適用状況の確認SQL(043_applied_status.sql)で状態を確かめてください';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.event_attendance'::regclass and tgname = 'trg_event_attendance_validate' and not tgisinternal) then
    raise exception '出欠のトリガー(trg_event_attendance_validate)が見つからないため中断します';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. メモの列
-- ---------------------------------------------------------------------------
alter table public.event_attendance add column note text;
alter table public.event_attendance add constraint event_attendance_note_length
  check (note is null or char_length(note) between 1 and 300);
alter table public.event_attendance add constraint event_attendance_note_kind
  check (note is null or event_kind in ('practice', 'tournament'));

-- メモの保存の停止・再開の設定(1行だけ。共有リンクの停止・再開とは独立)。
-- アプリ・共有リンクの関数からは直接読み書きできない(app_private。SECURITY DEFINER の関数・トリガーだけが読む)
create table app_private.attendance_note_switch (
  id boolean primary key default true check (id),
  saving_enabled boolean not null default true,
  changed_at timestamptz not null default now()
);
insert into app_private.attendance_note_switch (id, saving_enabled) values (true, true);
revoke all on table app_private.attendance_note_switch from public, anon, authenticated;

-- メモを保存できる状態か(設定の行がなければ停止として扱う)
create or replace function app_private.attendance_note_saving_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select saving_enabled from app_private.attendance_note_switch where id), false)
$$;
revoke all on function app_private.attendance_note_saving_enabled() from public, anon, authenticated;

-- 画面表示用: メモを保存できるか(メモの保存の停止中は false)。ログインしたメンバーのアプリが、既存の機能利用権限の取得
-- (get_team_entitlements と同じタイミング)で一緒に読み、停止中は新しいメモの入力欄を出さない。設定のテーブルは公開しない。
-- 停止の状態(true / false)だけを返し、チーム・選手・メモのデータは返さない。保存の拒否はこの関数ではなくトリガーで行う
create or replace function public.get_attendance_note_status()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('saving_enabled', app_private.attendance_note_saving_enabled())
$$;
revoke all on function public.get_attendance_note_status() from public, anon, authenticated, service_role;
grant execute on function public.get_attendance_note_status() to authenticated;

-- 共有リンクごとのメモの公開の可否。043 の適用前に発行した既存のリンクは false(メモを取得・保存できない)、
-- 043 の適用後に発行するリンクは true(列の既定値。create_schedule_share は変更しない = 列を指定しないため既定値になる)。
-- 選手の選択は本人確認ではないため、既存のリンクに新しい情報(メモ)を自動で公開しない。既存のリンクの練習・公式戦・大会・
-- 出欠回答・参加可能時間の公開範囲(kinds・event_scope・期間・対象の予定)は変えない
alter table public.schedule_shares add column notes_allowed boolean not null default false;
alter table public.schedule_shares alter column notes_allowed set default true;

-- ---------------------------------------------------------------------------
-- 2. 出欠の行の整合性(041 の関数にメモの扱いを加える。トリガー・シグネチャ・権限は同じ)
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
    new.note := regexp_replace(new.note, '^[[:space:]   -     　﻿]+|[[:space:]   -     　﻿]+$', '', 'g');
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
revoke all on function app_private.event_attendance_validate() from public, anon, authenticated, service_role;

-- メモの保存の停止中に、メモのある出欠の行をアプリ・共有リンク(anon・authenticated)から直接削除させない
-- (行の削除でメモが消えるのを防ぐ)。次の削除は止めない:
--   ・メモのない出欠の行の削除
--   ・予定・選手・チームの削除に伴う外部キーの連鎖削除(ON DELETE CASCADE。参照整合性の処理はトリガーの中から実行されるため
--     pg_trigger_depth() が 2 以上になる)
--   ・保存期間を過ぎたデータの削除処理(purge_expired_schedule_data。SECURITY DEFINER の関数・pg_cron の中で実行される)
--   ・運営者が SQL Editor(postgres・service_role)で行う削除・043 の切り戻し
-- 出欠の回答の解除は、これまでどおり response = null の保存で行う(行は削除しない)。
-- 実行するロールは SET ROLE で切り替わる設定 role で判定する(PostgREST は anon・authenticated に SET ROLE する)
create or replace function app_private.event_attendance_note_delete_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.note is not null
     and pg_trigger_depth() < 2
     and coalesce(current_setting('role', true), '') in ('anon', 'authenticated')
     and not app_private.attendance_note_saving_enabled() then
    raise exception 'attendance_note_disabled' using errcode = '42501', hint = 'メモの保存を停止しているため、メモのある出欠は削除できません';
  end if;
  return old;
end;
$$;
revoke all on function app_private.event_attendance_note_delete_guard() from public, anon, authenticated, service_role;
create trigger trg_event_attendance_note_delete_guard
  before delete on public.event_attendance
  for each row execute function app_private.event_attendance_note_delete_guard();

-- ---------------------------------------------------------------------------
-- 3. スケジュール共有リンク
-- ---------------------------------------------------------------------------
-- 共有の内容(041 の関数を同じシグネチャ・実行権限のまま置き換える)。
-- 041 からの変更: share に event_scope・notes_supported・notes・is_test_team を加える。
-- メモ(選んだ選手の分だけ)は、043 の適用後に発行したリンク(schedule_shares.notes_allowed)でだけ返す / 選んだ選手の出欠に note を加え、メモだけの行(回答なし)も返す。
-- メモを返すのは選んだ選手1人分だけ(p_player_id)。ほかの選手の回答・メモは返さない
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
      'title', s.title, 'deadline', s.deadline,
      'event_scope', s.event_scope,
      -- メモ: 043 の適用後に発行したリンク(notes_allowed)で、出欠回答を含むものだけ。
      -- notes = メモを保存できるか(リンクが対応 かつ メモの保存が停止中でない かつ メモの保存の関数を実行できる = 共有リンクの
      -- 停止・039 の手順での再開などで実行権限が戻っていない場合は false。入力欄を出す条件と、保存できる条件を一致させる)
      'notes_supported', s.notes_allowed and 'attendance' = any(s.kinds),
      'notes', s.notes_allowed and 'attendance' = any(s.kinds)
               and app_private.attendance_note_saving_enabled()
               and has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute'),
      -- 開発・テスト専用チームか(Previewのアプリが、テスト専用チーム以外の共有リンクを閲覧のみにするために使う。
      -- DB側の認可(トークン・RLS)とは別。本番のアプリでは使わない)
      'is_test_team', coalesce((select a.is_test_team from public.team_attributes a where a.team_id = s.team_id), false)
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
        select jsonb_agg(jsonb_build_object('game_id', ea.event_id, 'kind', ea.event_kind, 'response', ea.response,
                                            'schedule_key', ea.schedule_key, 'note', case when s.notes_allowed then ea.note end))
          from public.event_attendance ea
          join app_private.schedule_share_events(s) x on x.kind = ea.event_kind and x.id = ea.event_id
         where ea.player_id = p_player_id and ea.team_id = s.team_id
           and (ea.response is not null or (s.notes_allowed and ea.note is not null))
      ), '[]'::jsonb) else '[]'::jsonb end
    ));
  end if;
  return v_result;
end;
$$;

-- メモの保存(共有リンク。選んだ選手1人分)。p_note が null・空白だけならメモを消す。回答(response・schedule_key)は変えない
create or replace function public.save_shared_attendance_note(p_token text, p_game_id uuid, p_player_id uuid, p_note text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  x record;
  v_date date;
  v_cutoff date := app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date);
begin
  -- 共有リンクの緊急停止(039_disable_share_links.sql)中は保存しない(出欠の保存の実行権限で判定する)
  if not has_function_privilege('anon', 'public.save_shared_attendance(text, uuid, uuid, text, text)', 'execute') then
    return jsonb_build_object('status', 'unavailable');
  end if;
  -- メモの保存の停止中(043_disable_notes.sql)は保存しない(共有リンクの停止・再開とは別の設定)
  if not app_private.attendance_note_saving_enabled() then
    return jsonb_build_object('status', 'unavailable');
  end if;
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  -- 043 の適用前に発行したリンクでは、メモを保存しない(取得もしない)
  if not s.notes_allowed or not ('attendance' = any(s.kinds))
     or not exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null) then
    return jsonb_build_object('status', 'forbidden');
  end if;
  if p_note is not null and char_length(p_note) > 300 then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  select * into x from app_private.schedule_share_events(s) e where e.id = p_game_id;
  if x.id is null or x.event_date < v_cutoff or x.kind not in ('practice', 'tournament') then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  -- 予定の行をロックし(save_shared_attendance と同じ方式・同じ順序: 予定の行 → event_attendance)、ロック後の最新の
  -- 開催日・チーム・共有期間・保存期間で確かめ直す。共有の対象の確認とメモの保存の間に、予定の日付が共有期間の外へ
  -- 変更された場合は保存しない(同時に変更されても、どちらか一方の後に処理される)。
  -- メモだけの保存のため、schedule_key は照合しない(日時・場所の変更だけを理由に拒否しない。回答は再確認待ちのまま)
  v_date := null;
  if x.kind = 'practice' then
    select ps.session_date into v_date from public.practice_sessions ps
     where ps.id = x.id and ps.team_id = s.team_id and ps.session_date between s.start_date and s.end_date for share;
  else
    select t.game_date into v_date from public.tournaments t
     where t.id = x.id and t.team_id = s.team_id and t.game_date between s.start_date and s.end_date for share;
  end if;
  if v_date is null or v_date < v_cutoff then
    return jsonb_build_object('status', 'out_of_scope');
  end if;

  insert into public.event_attendance (team_id, event_kind, event_id, player_id, note)
  values (s.team_id, x.kind, x.id, p_player_id, p_note)
  on conflict (event_kind, event_id, player_id) do update set note = excluded.note
   where public.event_attendance.team_id = excluded.team_id;
  return jsonb_build_object('status', 'ok');
end;
$$;
revoke all on function public.save_shared_attendance_note(text, uuid, uuid, text) from public, anon, authenticated, service_role;
-- 共有リンクが稼働中(緊急停止中でない)ときだけ、出欠の保存と同じく anon・authenticated に実行権限を付ける
do $$
begin
  if has_function_privilege('anon', 'public.save_shared_attendance(text, uuid, uuid, text, text)', 'execute') then
    grant execute on function public.save_shared_attendance_note(text, uuid, uuid, text) to anon, authenticated;
  end if;
end;
$$;

-- PostgREST のスキーマキャッシュを更新する(追加した列・関数をすぐに使えるようにする)
notify pgrst, 'reload schema';

commit;
