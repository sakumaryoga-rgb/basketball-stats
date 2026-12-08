#!/usr/bin/env python3
# 041 構成不整合の修復SQL(supabase/ops/repair_041/)と、ローカル検証用の「本番と同じ不整合」の再現SQLを生成する。
# 関数の定義は Migration 040・041・043 の原本から1文字も変えずに取り出す(tournament_key・event_attendance_validate の
# 正規表現の Unicode の空白文字だけを \uXXXX の正規表現エスケープに置き換える)。Migration の原本は変更しない。
#   python3 tests/db/repair_041/gen_repair_041.py          … 生成
#   python3 tests/db/repair_041/gen_repair_041.py --check  … 生成済みのファイルと一致するか(差分があれば終了コード1)
import hashlib, os, re, sys, unicodedata

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
MIG = os.path.join(REPO, 'supabase', 'migrations')
OUT_OPS = os.path.join(REPO, 'supabase', 'ops', 'repair_041')
OUT_TEST = os.path.join(REPO, 'tests', 'db', 'repair_041')

def read(name):
    with open(os.path.join(MIG, name), encoding='utf-8', newline='') as f:
        return f.read()

M040, M041, M043 = read('040_practice_sessions.sql'), read('041_tournament_schedule_attendance.sql'), read('043_attendance_notes.sql')

def stmt(src, qname):
    """create or replace function <qname>( ... $$; の文全体(最後の定義)"""
    found = [m for m in re.finditer(r'create or replace function ' + re.escape(qname) + r'\s*\(.*?\bas \$\$.*?\$\$;', src, re.S)]
    if not found:
        raise SystemExit(f'not found: {qname}')
    return found[-1].group(0)

def body(statement):
    return re.search(r'\bas \$\$(.*)\$\$;$', statement, re.S).group(1)

md5 = lambda s: hashlib.md5(s.encode('utf-8')).hexdigest()
U = '                 　﻿'
def is_odd(c):
    cat = unicodedata.category(c)
    return (ord(c) > 127 and (cat.startswith('Z') or cat in ('Cf', 'Cc', 'Co', 'Cn'))) or (ord(c) < 32 and c not in '\n') or c == '\x7f'
def escape_ws(s):
    # 正規表現のブラケットの中の Unicode の空白文字を、正規表現のエスケープ \uXXXX(ASCII の文字だけ)に置き換える
    return ''.join('\\u%04x' % ord(c) if is_odd(c) else c for c in s)
def strip_ls(s):
    return s.replace(' ', '').replace(' ', '')

# 正規表現の原本(Migration 040・041・043 と同じ)
RAW_RE = '^[[:space:]   -     　﻿]+|[[:space:]   -     　﻿]+$'
assert RAW_RE in M041 and RAW_RE in M043 and RAW_RE in M040
ESC_RE = escape_ws(RAW_RE)
ESC_RE_STRIPPED = escape_ws(strip_ls(RAW_RE))

S = {}
S['tk_041'] = stmt(M041, 'app_private.tournament_key')
S['val_043'] = stmt(M043, 'app_private.event_attendance_validate')
S['val_041'] = stmt(M041, 'app_private.event_attendance_validate')
S['val_040'] = stmt(M040, 'app_private.event_attendance_validate')
for k in ('schedule_share_events', 'create_schedule_share', 'save_shared_attendance', 'get_shared_schedule'):
    q = ('app_private.' if k == 'schedule_share_events' else 'public.') + k
    S[k + '_041'] = stmt(M041, q)
    S[k + '_040'] = stmt(M040, q)
S['get_shared_schedule_043'] = stmt(M043, 'public.get_shared_schedule')
S['save_shared_attendance_note_043'] = stmt(M043, 'public.save_shared_attendance_note')
for k in ('count_expired_schedule_data', 'purge_expired_schedule_data', 'event_belongs_to_team'):
    S[k + '_041'] = stmt(M041, 'app_private.' + k)
    S[k + '_040'] = stmt(M040, 'app_private.' + k)
S['psk_040'] = stmt(M040, 'app_private.practice_session_key')

TK_FIX = escape_ws(S['tk_041'])
VAL_FIX = escape_ws(S['val_043'])
assert TK_FIX == S['tk_041'].replace(RAW_RE, ESC_RE) and VAL_FIX == S['val_043'].replace(RAW_RE, ESC_RE)
for s in (TK_FIX, VAL_FIX):
    assert not any(is_odd(c) for c in s)

H = {  # 関数本体(pg_proc.prosrc)の MD5
    'tk': {'repaired': md5(body(TK_FIX)), '041': md5(body(S['tk_041'])), 'unicode_stripped': md5(strip_ls(body(S['tk_041'])))},
    'val': {'repaired': md5(body(VAL_FIX)), '043': md5(body(S['val_043'])), 'unicode_stripped': md5(strip_ls(body(S['val_043']))),
            '041': md5(body(S['val_041'])), '040': md5(body(S['val_040']))},
    'sse': {'041': md5(body(S['schedule_share_events_041'])), '040': md5(body(S['schedule_share_events_040']))},
    'css': {'041': md5(body(S['create_schedule_share_041'])), '040': md5(body(S['create_schedule_share_040']))},
    'ssa': {'041': md5(body(S['save_shared_attendance_041'])), '040': md5(body(S['save_shared_attendance_040']))},
    'gss': {'043': md5(body(S['get_shared_schedule_043'])), '041': md5(body(S['get_shared_schedule_041'])), '040': md5(body(S['get_shared_schedule_040']))},
    'ssan': {'043': md5(body(S['save_shared_attendance_note_043']))},
    'cnt': {'041': md5(body(S['count_expired_schedule_data_041'])), '040': md5(body(S['count_expired_schedule_data_040']))},
    'purge': {'041': md5(body(S['purge_expired_schedule_data_041'])), '040': md5(body(S['purge_expired_schedule_data_040']))},
    'ebt': {'041': md5(body(S['event_belongs_to_team_041'])), '040': md5(body(S['event_belongs_to_team_040']))},
    'psk': {'040': md5(body(S['psk_040'])), 'unicode_stripped': md5(strip_ls(body(S['psk_040'])))},
}
# 本番の診断結果(2026-12-08 の報告)と、原本から算出した値が一致すること
PROD = {'cnt': '4592af2d13dbb07633692ddd716acde9', 'purge': 'c41ff7b1db1168b982ab1d99f031000b', 'ebt': '636dac86ab427ff9ad8312419c0bf6a2',
        'gss': 'c956c6ed3a569192d6749dca9b0d13f2', 'ssan': '4413d0aed5824f234a19af79b8559bf2', 'sse': 'efffedb48b8d54cdbd0abd07137536f7',
        'css': '82d745b7429c5d99eb4a0ec6dbc3407f', 'ssa': 'dd1ecb1c423b85b760d2905f7d36631d', 'tk': '7bf5590487fecab5cde0dcea02aa4146',
        'val': 'a312df8ce58a21e99a97e7b97b7ae8fa'}
