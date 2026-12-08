-- [R05] 削除対象の件数(読み取りのみ。削除しない)。基準日は日本時間の今日から1年前(app_private.schedule_retention_cutoff)
-- 出力: 削除の関数(count_expired_schedule_data)の件数と、共有リンク(有効期限切れ・無効化から30日超)の件数
-- 判断の目安: 正式リリース直後は、過去の日付に入力された参加できる日時・1年以上前の予定の出欠だけが対象(多くは 0 件の見込み)。
--            想定より大幅に多い場合は有効化を見送り、内訳(R06)を確認する
select
  c.cutoff_date,
  c.availability_rows                                                                                   as expired_availability,
  c.attendance_rows                                                                                     as expired_attendance,
  (select count(*) from public.schedule_shares s
    where s.expires_at < (((now() at time zone 'Asia/Tokyo')::date - 30)::timestamp at time zone 'Asia/Tokyo')
       or s.revoked_at < (((now() at time zone 'Asia/Tokyo')::date - 30)::timestamp at time zone 'Asia/Tokyo')) as expired_shares,
  (select count(*) from public.player_availability)                                                    as total_availability,
  (select count(*) from public.event_attendance) + (select count(*) from public.practice_attendance)   as total_attendance,
  (select count(*) from public.schedule_shares)                                                        as total_shares
from app_private.count_expired_schedule_data() c;
