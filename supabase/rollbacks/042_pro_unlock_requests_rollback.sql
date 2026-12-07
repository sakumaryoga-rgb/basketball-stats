-- 042_pro_unlock_requests.sql の完全な切り戻し(データの削除を伴う。042 の適用前の状態に戻す)
--
-- ※ 通常の障害対応では、このSQLではなく「緊急対応(データを保持)」の手順を使う(041_042_緊急対応手順.txt)。
--    開放リクエストの受付だけを止める場合は supabase/ops/042_disable_pro_requests.sql(データは残る)。
--
-- 失われるデータ: プロ版の開放リクエスト(pro_unlock_requests の全行)
-- 新しいデータの削除の防止: リクエストが1件でもある場合は、既定では何も変更せずに中断する。
--   削除を承認する場合だけ、下の v_approve を 'DELETE-042-DATA' に書き換えて実行する(実行前に ADMIN の一覧・041_042_rollback_counts.sql で控える)
-- 変わらないもの: プロ版(有料機能)の利用権限・無料開放・契約、そのほかのすべてのテーブル
-- テーブルを強いロックで取得してから件数を確かめるため、確認から削除までの間に新しいリクエストは入らない。5秒以内に取れなければ中断する

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.pro_unlock_requests') is null then
    raise exception '042 が適用されていないため中断します';
  end if;
end;
$$;

lock table public.pro_unlock_requests in access exclusive mode;

do $$
declare
  v_approve text := 'NO';   -- ← 削除を承認する場合だけ 'DELETE-042-DATA' に書き換える
  v_count bigint;
begin
  select count(*) into v_count from public.pro_unlock_requests;
  raise notice '削除する開放リクエスト: % 件', v_count;
  if v_count > 0 and v_approve <> 'DELETE-042-DATA' then
    raise exception '開放リクエストが % 件あるため中断しました(何も変更していません)。削除する場合は v_approve を承認の値に書き換えてください', v_count;
  end if;
end;
$$;

drop function if exists public.request_pro_unlock(uuid);
drop function if exists public.get_pro_unlock_request(uuid);
drop table if exists public.pro_unlock_requests;

notify pgrst, 'reload schema';

commit;