PROD_LABEL = {'cnt': '041', 'purge': '041', 'ebt': '041', 'gss': '043', 'ssan': '043', 'sse': '040', 'css': '040', 'ssa': '040',
              'tk': 'unicode_stripped', 'val': 'unicode_stripped'}
for k, v in PROD.items():
    assert H[k][PROD_LABEL[k]] == v, (k, H[k], v)

FN = [  # key, シグネチャ, 修復後に期待するラベル
    ('tk', 'app_private.tournament_key(public.tournaments)', 'repaired'),
    ('val', 'app_private.event_attendance_validate()', 'repaired'),
    ('sse', 'app_private.schedule_share_events(public.schedule_shares)', '041'),
    ('css', 'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', '041'),
    ('ssa', 'public.save_shared_attendance(text, uuid, uuid, text, text)', '041'),
    ('gss', 'public.get_shared_schedule(text, uuid)', '043'),
    ('ssan', 'public.save_shared_attendance_note(text, uuid, uuid, text)', '043'),
    ('cnt', 'app_private.count_expired_schedule_data(date)', '041'),
    ('purge', 'app_private.purge_expired_schedule_data(date, text)', '041'),
    ('ebt', 'app_private.event_belongs_to_team(uuid, text, uuid)', '041'),
    ('psk', 'app_private.practice_session_key(public.practice_sessions)', '040'),
]
SIG = {k: s for k, s, _ in FN}
AFTER = {k: l for k, _, l in FN}
BEFORE = dict(PROD_LABEL)  # 修復の対象の状態(psk は 040 または unicode_stripped を許容)

def label_expr(k, prosrc='p.prosrc'):
    whens = ' '.join(f"when '{h}' then '{l}'" for l, h in H[k].items())
    return f"(case md5({prosrc}) {whens} else 'unknown' end)"

def fn_label_sql(k):
    return f"(select {label_expr(k)} from pg_proc p where p.oid = to_regprocedure('{SIG[k]}'))"

SHARED_FNS = ['get_shared_schedule', 'save_shared_availability', 'save_shared_attendance', 'save_shared_attendance_note',
              'create_schedule_share', 'list_schedule_shares', 'manage_schedule_share']

FP = {
 'fn_props': """(select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s|%s', p.oid::regprocedure, pg_get_userbyid(p.proowner),
            coalesce(p.proacl::text, '(default)'), p.prosecdef, coalesce(p.proconfig::text, ''), p.provolatile, p.prorettype::regtype, p.prokind),
            E'\\n' order by p.oid::regprocedure::text), ''))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private'))""",
 'rel': """(select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s', c.oid::regclass, c.relkind, pg_get_userbyid(c.relowner),
            coalesce(c.relacl::text, '(default)'), c.relrowsecurity, c.relforcerowsecurity), E'\\n' order by c.oid::regclass::text), ''))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'v', 'm', 'p', 'S'))""",
 'col_acl': """(select md5(coalesce(string_agg(format('%s|%s|%s', a.attrelid::regclass, a.attname, a.attacl::text), E'\\n'
            order by a.attrelid::regclass::text, a.attname), ''))
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and a.attnum > 0 and not a.attisdropped and a.attacl is not null
      and not (a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids'))""",
 'policies': """(select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s', schemaname, tablename, policyname, permissive, roles::text, cmd,
            coalesce(qual, '') || '|' || coalesce(with_check, '')), E'\\n' order by schemaname, tablename, policyname), ''))
     from pg_policies where schemaname in ('public', 'app_private'))""",
 'triggers': """(select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', t.tgrelid::regclass, t.tgname, t.tgfoid::regprocedure, t.tgenabled, t.tgtype),
            E'\\n' order by t.tgrelid::regclass::text, t.tgname), ''))
     from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and not t.tgisinternal)""",
 'shares': """(select count(*) || ':' || md5(coalesce(string_agg((to_jsonb(s) - 'tournament_ids')::text, E'\\n' order by s.id), ''))
     from public.schedule_shares s)""",
 'attendance': """(select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(a)::text, E'\\n' order by a.event_kind, a.event_id, a.player_id), ''))
     from public.event_attendance a)""",
 'tournaments': """(select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(t)::text, E'\\n' order by t.id), '')) from public.tournaments t)""",
}

def acl_bits(sig):
    return (f"(select case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end"
            f" || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end"
            f" || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end"
            f" || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end"
            f" from pg_proc p where p.oid = to_regprocedure('{sig}'))")

SHARE_ACL = ("(select string_agg(p.proname || ':' || "
             "case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end"
             " || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end"
             " || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end"
             " || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end, ' ' order by p.proname)"
             " from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ("
             + ', '.join(f"'{f}'" for f in SHARED_FNS) + "))")

SCOPE_CHECK_040 = "CHECK ((event_scope = ANY (ARRAY[1, 2])))"
SCOPE_CHECK_041 = "CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))"
KIND_CHECK_041 = "CHECK ((event_kind = ANY (ARRAY['practice'::text, 'official'::text, 'tournament'::text])))"
TIME_ORDER_041 = "CHECK (((start_time IS NULL) OR (end_time IS NULL) OR (end_time > start_time)))"
TIDS_CHECK_041 = "CHECK (((tournament_ids IS NULL) OR ((cardinality(tournament_ids) >= 1) AND (cardinality(tournament_ids) <= 100))))"

def q(s):  # SQL の文字列リテラル
    return "'" + s.replace("'", "''") + "'"

def conname_def(table, name):
    return f"(select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.{table}'::regclass and c.conname = '{name}')"

SCOPE_DEFAULT = "(select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'event_scope')"
HAS_TIDS = "exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids')"
EDGE_KEYCHANGE = f"(select count(*) from public.tournaments t where t.location is not null and regexp_replace(t.location, {q(ESC_RE)}, '', 'g') is distinct from regexp_replace(t.location, {q(ESC_RE_STRIPPED)}, '', 'g'))"
EDGE_NOTES = f"(select count(*) from public.event_attendance a where a.note is not null and regexp_replace(a.note, {q(ESC_RE)}, '', 'g') is distinct from regexp_replace(a.note, {q(ESC_RE_STRIPPED)}, '', 'g'))"

def labels_all(keys):
    return " || ' ' || ".join(f"'{k}=' || coalesce({fn_label_sql(k)}, 'missing')" for k in keys)

ALL_KEYS = [k for k, _, _ in FN]
STATE_A = ' and '.join(f"{fn_label_sql(k)} = '{BEFORE[k]}'" for k in BEFORE) + f" and {fn_label_sql('psk')} in ('040', 'unicode_stripped')"
STATE_B = ' and '.join(f"{fn_label_sql(k)} = '{AFTER[k] if k not in ('tk', 'val') else {'tk': '041', 'val': '043'}[k]}'" for k in BEFORE)
STATE_C = ' and '.join(f"{fn_label_sql(k)} = '{AFTER[k]}'" for k in BEFORE)

