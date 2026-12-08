# 課金基盤(037)の段階別テストSQLを生成する
import sys
A='aaaaaaaa-0000-0000-0000-000000000000'; B='bbbbbbbb-0000-0000-0000-000000000000'
PA1='aaaaaaaa-0000-0000-0000-0000000000a1'; PB1='bbbbbbbb-0000-0000-0000-0000000000b1'
GAP='aaaaaaaa-0000-0000-0000-00000000000e'
U={'U1':'00000000-0000-0000-0000-0000000000a1','U2':'00000000-0000-0000-0000-0000000000b2','U3':'00000000-0000-0000-0000-0000000000c3'}
def av(team, player, date, mask): return f"insert into player_availability(team_id, player_id, date, hour_mask) values ('{team}', '{player}', '{date}', {mask}) on conflict (player_id, date) do update set hour_mask = excluded.hour_mask"
def block(phase, items):
    out=[f"-- phase {phase}"]
    for who, kind, label, sql, exp in items:
        if who == 'postgres':
            out.append(f"insert into results values ($p${phase}$p$, $l${label}$l$, $e${exp}$e$, rls_test.{kind}($q${sql}$q$));")
            continue
        if who == 'anon': out.append("set role anon;")
        elif who == 'service_role': out.append("set role service_role;")
        else:
            out.append("set role authenticated;")
            out.append(f"set request.jwt.claims = '{{\"sub\":\"{U[who]}\",\"role\":\"authenticated\"}}';")
        out.append(f"insert into results values ($p${phase}$p$, $l${label}$l$, $e${exp}$e$, rls_test.{kind}($q${sql}$q$));")
        out.append("reset role; reset request.jwt.claims;")
    return '\n'.join(out)
