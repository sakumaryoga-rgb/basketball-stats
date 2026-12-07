-- 042_pro_unlock_requests.sql の切り戻し(042 の適用前の状態に戻す)
--
-- 失われるデータ: プロ版の開放リクエスト(pro_unlock_requests の全行)。実行前に件数・一覧を控える
-- 変わらないもの: プロ版(有料機能)の利用権限・無料開放・契約、そのほかのすべてのテーブル

begin;

set local lock_timeout = '5s';

do $$
declare v_count bigint;
begin
  if to_regclass('public.pro_unlock_requests') is not null then
    execute 'select count(*) from public.pro_unlock_requests' into v_count;
    raise notice '削除する開放リクエスト: % 件', v_count;
  end if;
end;
$$;

drop function if exists public.request_pro_unlock(uuid);
drop function if exists public.get_pro_unlock_request(uuid);
drop table if exists public.pro_unlock_requests;

notify pgrst, 'reload schema';

commit;