HEADER_NOTE = """-- 生成: tests/db/repair_041/gen_repair_041.py(手で編集しない。Migration 036〜046 の原本は変更しない)
-- 本番DBへの接続・実行は、ChatGPT のレビューと運営者の承認の後に、運営者が Supabase の SQL Editor で行う(Claude Code は実行しない)。
"""

# ---------------------------------------------------------------------------------------------------------
# 共通: 状態の判定(01・04・06 と修復SQLの判定で同じ条件を使う)
# ---------------------------------------------------------------------------------------------------------
STATE_EXPR = f"""case
    when not {HAS_TIDS} and {SCOPE_DEFAULT} = '2' and {conname_def('schedule_shares', 'schedule_shares_event_scope_check')} = {q(SCOPE_CHECK_040)}
         and {STATE_A} then 'A: 修復の対象(報告された本番の不整合と一致)'
    when {HAS_TIDS} and {SCOPE_DEFAULT} = '3' and {conname_def('schedule_shares', 'schedule_shares_event_scope_check')} = {q(SCOPE_CHECK_041)}
         and {STATE_C} then 'C: 修復済み(修復SQLは適用しない)'
    when {HAS_TIDS} and {SCOPE_DEFAULT} = '3' and {conname_def('schedule_shares', 'schedule_shares_event_scope_check')} = {q(SCOPE_CHECK_041)}
         and {STATE_B} then 'B: 正常(041 が正しく適用済み。修復SQLは適用しない)'
    else 'X: 想定外(修復SQLを実行せず、結果をレビューに回す)' end"""

def write(path, content):
    if '--check' in sys.argv:
        with open(path, encoding='utf-8', newline='') as f:
            if f.read() != content:
                print('DIFF', path); CHANGED.append(path)
        return
    with open(path, 'w', encoding='utf-8', newline='') as f:
        f.write(content)
CHANGED = []

# ---------------------------------------------------------------------------------------------------------
# 01 修復前確認
# ---------------------------------------------------------------------------------------------------------
pre = HEADER_NOTE + f"""-- 01 修復前の確認(読み取りのみ。何も変更しない)
-- SQL Editor は最後の文の結果だけを表示するため、1つの SELECT で1行にまとめて返す。
-- 期待値(修復を実行してよい条件。1つでも違えば修復SQLを実行せず、結果をレビューに回す):
--   state                    = 'A: 修復の対象(報告された本番の不整合と一致)'
--   tournament_ids_column    = false、event_scope_default = '2'、event_scope_check = '{SCOPE_CHECK_040}'
--   tournaments_time / event_attendance_tournament_id / event_attendance_note / schedule_shares_notes_allowed = true
--   event_kind_check = '{KIND_CHECK_041}'
--   function_labels          = tk=unicode_stripped val=unicode_stripped sse=040 css=040 ssa=040 gss=043 ssan=043 cnt=041 purge=041 ebt=041 psk=(040 か unicode_stripped)
--   practice_session_key     = '040'(unicode_stripped の場合も修復は実行できるが、練習の識別子にも同じ文字の欠落がある。修復の対象外のため別途レビュー)
--   shares_unexpected_scope  = 0(event_scope が 1・2 以外の共有リンクがない)
--   tournaments_key_change   = 0(場所の前後に U+2028・U+2029 がある大会がない。1以上なら修復SQLは中断する)
--   notes_edge_ls            = 参考(メモの前後に U+2028・U+2029 が残っている件数。修復では変更しない)
--   function_overloads       = 0(同名の関数の重複定義がない)
--   retention_job            = false(自動削除ジョブは無効のまま)
--   share_acl                = 稼働中: create_schedule_share:0010 get_shared_schedule:0110 list_schedule_shares:0010 manage_schedule_share:0010
--                                       save_shared_attendance:0110 save_shared_attendance_note:0110 save_shared_availability:0110
--                              緊急停止中: すべて 0000(どちらの状態でも修復は維持する)
--   standard_conforming_strings = 'on'
--   ls_in_space_class        = 参考。true なら、このDBの照合順序では [[:space:]] が U+2028・U+2029 を含むため、文字の欠落による動作の違いは
--                              これまで生じていない(false なら、場所・メモの前後の U+2028・U+2029 が取り除かれていなかった)
--   db_locale                = 参考(照合順序/文字の分類/プロバイダ)
select
  {STATE_EXPR} as state,
  {HAS_TIDS} as tournament_ids_column,
  {SCOPE_DEFAULT} as event_scope_default,
  {conname_def('schedule_shares', 'schedule_shares_event_scope_check')} as event_scope_check,
  (select count(*) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) ilike '%event_scope%') as event_scope_check_count,
  exists (select 1 from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_tournament_ids_check') as tournament_ids_check_exists,
  (select count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name in ('start_time', 'end_time'))
    and {conname_def('tournaments', 'tournaments_time_order')} = {q(TIME_ORDER_041)} as tournaments_time,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'tournament_id') as event_attendance_tournament_id,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note') as event_attendance_note,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'notes_allowed') as schedule_shares_notes_allowed,
  {conname_def('event_attendance', 'event_attendance_event_kind_check')} as event_kind_check,
  {labels_all(ALL_KEYS)} as function_labels,
  {fn_label_sql('psk')} as practice_session_key,
  (select count(*) from public.schedule_shares) as shares_total,
  (select coalesce(string_agg(event_scope || '=' || n, ' ' order by event_scope), '') from (select event_scope, count(*) n from public.schedule_shares group by 1) x) as shares_by_scope,
  (select count(*) from public.schedule_shares where event_scope not in (1, 2)) as shares_unexpected_scope,
  (select coalesce(string_agg(notes_allowed || '=' || n, ' ' order by notes_allowed), '') from (select notes_allowed, count(*) n from public.schedule_shares group by 1) x) as shares_notes_allowed,
  {EDGE_KEYCHANGE} as tournaments_key_change,
  {EDGE_NOTES} as notes_edge_ls,
  (select count(*) from (select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname, p.proname) in ({', '.join(f"('{s.split('.')[0]}', '{s.split('.')[1].split('(')[0]}')" for _, s, _ in FN)}) group by n.nspname, p.proname having count(*) > 1) d) as function_overloads,
  (to_regclass('cron.job') is not null and exists (select 1 from cron.job where jobname = 'purge-expired-schedule-data')) as retention_job,
  {SHARE_ACL} as share_acl,
  (select coalesce(string_agg(setting, ''), '') from pg_settings where name = 'standard_conforming_strings') as standard_conforming_strings,
  regexp_replace(E'\\u2028x\\u2029', '^[[:space:]]+|[[:space:]]+$', '', 'g') = 'x' as ls_in_space_class,
  (select datcollate || '/' || datctype || '/' || datlocprovider::text from pg_database where datname = current_database()) as db_locale;
"""
# cron.job の参照は、pg_cron がない環境でもエラーにしない
pre = pre.replace("(to_regclass('cron.job') is not null and exists (select 1 from cron.job where jobname = 'purge-expired-schedule-data')) as retention_job",
                  "(select count(*) > 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'cron' and c.relname = 'job') and coalesce((xpath('/row/n/text()', query_to_xml('select count(*) as n from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')))[1]::text, '0') <> '0' as retention_job")