phase = sys.argv[1]
T = {}
# 036だけ適用: メンバーでも利用できない(フェイルクローズ)
T['036'] = [
 ('U1','try','036のみ: 自チームへの登録','%s' % av(A,PA1,'2026-12-03',1),'42501'),
 ('U1','val','036のみ: 自チームの参照件数(Bの行も見えない)','select count(*)::text from player_availability','0'),
 ('U1','try','036のみ: 出欠の登録',f"insert into practice_attendance(team_id, game_id, player_id, response) values ('{A}', '{GAP}', '{PA1}', 'yes')",'42501'),
 ('U1','val','036のみ: team_has_feature(A)',f"select app_private.team_has_feature('{A}','schedule')::text",'false'),
]
# 037適用後・無料開放なし: まだ利用できない
T['037_nogrant'] = [
 ('U1','try','037後・権限なし: 登録', av(A,PA1,'2026-12-03',1),'42501'),
 ('U1','val','037後・権限なし: 参照件数','select count(*)::text from player_availability','0'),
 ('U1','val','037後・権限なし: 非公開の機能は一覧に出ない(初期値は非公開)',f"select count(*)::text from get_team_entitlements('{A}')",'0'),
 ('postgres','try','公開にする(正式リリース相当)',"update paid_features set is_public = true where key = 'schedule'",'OK(1)'),
 ('U1','val','037後・権限なし: 公開後は「利用不可」として一覧に出る',f"select active::text || ',' || coalesce(source,'none') from get_team_entitlements('{A}')",'false,none'),
 ('U3','val','037後: 未所属のget_team_entitlements(A)は0行',f"select count(*)::text from get_team_entitlements('{A}')",'0'),
 ('anon','try','037後: anonはget_team_entitlementsを実行できない',f"select * from get_team_entitlements('{A}')",'42501'),
 # 課金テーブルへの直接アクセス
 ('U1','try','一般ユーザー: paid_featuresの参照','select * from paid_features','42501'),
 ('U1','try','一般ユーザー: 無料開放を自分で登録',f"insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('{A}','schedule','developer','x')",'42501'),
 ('U1','try','一般ユーザー: 契約の写しを自分で登録',f"insert into team_subscriptions(mode, team_id, feature_key, stripe_customer_id, stripe_subscription_id, stripe_price_id, unit_amount, status, fetched_at) values ('live','{A}','schedule','c','s','p',200,'active',now())",'42501'),
 ('U1','try','一般ユーザー: billing_settingsの変更',"update billing_settings set entitlement_mode = 'test'",'42501'),
 ('U1','try','一般ユーザー: billing_upsert_subscriptionの実行',"select billing_upsert_subscription('{}'::jsonb)",'42501'),
 ('U1','try','一般ユーザー: billing_team_feature_activeの実行',f"select billing_team_feature_active('{A}','schedule')",'42501'),
 ('U1','try','一般ユーザー: app_private.team_feature_activeの直接実行',f"select app_private.team_feature_active('{A}','schedule')",'42501'),
 ('anon','try','anon: paid_featuresの参照','select * from paid_features','42501'),
 ('U1','try','一般ユーザー: 操作履歴の参照','select * from admin_audit_logs','42501'),
]
# Aに開発者無料開放(無期限)を付与した後
T['granted'] = [
 ('U1','try','開発者無料開放: 登録できる', av(A,PA1,'2026-12-02',1),'OK(1)'),
 ('U1','try','開発者無料開放: 削除もできる',f"delete from player_availability where player_id = '{PA1}' and date = '2026-12-02'",'OK(1)'),
 ('U1','val','開発者無料開放: entitlements',f"select active::text || ',' || source || ',' || coalesce(access_until::text,'無期限') from get_team_entitlements('{A}')",'true,developer,無期限'),
 ('U1','try','チームBへの登録は不可(Bは無料開放なし・未所属)', av(B,PB1,'2026-12-03',1),'42501'),
 ('U2','try','チームBのメンバーもBは利用不可', av(B,PB1,'2026-12-05',1),'42501'),
 ('U2','val','チームBの参照件数(既存データはあるが見えない)','select count(*)::text from player_availability','0'),
 ('U3','val','未所属: team_has_feature(A)',f"select app_private.team_has_feature('{A}','schedule')::text",'false'),
]
T['attributes'] = [
 ('U1','try','一般ユーザー: team_attributesの参照','select * from team_attributes','42501'),
 ('U1','try','一般ユーザー: 自分のチームをテスト専用に変更',f"insert into team_attributes(team_id, is_test_team) values ('{A}', true)",'42501'),
 ('U1','try','一般ユーザー: admin_usage_metricsの実行',"select admin_usage_metrics(true, now(), now(), now(), now(), now(), now(), now())",'42501'),
 ('U1','try','一般ユーザー: admin_usage_seriesの実行',"select admin_usage_series(now() - interval '1 day', 'day', true)",'42501'),
 ('anon','try','anon: admin_usage_metricsの実行',"select admin_usage_metrics(true, now(), now(), now(), now(), now(), now(), now())",'42501'),
 ('postgres','val','テスト専用なし: 総チーム数(除外ON)',"select (admin_usage_metrics(true, now()-interval '1 day', now()-interval '7 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days')->>'totalTeams')",'2'),
 ('postgres','try','チームAをテスト専用に指定',f"insert into team_attributes(team_id, is_test_team) values ('{A}', true)",'OK(1)'),
 ('postgres','val','テスト専用を除外: 総チーム数・選手数・試合数',"select m->>'totalTeams' || ',' || (m->>'totalPlayers') || ',' || (m->>'practiceGames') || ',' || (m->>'excludedTestTeams') from (select admin_usage_metrics(true, now()-interval '1 day', now()-interval '7 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days') m) x",'1,1,1,1'),
 ('postgres','val','テスト専用を含める: 総チーム数・選手数・試合数',"select m->>'totalTeams' || ',' || (m->>'totalPlayers') || ',' || (m->>'practiceGames') || ',' || (m->>'excludedTestTeams') from (select admin_usage_metrics(false, now()-interval '1 day', now()-interval '7 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days') m) x",'2,3,2,0'),
 ('postgres','val','推移(除外): 予定だけの練習とテスト専用チームの試合を数えない',"select coalesce(sum((r->>'count')::int),0)::text from jsonb_array_elements((admin_usage_series(now()-interval '1 day','day',true))->'gamesByType') r",'0'),
 ('postgres','val','推移(含める): テスト専用チームの記録ありの試合(公式戦)は数える',"select coalesce(sum((r->>'count')::int),0)::text from jsonb_array_elements((admin_usage_series(now()-interval '1 day','day',false))->'gamesByType') r",'1'),
 ('postgres','try','PV: Xはテスト専用(A)と実運用(B)、Yはテスト専用(A)だけ、Zはチームなし',"insert into page_views(user_id, team_id, path) values ('00000000-0000-0000-0000-0000000000aa'::uuid, 'aaaaaaaa-0000-0000-0000-000000000000', '/games'), ('00000000-0000-0000-0000-0000000000aa'::uuid, 'bbbbbbbb-0000-0000-0000-000000000000', '/games'), ('00000000-0000-0000-0000-0000000000bb'::uuid, 'aaaaaaaa-0000-0000-0000-000000000000', '/games'), ('00000000-0000-0000-0000-0000000000cc'::uuid, null, '/onboarding')",'OK(4)'),
 ('postgres','val','DAU(除外): 実運用チームでも使うXは数え、テスト専用だけのYは数えない(チームなしのZは数える)',"select (admin_usage_metrics(true, now()-interval '1 day', now()-interval '7 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days')->>'dau')",'2'),
 ('postgres','val','DAU(含める): X・Y・Zの3人',"select (admin_usage_metrics(false, now()-interval '1 day', now()-interval '7 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days')->>'dau')",'3'),
 ('postgres','val','チーム参加ユーザー数(除外): テスト専用チームにだけ所属するU1は数えない',"select (admin_usage_metrics(true, now()-interval '1 day', now()-interval '7 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days', now()-interval '60 days', now()-interval '30 days')->>'teamMemberUserCount')",'1'),
 ('U1','val','get_team_entitlements: テスト専用チームかが分かる(Previewの書き込み制限用)',f"select is_test_team::text from get_team_entitlements('{A}')",'true'),
 ('postgres','try','テスト専用の指定を解除',f"update team_attributes set is_test_team = false where team_id = '{A}'",'OK(1)'),
 ('U1','val','テスト専用の指定は利用権限に影響しない(Aは無料開放のまま利用可)',f"select app_private.team_has_feature('{A}','schedule')::text",'true'),
]
# 期限・解除・メンテナンス・契約の各パターン(postgresで状態を作ってからU1で確認)
def chk(label, exp): return ('U1','val',label,f"select app_private.team_has_feature('{A}','schedule')::text",exp)
def chkB(label, exp): return ('U2','val',label,f"select app_private.team_has_feature('{B}','schedule')::text",exp)
T['patterns'] = [
 ('postgres','try','無料開放を期限切れにする',f"update team_feature_grants set starts_at = now() - interval '10 days', expires_at = now() - interval '1 minute' where team_id = '{A}'",'OK(1)'),
 chk('期限切れの無料開放: 利用不可','false'),
 ('postgres','try','無料開放の期限を延長',f"update team_feature_grants set expires_at = now() + interval '7 days' where team_id = '{A}'",'OK(1)'),
 chk('期間限定の無料開放: 利用可','true'),
 ('postgres','try','開始前の無料開放にする',f"update team_feature_grants set starts_at = now() + interval '1 day', expires_at = now() + interval '7 days' where team_id = '{A}'",'OK(1)'),
 chk('開始前の無料開放: 利用不可','false'),
 ('postgres','try','無料開放を解除',f"update team_feature_grants set starts_at = now() - interval '1 day', revoked_at = now(), revoked_reason = 'test' where team_id = '{A}'",'OK(1)'),
 chk('解除した無料開放: 利用不可','false'),
 ('U1','try','解除後は登録できない', av(A,PA1,'2026-12-04',1),'42501'),
 # 有料契約(Bに付与)
 ('postgres','val','Bの契約(契約中)を保存',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','active','current_period_start',now()-interval '3 days','current_period_end',now()+interval '27 days','fetched_at',now()))""",'ok'),
 chkB('有料契約(契約中): 利用可','true'),
 ('U2','try','有料契約チームのメンバー: 登録できる', av(B,PB1,'2026-12-06',1),'OK(1)'),
 ('U2','val','有料契約: entitlements(source/is_owner)',f"select source || ',' || is_owner::text from get_team_entitlements('{B}')",'subscription,true'),
 ('U2','val','契約者: get_my_billing_contracts',"select count(*)::text from get_my_billing_contracts()",'1'),
 ('U1','val','別ユーザー: get_my_billing_contracts は0件',"select count(*)::text from get_my_billing_contracts()",'0'),
 ('postgres','val','古い取得結果では上書きしない(stale)',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','canceled','current_period_start',now()-interval '3 days','current_period_end',now()+interval '27 days','fetched_at',now()-interval '1 hour'))""",'stale'),
 chkB('staleな解約通知の後も契約中のまま','true'),
 ('postgres','val','同じチームへの2件目の契約は二重契約として記録',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U1']}','stripe_customer_id','cus_B2','stripe_subscription_id','sub_B2','stripe_price_id','price_live','unit_amount',200,'status','active','current_period_start',now(),'current_period_end',now()+interval '30 days','fetched_at',now()))""",'duplicate'),
 ('postgres','val','二重契約の行はis_duplicate・利用期限なし',"select is_duplicate::text || ',' || coalesce(access_until::text,'null') from team_subscriptions where stripe_subscription_id = 'sub_B2'",'true,null'),
 ('postgres','try','チーム削除: 有効な契約があると拒否',f"delete from teams where id = '{B}'",'P0001'),
 ('postgres','val','解約予定に更新',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','active','cancel_at_period_end',true,'current_period_start',now()-interval '3 days','current_period_end',now()+interval '27 days','fetched_at',now()))""",'ok'),
 chkB('解約予定: 期間内は利用可','true'),
 ('postgres','val','解約予定のaccess_until = 期間終了(余裕なし)',"select (access_until = current_period_end)::text from team_subscriptions where stripe_subscription_id = 'sub_B1'",'true'),
 ('postgres','val','Webhookが止まり期間終了+2日を過ぎた契約中の状態',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','active','current_period_start',now()-interval '33 days','current_period_end',now()-interval '3 days','fetched_at',now()+interval '1 second'))""",'ok'),
 chkB('期限切れの「契約中」は利用不可(Webhook停止時)','false'),
 ('postgres','val','支払い失敗(猶予期間内)',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','past_due','current_period_start',now()-interval '5 days','current_period_end',now()+interval '25 days','fetched_at',now()+interval '2 seconds'))""",'ok'),
 chkB('支払い失敗・猶予14日以内: 利用可','true'),
 ('postgres','val','支払い失敗(猶予期間切れ)',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','past_due','current_period_start',now()-interval '15 days','current_period_end',now()+interval '15 days','fetched_at',now()+interval '3 seconds'))""",'ok'),
 chkB('支払い失敗・猶予切れ: 利用不可','false'),
 ('postgres','val','未払い確定(unpaid)',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','unpaid','current_period_start',now()-interval '5 days','current_period_end',now()+interval '25 days','fetched_at',now()+interval '4 seconds'))""",'ok'),
 chkB('未払い確定: 利用不可','false'),
 ('postgres','try','チーム削除: 未払い(契約が終わっていない)でも拒否',f"delete from teams where id = '{B}'",'P0001'),
 ('postgres','val','再契約: 契約中に戻る',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','active','current_period_start',now(),'current_period_end',now()+interval '30 days','fetched_at',now()+interval '5 seconds'))""",'ok'),
 ('U2','val','再契約: 以前の参加可能日時がそのまま見える',"select count(*)::text from player_availability where team_id = 'bbbbbbbb-0000-0000-0000-000000000000'",'2'),
 ('postgres','try','メンテナンスで提供停止',"update paid_features set service_enabled = false where key = 'schedule'",'OK(1)'),
 chkB('メンテナンス中: 契約中でも利用不可','false'),
 ('postgres','try','提供再開',"update paid_features set service_enabled = true where key = 'schedule'",'OK(1)'),
 chkB('提供再開後: 利用可','true'),
 ('postgres','try','猶予日数は15日以上にできない(規約の最大14日)',"update paid_features set past_due_grace_days = 15 where key = 'schedule'",'23514'),
 ('postgres','try','新規受付だけ停止',"update paid_features set accepting_new = false where key = 'schedule'",'OK(1)'),
 chkB('新規受付停止でも既存契約は利用可','true'),
 ('postgres','try','テストモードの契約は本番の権限にならない',f"update team_subscriptions set mode = 'test' where stripe_subscription_id = 'sub_B1'",'OK(1)'),
 chkB('mode=testの契約: 本番DB(live)では利用不可','false'),
 ('postgres','try','modeを戻す',f"update team_subscriptions set mode = 'live' where stripe_subscription_id = 'sub_B1'",'OK(1)'),
 # 無料開放と有料契約の両方
 ('postgres','try','Bに特別無料開放も付与',f"insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('{B}','schedule','complimentary','両方あるケース')",'OK(1)'),
 ('postgres','try','無料開放を解除',f"update team_feature_grants set revoked_at = now() where team_id = '{B}'",'OK(1)'),
 chkB('無料開放を解除しても有効な有料契約があれば利用可','true'),
 ('postgres','try','チーム名を変更',f"update teams set name = 'TEAM B (renamed)' where id = '{B}'",'OK(1)'),
 chkB('チーム名を変えても権限は変わらない','true'),
 # 迂回の試み: 許可ポリシーを足してもRESTRICTIVEで止まる
 ('postgres','try','誤って全許可のポリシーが追加された想定',"create policy \"test allow all\" on player_availability for all using (true) with check (true)",'OK(0)'),
 ('U1','val','全許可ポリシーがあってもAは利用不可のまま(RESTRICTIVE)','select count(*)::text from player_availability',"0"),
 ('U1','try','全許可ポリシーがあっても登録不可', av(A,PA1,'2026-12-09',1),'42501'),
 ('postgres','try','テスト用ポリシーを削除','drop policy "test allow all" on player_availability','OK(0)'),
 # 解約済み → チーム削除できる・記録は残る
 ('postgres','val','解約済み(ended)',f"""select billing_upsert_subscription(jsonb_build_object('mode','live','team_id','{B}','feature_key','schedule','owner_user_id','{U['U2']}','stripe_customer_id','cus_B','stripe_subscription_id','sub_B1','stripe_price_id','price_live','unit_amount',200,'status','canceled','current_period_start',now()-interval '30 days','current_period_end',now(),'ended_at',now(),'fetched_at',now()+interval '6 seconds'))""",'ok'),
 ('postgres','try','二重契約もStripe側で解約済みにする',"update team_subscriptions set status = 'canceled' where stripe_subscription_id = 'sub_B2'",'OK(1)'),
 ('postgres','try','申し込み手続き中にする',f"insert into billing_checkout_sessions(mode, team_id, feature_key, owner_user_id, stripe_price_id, status, terms_version, privacy_version) values ('live','{B}','schedule','{U['U2']}','price_live','open','2026-12-01','2026-09-08-2')",'OK(1)'),
 ('postgres','try','申し込み手続き中のチーム削除は拒否',f"delete from teams where id = '{B}'",'P0001'),
 ('postgres','try','同じチームで2件目の申し込みは作れない',f"insert into billing_checkout_sessions(mode, team_id, feature_key, owner_user_id, stripe_price_id, status, terms_version, privacy_version) values ('live','{B}','schedule','{U['U1']}','price_live','creating','2026-12-01','2026-09-08-2')",'23505'),
 ('postgres','try','申し込みを期限切れにする',f"update billing_checkout_sessions set status = 'expired' where team_id = '{B}'",'OK(1)'),
 ('postgres','try','契約終了済みのチームは削除できる',f"delete from teams where id = '{B}'",'OK(1)'),
 ('postgres','val','削除後も契約の記録とチーム名は残る',"select count(*)::text || ',' || max(team_name_snapshot) from team_subscriptions where stripe_customer_id like 'cus_B%'",'2,TEAM B (renamed)'),
]
print(block(phase, T[phase]))