write(os.path.join(OUT_OPS, '01_修復前確認.sql'), pre)

# ---------------------------------------------------------------------------------------------------------
# 02 / 05 データの整合性
# ---------------------------------------------------------------------------------------------------------
TABLES = ['teams', 'players', 'tournaments', 'games', 'practice_sessions', 'stat_events', 'shooting_entries', 'game_lineups',
          'opponent_score_events', 'player_game_stats', 'player_practice_game_stats', 'player_availability', 'practice_attendance',
          'event_attendance', 'schedule_shares', 'team_members', 'team_feature_grants', 'team_subscriptions', 'team_attributes', 'paid_features']
def integrity(extra=''):
    cols = []
    for t in TABLES:
        j = "to_jsonb(x) - 'tournament_ids'" if t == 'schedule_shares' else 'to_jsonb(x)'
        cols.append(f"  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\\n' order by j::text), '')) from (select {j} as j from public.{t} x) y) as {t}")
    cols.append("  (select count(*) from auth.users) as auth_users")
    cols.append("""  (select coalesce(string_agg(left(s.id::text, 8) || ':' || s.event_scope || ':' || s.notes_allowed || ':' || left(md5((to_jsonb(s) - 'tournament_ids' - 'calls_today' - 'calls_on' - 'last_used_at')::text), 12), ' ' order by s.created_at, s.id), '')
     from public.schedule_shares s) as shares_rows""")
    cols.append("  (select coalesce(string_agg(event_kind || '=' || n || '/' || nn, ' ' order by event_kind), '') from (select event_kind, count(*) n, count(note) nn from public.event_attendance group by 1) x) as attendance_by_kind")
    return 'select\n' + ',\n'.join(cols) + extra + ';\n'
INTEG_HEAD = """-- 比べ方: 修復の直前に 02 を実行して結果を控え、修復の直後に 05 を実行する。05 の最初の22列(teams 〜 auth_users)と shares_rows・attendance_by_kind が
--   02 と同じであること(schedule_shares は修復で追加する列 tournament_ids を除いて比べる。修復の前は列がないため、除いても結果は同じ)。
-- ・共有リンクは通常の利用(発行・閲覧・回答)でも変わる。02 と 05 の間に共有リンクの発行・利用があった場合は、shares_rows で修復前からある行が
--   1行ずつ同じであることを確かめる(行ごとの「IDの先頭8文字:event_scope:notes_allowed:全列のハッシュ(閲覧の回数・最終利用日時の列を除く)」。トークンは表示しない)
-- ・修復SQLは、この比較を修復のトランザクションの中でも行い、1つでも違えば中断する(何も変更されない)
"""
write(os.path.join(OUT_OPS, '02_修復前データ整合性確認.sql'), HEADER_NOTE + "-- 02 修復前のデータの整合性(読み取りのみ。何も変更しない)\n" + INTEG_HEAD + integrity())
write(os.path.join(OUT_OPS, '05_修復後データ整合性確認.sql'), HEADER_NOTE + "-- 05 修復後のデータの整合性(読み取りのみ。何も変更しない)\n" + INTEG_HEAD +
      "-- 修復後だけの追加の列(期待値): shares_tids_scope_lt3 = 0(event_scope 1・2 のリンクに大会が付いていない)、shares_tids_total = 修復後に大会を選んで発行したリンクの数\n" +
      integrity(""",
  (select count(*) from public.schedule_shares where event_scope < 3 and tournament_ids is not null) as shares_tids_scope_lt3,
  (select count(*) from public.schedule_shares where tournament_ids is not null) as shares_tids_total"""))

# ---------------------------------------------------------------------------------------------------------
# 03 修復SQL
# ---------------------------------------------------------------------------------------------------------
fp_select = ',\n         '.join(f"{v} as {k}" for k, v in FP.items())
repair = HEADER_NOTE + f"""-- 03 Migration 041 の構成不整合の修復(本番DB用の独立した運用SQL。Migration 041 の再実行ではない)
--
-- 対象(2026-12-08 の本番の診断結果。診断の値はすべて Migration 040・041・043 の原本から再計算して一致を確認済み)
--   1. schedule_shares.tournament_ids がない → 041 と同じ定義で追加(null 可・既定値なし。既存の行は null のまま)
--   2. schedule_shares_event_scope_check が (1, 2) → 041 と同じ (1, 2, 3)。3. event_scope の既定値 2 → 3
--   4〜6. schedule_share_events・create_schedule_share・save_shared_attendance が 040 の定義 → 041 の定義(原本と1文字も違わない)
--   7. tournament_key・8. event_attendance_validate: 正規表現の U+2028・U+2029 が欠落 → 041 / 043 の定義に戻す
--      (event_attendance_validate は 043 の最新版。041 の定義には戻さない)
--
-- Unicode の文字の欠落の再発防止
--   ・正規表現のブラケットの中の Unicode の空白文字(U+00A0・U+1680・U+2000〜U+200A・U+2028・U+2029・U+202F・U+205F・U+3000・U+FEFF)を、
--     PostgreSQL の正規表現のエスケープ \\uXXXX で書く。このファイルには ASCII 以外の空白文字・制御文字がない(貼り付けで欠落しない)。
--   ・正規表現の意味は変わらない(すべての Unicode の文字 1,112,063 字で、原本の正規表現と結果が同じことをローカルで確認)。
--     関数本体の文字列が変わるため、修復後の MD5 は原本と異なる(期待値: tournament_key {H['tk']['repaired']}、event_attendance_validate {H['val']['repaired']})。
--   ・作成した関数の MD5 をこのトランザクションの中で期待値と照合する。貼り付けなどで1文字でも変わっていれば中断する(何も変更されない)。
--
-- 安全のための確認(どれかが想定と違えば、何も変更せずに中断する)
--   ・041 の列・制約・関数のうち、診断で正常だったもの(大会の時刻・大会の出欠・メモ・notes_allowed・event_kind の制約・retention・
--     get_shared_schedule・save_shared_attendance_note・event_belongs_to_team)が最新の定義のまま
--   ・修復の対象が診断どおり(tournament_ids がない・CHECK が (1, 2)・既定値 2・関数の MD5 が 040 の定義 / 文字の欠落)。
--     041 が正しく適用済みの環境・修復済みの環境では中断する(二重適用の防止)
--   ・既存の共有リンクの event_scope が 1・2 だけ。場所の前後に U+2028・U+2029 がある大会がない(修復で既存の回答の照合結果が変わらない)
-- 変更しないもの(トランザクションの中で修復の前後を比べ、違えば中断する)
--   ・既存の共有リンクの全列(event_scope・notes_allowed・トークンのハッシュ・有効期限・無効化・期間・対象の予定・閲覧の回数)、出欠・メモ、大会
--   ・既存の共有リンクの公開範囲(各リンクの対象の予定が修復の前後で同じ。event_scope 1・2 のリンクに大会を加えない)
--   ・関数の所有者・実行権限(緊急停止中かどうかを含む)・SECURITY DEFINER・search_path、テーブル・列の権限、RLS のポリシー、トリガー
--   ・自動削除の関数(count_expired_schedule_data・purge_expired_schedule_data)、043 のメモ機能・緊急停止、044・045 の権限・マスキング
--   ・データの UPDATE・DELETE・TRUNCATE はしない(列の追加は既存の行を書き換えない)
-- ロック: 041 と同じく、最初に 大会 → 出欠 → 共有リンク の順で ACCESS EXCLUSIVE を取得する(5秒以内に取れなければ中断。何も変更されない)。
--   ロックしている間(通常は1秒未満)、大会・出欠・共有リンクの読み書きは待たされる。利用の少ない時間帯に実行する。
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regclass('public.tournaments') is null or to_regclass('public.event_attendance') is null or to_regclass('public.schedule_shares') is null then
    raise exception '前提のテーブルがないため中断します(040・041 の適用状況を確かめてください)';
  end if;
end;
$$;

lock table public.tournaments, public.event_attendance, public.schedule_shares in access exclusive mode;

-- ---------------------------------------------------------------------------
-- 1. 修復前の確認(診断どおりの状態でなければ中断する)
-- ---------------------------------------------------------------------------
do $$
declare
  v_state text := {STATE_EXPR};
  v_bad text[] := '{{}}';
begin
  if v_state like 'B:%' then
    raise exception '041 は正しく適用されています。修復は不要のため中断します(何も変更していません)';
  elsif v_state like 'C:%' then
    raise exception 'すでに修復済みです。二重に適用しないため中断します(何も変更していません)';
  elsif v_state not like 'A:%' then
    if {HAS_TIDS} then v_bad := v_bad || 'schedule_shares.tournament_ids が存在する'::text; end if;
    if {SCOPE_DEFAULT} is distinct from '2' then v_bad := v_bad || ('event_scope の既定値: ' || coalesce({SCOPE_DEFAULT}, 'なし')); end if;
    if {conname_def('schedule_shares', 'schedule_shares_event_scope_check')} is distinct from {q(SCOPE_CHECK_040)} then v_bad := v_bad || 'event_scope の CHECK 制約が (1, 2) ではない'::text; end if;
    v_bad := v_bad || ('関数: ' || {labels_all(ALL_KEYS)});
    raise exception '想定外の状態のため中断します(何も変更していません): %', array_to_string(v_bad, ' / ');
  end if;
  -- 診断で正常だった 041・043 の部分
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name in ('start_time', 'end_time')) <> 2
     or {conname_def('tournaments', 'tournaments_time_order')} is distinct from {q(TIME_ORDER_041)}
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'tournament_id')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'notes_allowed')
     or {conname_def('event_attendance', 'event_attendance_event_kind_check')} is distinct from {q(KIND_CHECK_041)}
     or to_regclass('app_private.attendance_note_switch') is null then
    raise exception '041・043 の列・制約が診断の結果と違うため中断します(何も変更していません)';
  end if;
  if (select count(*) from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) ilike '%event_scope%') <> 1
     or exists (select 1 from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_tournament_ids_check') then
    raise exception 'schedule_shares の制約が想定と違うため中断します(何も変更していません)';
  end if;
  if exists (select 1 from (select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where (n.nspname, p.proname) in ({', '.join(f"('{s.split('.')[0]}', '{s.split('.')[1].split('(')[0]}')" for _, s, _ in FN)}) group by n.nspname, p.proname having count(*) > 1) d) then
    raise exception '同名の関数が重複して定義されているため中断します(何も変更していません)';
  end if;
  if exists (select 1 from public.schedule_shares where event_scope not in (1, 2)) then
    raise exception 'event_scope が 1・2 以外の共有リンクがあるため中断します(何も変更していません)';
  end if;
  if {EDGE_KEYCHANGE} > 0 then
    raise exception '場所の前後に U+2028・U+2029 がある大会が % 件あります。修復で既存の回答の照合結果が変わるため中断します(何も変更していません)', {EDGE_KEYCHANGE};
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. 修復前の記録(このトランザクションの中だけの一時テーブル・一時関数。コミット時に消える)
-- ---------------------------------------------------------------------------
create temp table repair041_before on commit drop as
  select {fp_select};
create temp table repair041_tkey_before on commit drop as
  select t.id, app_private.tournament_key(t) as k from public.tournaments t;
-- 修復前の共有の対象の判定(現在の関数の本体をそのまま写した一時関数。修復後の関数と同じ時点のデータで比べるため)
do $$
begin
  execute format('create function pg_temp.repair041_events_before(p_share public.schedule_shares) '
    || 'returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text) '
    || 'language sql stable set search_path = '''' as %L',
    (select p.prosrc from pg_proc p where p.oid = 'app_private.schedule_share_events(public.schedule_shares)'::regprocedure));
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. 列・制約・既定値(041 と同じ定義)
-- ---------------------------------------------------------------------------
alter table public.schedule_shares add column tournament_ids uuid[]
  check (tournament_ids is null or cardinality(tournament_ids) between 1 and 100);
alter table public.schedule_shares drop constraint schedule_shares_event_scope_check;
alter table public.schedule_shares add constraint schedule_shares_event_scope_check check (event_scope in (1, 2, 3));
alter table public.schedule_shares alter column event_scope set default 3;

-- ---------------------------------------------------------------------------
-- 4. 大会の識別子(041 の定義。正規表現の Unicode の空白文字だけを \\uXXXX で表記)
-- ---------------------------------------------------------------------------
{TK_FIX}

-- ---------------------------------------------------------------------------
-- 5. 出欠の行の整合性(043 の最新版。正規表現の Unicode の空白文字だけを \\uXXXX で表記。041 の定義には戻さない)
-- ---------------------------------------------------------------------------
{VAL_FIX}

-- ---------------------------------------------------------------------------
-- 6. 共有の対象の予定(041 の定義)
-- ---------------------------------------------------------------------------
{S['schedule_share_events_041']}

-- ---------------------------------------------------------------------------
-- 7. 共有リンクの発行(041 の定義)
-- ---------------------------------------------------------------------------
{S['create_schedule_share_041']}

-- ---------------------------------------------------------------------------
-- 8. 共有リンクからの出欠の保存(041 の定義)
-- ---------------------------------------------------------------------------
{S['save_shared_attendance_041']}

-- 権限: create or replace は所有者・実行権限・SECURITY DEFINER・search_path を変えない(同じシグネチャ)。GRANT・REVOKE は実行しない
-- (緊急停止中の状態もそのまま残す)。次の確認で修復の前後が同じことを確かめる。

-- ---------------------------------------------------------------------------
-- 9. 修復後の確認(1つでも違えば中断する。何も変更されない)
-- ---------------------------------------------------------------------------
do $$
declare
  b repair041_before;
  v_diff bigint;
begin
  select * into b from repair041_before;
  -- 関数本体が期待どおり(貼り付けなどで文字が変わっていない)
  if {labels_all(ALL_KEYS)} is distinct from {q(' '.join(f'{k}={AFTER[k]}' for k in ALL_KEYS if k != 'psk'))} || ' psk=' || {fn_label_sql('psk')} then
    raise exception '修復後の関数の MD5 が期待値と違うため中断します(貼り付けで文字が変わった可能性があります): %', {labels_all(ALL_KEYS)};
  end if;
  -- 列・制約・既定値
  if (select format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull from pg_attribute a
       where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids' and not a.attisdropped) is distinct from 'uuid[]:false'
     or exists (select 1 from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
                 where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids')
     or {conname_def('schedule_shares', 'schedule_shares_tournament_ids_check')} is distinct from {q(TIDS_CHECK_041)}
     or {conname_def('schedule_shares', 'schedule_shares_event_scope_check')} is distinct from {q(SCOPE_CHECK_041)}
     or {SCOPE_DEFAULT} is distinct from '3' then
    raise exception '修復後の列・制約・既定値が 041 の定義と違うため中断します';
  end if;
  -- 権限・所有者・SECURITY DEFINER・search_path・RLS・トリガーが修復の前後で同じ
  if {FP['fn_props']} is distinct from b.fn_props then raise exception '関数の所有者・権限・属性が変わったため中断します'; end if;
  if {FP['rel']} is distinct from b.rel then raise exception 'テーブルの権限・RLS の設定が変わったため中断します'; end if;
  if {FP['col_acl']} is distinct from b.col_acl then raise exception '列の権限が変わったため中断します'; end if;
  if {FP['policies']} is distinct from b.policies then raise exception 'RLS のポリシーが変わったため中断します'; end if;
  if {FP['triggers']} is distinct from b.triggers then raise exception 'トリガーが変わったため中断します'; end if;
  -- 既存のデータが修復の前後で同じ
  if {FP['shares']} is distinct from b.shares then raise exception '既存の共有リンクが変わったため中断します'; end if;
  if {FP['attendance']} is distinct from b.attendance then raise exception '出欠・メモが変わったため中断します'; end if;
  if {FP['tournaments']} is distinct from b.tournaments then raise exception '大会が変わったため中断します'; end if;
  if exists (select 1 from public.schedule_shares where tournament_ids is not null) then raise exception '既存の共有リンクに大会が設定されたため中断します'; end if;
  -- 既存の共有リンクの対象の予定(公開範囲)が修復の前後で同じ(同じ時点のデータで、修復前の関数と修復後の関数の結果を比べる)
  select count(*) into v_diff from (
    (select s.id as share_id, e.* from public.schedule_shares s cross join lateral pg_temp.repair041_events_before(s) e
     except all
     select s.id, e.* from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e)
    union all
    (select s.id, e.* from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e
     except all
     select s.id as share_id, e.* from public.schedule_shares s cross join lateral pg_temp.repair041_events_before(s) e)) d;
  if v_diff <> 0 then raise exception '既存の共有リンクの対象の予定が変わるため中断します(% 件)', v_diff; end if;
  if exists (select 1 from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e where e.kind = 'tournament') then
    raise exception '既存の共有リンクの対象に大会が加わるため中断します';
  end if;
  -- 既存の大会の識別子(回答の照合に使う値)が修復の前後で同じ
  select count(*) into v_diff from repair041_tkey_before x join public.tournaments t on t.id = x.id
   where x.k is distinct from app_private.tournament_key(t);
  if v_diff <> 0 then raise exception '既存の大会の識別子が変わるため中断します(% 件)', v_diff; end if;
end;
$$;

drop function pg_temp.repair041_events_before(public.schedule_shares);

-- PostgREST のスキーマキャッシュを更新する(コミットの時点で通知される。追加した列をすぐに使えるようにする)
notify pgrst, 'reload schema';

commit;

-- 結果(コミット後。期待値: state = 'C: 修復済み(修復SQLは適用しない)'。詳しくは 04・05・06 を実行する)
select {STATE_EXPR} as state,
       {labels_all(ALL_KEYS)} as function_labels;
"""
assert not any(is_odd(c) for c in repair), 'repair SQL has odd chars'
write(os.path.join(OUT_OPS, '03_修復.sql'), repair)

# ---------------------------------------------------------------------------------------------------------
# 04 修復後確認
# ---------------------------------------------------------------------------------------------------------
post = HEADER_NOTE + f"""-- 04 修復後の確認(読み取りのみ。何も変更しない)
-- 期待値:
--   state                  = 'C: 修復済み(修復SQLは適用しない)'
--   tournament_ids_column  = 'uuid[]:nullable:no-default'、tournament_ids_check = '{TIDS_CHECK_041}'
--   event_scope_check      = '{SCOPE_CHECK_041}'、event_scope_default = '3'
--   function_labels        = tk=repaired val=repaired sse=041 css=041 ssa=041 gss=043 ssan=043 cnt=041 purge=041 ebt=041 psk=(01 と同じ)
--   tk_md5 = {H['tk']['repaired']}、val_md5 = {H['val']['repaired']}
--   sse_md5 = {H['sse']['041']}、css_md5 = {H['css']['041']}、ssa_md5 = {H['ssa']['041']}
--   retention_md5          = cnt:{H['cnt']['041']} purge:{H['purge']['041']}(修復の前と同じ。変更しない)
--   definer                = 'tk=f:t val=t:t sse=t:t css=t:t ssa=t:t'(SECURITY DEFINER:search_path='' に固定。tournament_key は SECURITY INVOKER のまま)
--   shares_by_scope / shares_notes_allowed = 01 と同じ(修復の後に新しく発行したリンクは event_scope = 3・notes_allowed = true で増える)
--   shares_tids_scope_lt3  = 0、share_acl = 01 と同じ、retention_job = false、tournaments_key_change = 0
--   regex_selftest         = true(修復後の関数で U+2028・U+2029・U+3000・U+00A0・U+FEFF を前後から取り除き、間の文字は残す)
select
  {STATE_EXPR} as state,
  (select format_type(a.atttypid, a.atttypmod) || ':' || case when a.attnotnull then 'not-null' else 'nullable' end || ':'
          || case when exists (select 1 from pg_attrdef d where d.adrelid = a.attrelid and d.adnum = a.attnum) then 'default' else 'no-default' end
     from pg_attribute a where a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids' and not a.attisdropped) as tournament_ids_column,
  {conname_def('schedule_shares', 'schedule_shares_tournament_ids_check')} as tournament_ids_check,
  {conname_def('schedule_shares', 'schedule_shares_event_scope_check')} as event_scope_check,
  {SCOPE_DEFAULT} as event_scope_default,
  {labels_all(ALL_KEYS)} as function_labels,
  (select md5(prosrc) from pg_proc where oid = to_regprocedure('{SIG['tk']}')) as tk_md5,
  (select md5(prosrc) from pg_proc where oid = to_regprocedure('{SIG['val']}')) as val_md5,
  (select md5(prosrc) from pg_proc where oid = to_regprocedure('{SIG['sse']}')) as sse_md5,
  (select md5(prosrc) from pg_proc where oid = to_regprocedure('{SIG['css']}')) as css_md5,
  (select md5(prosrc) from pg_proc where oid = to_regprocedure('{SIG['ssa']}')) as ssa_md5,
  'cnt:' || (select md5(prosrc) from pg_proc where oid = to_regprocedure('{SIG['cnt']}')) || ' purge:' || (select md5(prosrc) from pg_proc where oid = to_regprocedure('{SIG['purge']}')) as retention_md5,
  (select string_agg(k || '=' || left(p.prosecdef::text, 1) || ':' || left(coalesce(p.proconfig @> array['search_path=""'], false)::text, 1), ' ' order by o)
     from (values (1, 'tk', '{SIG['tk']}'), (2, 'val', '{SIG['val']}'), (3, 'sse', '{SIG['sse']}'), (4, 'css', '{SIG['css']}'), (5, 'ssa', '{SIG['ssa']}')) v(o, k, sig)
     join pg_proc p on p.oid = to_regprocedure(v.sig)) as definer,
  (select coalesce(string_agg(event_scope || '=' || n, ' ' order by event_scope), '') from (select event_scope, count(*) n from public.schedule_shares group by 1) x) as shares_by_scope,
  (select coalesce(string_agg(notes_allowed || '=' || n, ' ' order by notes_allowed), '') from (select notes_allowed, count(*) n from public.schedule_shares group by 1) x) as shares_notes_allowed,
  (select count(*) from public.schedule_shares where event_scope < 3 and tournament_ids is not null) as shares_tids_scope_lt3,
  {SHARE_ACL} as share_acl,
  (select count(*) > 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'cron' and c.relname = 'job') and coalesce((xpath('/row/n/text()', query_to_xml('select count(*) as n from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')))[1]::text, '0') <> '0' as retention_job,
  {EDGE_KEYCHANGE} as tournaments_key_change,
  (select app_private.tournament_key(row(null, null, 'x', date '2026-12-09', E'\\u2028\\u3000 体育館\\u2028A \\u00a0\\ufeff\\u2029', null, null)::public.tournaments) = '2026-12-09|||体育館' || E'\\u2028' || 'A'
     where false) is null
  and {fn_label_sql('tk')} = 'repaired' as regex_selftest;
"""
# 大会の行の列構成に依存しない自己テスト(正規表現だけを確かめる)に置き換える
post = post.replace("""  (select app_private.tournament_key(row(null, null, 'x', date '2026-12-09', E'\\u2028\\u3000 体育館\\u2028A \\u00a0\\ufeff\\u2029', null, null)::public.tournaments) = '2026-12-09|||体育館' || E'\\u2028' || 'A'
     where false) is null
  and {fn_label_sql('tk')} = 'repaired' as regex_selftest;""".replace("{fn_label_sql('tk')}", fn_label_sql('tk')),
f"""  (select regexp_replace(E'\\u2028\\u3000 \\u4f53\\u80b2\\u9928\\u2028A \\u00a0\\ufeff\\u2029', substring(p.prosrc from '''(\\^\\[\\[:space:\\][^'']*)'''), '', 'g') = E'\\u4f53\\u80b2\\u9928\\u2028A'
     from pg_proc p where p.oid = to_regprocedure('{SIG['tk']}'))
  and (select regexp_replace(E'\\u2029\\u2028 \\u30e1\\u30e2\\u2029x \\u3000\\u2028', substring(p.prosrc from '''(\\^\\[\\[:space:\\][^'']*)'''), '', 'g') = E'\\u30e1\\u30e2\\u2029x'
     from pg_proc p where p.oid = to_regprocedure('{SIG['val']}')) as regex_selftest;""")
assert not any(is_odd(c) for c in post)
write(os.path.join(OUT_OPS, '04_修復後確認.sql'), post)

# ---------------------------------------------------------------------------------------------------------
# 06 関数のハッシュ・権限
# ---------------------------------------------------------------------------------------------------------
rows = []
for i, (k, sig, after) in enumerate(FN, 1):
    exp = ' / '.join(f'{l}={h}' for l, h in H[k].items())
    rows.append(f"({i}, '{k}', '{sig}', '{BEFORE.get(k, '040 か unicode_stripped')}', '{after}')")
hp = HEADER_NOTE + """-- 06 関数のハッシュ・権限の確認(読み取りのみ。何も変更しない)。修復の前後に実行する
-- 1行目〜11行目: 関数ごとの MD5(pg_proc.prosrc)・ラベル・所有者・SECURITY DEFINER・search_path・実行権限(PUBLIC・anon・authenticated・service_role)
--   label_before = 修復の前に期待するラベル、label_after = 修復の後に期待するラベル
--   ラベルと MD5(Migration の原本から算出):
""" + ''.join(f"--     {k:5} " + ' / '.join(f'{l}={h}' for l, h in H[k].items()) + '\n' for k, _, _ in FN) + f"""--   acl の期待値(稼働中): tk・val・sse・cnt・purge・ebt・psk = 0000、css = 0010、ssa・gss・ssan = 0110(緊急停止中は css・ssa・gss・ssan も 0000)
-- 最後の行(fingerprints): 関数の所有者・権限・属性 / テーブルの権限・RLS / 列の権限 / RLS のポリシー / トリガーのハッシュ。
--   修復の前後で同じであること(関数本体と、修復で追加する列 tournament_ids を除く)
with fn(o, k, sig, label_before, label_after) as (values
  {(','+chr(10)+'  ').join(rows)}
)
select f.o, f.k, f.sig, md5(p.prosrc) as md5,
       case f.k {' '.join(f"when '{k}' then {label_expr(k)}" for k, _, _ in FN)} end as label,
       f.label_before, f.label_after,
       pg_get_userbyid(p.proowner) as owner, p.prosecdef as security_definer,
       coalesce(p.proconfig @> array['search_path=""'], false) as search_path_fixed,
       case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
       || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
       || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
       || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end as acl
  from fn f left join pg_proc p on p.oid = to_regprocedure(f.sig)
union all
select 99, 'fingerprints', 'fn_props / rel / col_acl / policies / triggers',
       {FP['fn_props']} || ' / ' || {FP['rel']} || ' / ' || {FP['col_acl']} || ' / ' || {FP['policies']} || ' / ' || {FP['triggers']},
       null, null, null, null, null, null, null
 order by 1;
"""
write(os.path.join(OUT_OPS, '06_関数ハッシュ・権限確認.sql'), hp)

# ---------------------------------------------------------------------------------------------------------
# 08 切り戻し(関数だけを修復前の定義に戻す。公開範囲を広げない)
# ---------------------------------------------------------------------------------------------------------
rb = HEADER_NOTE + f"""-- 08 修復の切り戻し(関数の切り戻し。データは変更しない)。07_緊急停止と切り戻し手順.txt の「② 関数の切り戻し」で使う
--
-- 方針: 公開範囲を広げない・データを変更しないことを最優先にする
--   ・schedule_share_events・create_schedule_share・save_shared_attendance を修復前(040)の定義に戻し、event_scope の既定値を 2 に戻す
--     → 修復後に発行したリンク(event_scope = 3)は、040 の定義では対象の予定がなくなる(公開範囲が狭まるだけで、広がらない)。
--       大会だけを選んだリンクも「期間内のすべて」にはならない(040 の定義は event_scope = 2 のリンクだけを対象にする)
--     → 修復前からあるリンク(event_scope 1・2)の対象は、修復の前・後・切り戻しの後で同じ
--     → 切り戻しの後に発行するリンクは event_scope = 2(040 の定義。大会を含めない)
--   ・tournament_ids の列・CHECK (1, 2, 3) は残す(列を消すと、大会だけを選んだリンクが「期間内のすべて」として扱われる危険があるため。
--     event_scope = 3 のリンクが残るため、CHECK も (1, 2) には戻さない)
--   ・tournament_key・event_attendance_validate は修復後の定義のまま(文字の欠落を戻さない。正規表現の意味は修復の前後で同じ)
--   ・GRANT・REVOKE はしない(実行権限・緊急停止の状態はそのまま)
-- 切り戻しの後に再び修復する場合は、状態が修復SQLの前提(tournament_ids がない)と違うため、修復SQLは中断する。別途レビューする。
-- 前提: 04 の state が 'C: 修復済み'。全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

lock table public.tournaments, public.event_attendance, public.schedule_shares in access exclusive mode;

do $$
begin
  if ({STATE_EXPR}) not like 'C:%' then
    raise exception '修復済みの状態ではないため中断します(何も変更していません): %', {labels_all(ALL_KEYS)};
  end if;
end;
$$;

create temp table repair041_rb_before on commit drop as
  select {fp_select};
do $$
begin
  execute format('create function pg_temp.repair041_events_repaired(p_share public.schedule_shares) '
    || 'returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text) '
    || 'language sql stable set search_path = '''' as %L',
    (select p.prosrc from pg_proc p where p.oid = 'app_private.schedule_share_events(public.schedule_shares)'::regprocedure));
end;
$$;

alter table public.schedule_shares alter column event_scope set default 2;

{S['schedule_share_events_040']}

{S['create_schedule_share_040']}

{S['save_shared_attendance_040']}

do $$
declare
  b repair041_rb_before;
  v_diff bigint;
begin
  select * into b from repair041_rb_before;
  if {fn_label_sql('sse')} <> '040' or {fn_label_sql('css')} <> '040' or {fn_label_sql('ssa')} <> '040'
     or {fn_label_sql('tk')} <> 'repaired' or {fn_label_sql('val')} <> 'repaired' or {SCOPE_DEFAULT} is distinct from '2' then
    raise exception '切り戻し後の関数・既定値が想定と違うため中断します: %', {labels_all(ALL_KEYS)};
  end if;
  if {FP['fn_props']} is distinct from b.fn_props or {FP['rel']} is distinct from b.rel or {FP['col_acl']} is distinct from b.col_acl
     or {FP['policies']} is distinct from b.policies or {FP['triggers']} is distinct from b.triggers then
    raise exception '権限・RLS・トリガーが変わったため中断します';
  end if;
  if {FP['shares']} is distinct from b.shares or {FP['attendance']} is distinct from b.attendance or {FP['tournaments']} is distinct from b.tournaments then
    raise exception 'データが変わったため中断します';
  end if;
  -- 切り戻しの後の対象の予定は、切り戻しの前の対象に含まれる(公開範囲が広がらない)
  select count(*) into v_diff from (
    select s.id, e.* from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e
    except all
    select s.id, e.* from public.schedule_shares s cross join lateral pg_temp.repair041_events_repaired(s) e) d;
  if v_diff <> 0 then raise exception '切り戻しで共有リンクの対象の予定が広がるため中断します(% 件)', v_diff; end if;
end;
$$;

drop function pg_temp.repair041_events_repaired(public.schedule_shares);

notify pgrst, 'reload schema';

commit;

select {labels_all(ALL_KEYS)} as function_labels, {SCOPE_DEFAULT} as event_scope_default,
       (select count(*) from public.schedule_shares where event_scope = 3) as scope3_links_now_without_events;
"""
write(os.path.join(OUT_OPS, '08_関数の切り戻し.sql'), rb)

# ---------------------------------------------------------------------------------------------------------
# ローカル検証用: 本番と同じ不整合の再現(036〜045 を適用したDBに実行する。本番では使わない)
# ---------------------------------------------------------------------------------------------------------
repro = f"""-- ローカル検証専用(本番DBでは実行しない)。生成: tests/db/repair_041/gen_repair_041.py
-- Migration 036〜045 を適用したローカルDBを、2026-12-08 に報告された本番の構成不整合と同じ状態にする。
--   ・schedule_share_events・create_schedule_share・save_shared_attendance を 040 の定義に戻す(原本どおり)
--   ・schedule_shares.tournament_ids を外し、event_scope の CHECK を (1, 2)・既定値を 2 にする
--   ・tournament_key(041)・event_attendance_validate(043 の最新版)を、U+2028・U+2029 を取り除いた本体にする
-- 前提: 041 以降に発行した共有リンク(event_scope = 3)がない
begin;
do $$ begin
  if exists (select 1 from public.schedule_shares where event_scope = 3) then raise exception 'event_scope = 3 のリンクがあるため再現できません'; end if;
end $$;
{S['schedule_share_events_040']}

{S['create_schedule_share_040']}

{S['save_shared_attendance_040']}

alter table public.schedule_shares drop column tournament_ids;
alter table public.schedule_shares drop constraint schedule_shares_event_scope_check;
alter table public.schedule_shares add constraint schedule_shares_event_scope_check check (event_scope in (1, 2));
alter table public.schedule_shares alter column event_scope set default 2;

{strip_ls(S['tk_041'])}

{strip_ls(S['val_043'])}
commit;
"""
write(os.path.join(OUT_TEST, 'repro_prod_state.sql'), repro)

# 期待値の一覧(テスト・報告書用)
exp = 'key\tlabel\tmd5\n' + ''.join(f'{k}\t{l}\t{h}\n' for k, _, _ in FN for l, h in H[k].items())
write(os.path.join(OUT_TEST, 'expected_md5.tsv'), exp)
write(os.path.join(OUT_TEST, 'regex_patterns.txt'), f"ESC_RE\t{ESC_RE}\nESC_RE_STRIPPED\t{ESC_RE_STRIPPED}\n")
if '--check' in sys.argv:
    sys.exit(1 if CHANGED else 0)
print('repaired md5: tk', H['tk']['repaired'], 'val', H['val']['repaired'])
