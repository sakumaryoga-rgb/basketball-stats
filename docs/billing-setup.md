# 有料拡張機能(スケジュール調整・出欠管理)のリリースと運用手順

チーム単位の有料拡張機能を、2段階でリリースするための手順書。
(2026-12-07: 料金・課金の単位・提供開始日は未定。以前の「月額200円」の方針は撤回済み。以下の手順の料金は、決定後の値に読み替える)
チームのUUID・APIキー・シークレット・パスワードはこのファイルにもチャットにも書かない(公開リポジトリのため)。

## 0. 前提(環境)

- Supabaseは本番プロジェクトのみ。Vercel Previewも本番DBにつながっている。
- PreviewとDevelopmentには、Stripeのキーを設定しない。
  Previewからの申し込み・Webhook・Stripeに関わる操作は、サーバー側で拒否される(本番DBを守るため)。
- Stripeのテストモードは、手元のローカルDB(tests/)と Stripe CLI での結合確認にだけ使う。
- Tokyo Cometsは開発・テスト専用チーム(本番DB内の擬似的な開発環境)。WEST PALACEは実運用チーム。

## 1. リリースの全体像

### 第1段階: 限定先行リリース(Stripe・事業者情報・規約は未設定のまま)

| 項目 | 状態 |
|---|---|
| Tokyo Comets | 開発・テスト専用、無期限の無料開放 |
| WEST PALACE | 実運用、無期限の無料開放 |
| 一般チーム | 機能は非公開(表示されない)。新規契約の受付は停止 |
| Stripe | 本番・テストとも、Vercelには設定しない |

この状態で、無料開放チームだけが利用でき、一般チームはRLSにより参加可能日時・出欠を読み書きできず、
申し込みAPIも拒否されることを、ローカルの本番相当環境で確認している(`node tests/billing/phase1.mjs`)。

### 第2段階: 正式有料リリース

事業者情報・規約の確定、独自SMTP、Stripe本番の有効化と設定が揃ってから、
管理ダッシュボードで料金を作成し、公開・新規受付をオンにする。
次の受付条件がすべて揃うまでは、新規受付をオンにする操作も申し込みも、サーバー側で拒否される
(`api/_lib/billing-readiness.js`。/admin「有料機能」タブの準備状況で確認できる)。

| 受付条件 | 設定する場所 | trueにしてよい条件 |
|---|---|---|
| 事業者情報(販売事業者・運営統括責任者・メールアドレス) | `src/lib/businessInfo.js` | 運営者が公開内容を最終確認した(未記入・空文字は無効) |
| `disclosureProcessReady` | `src/lib/businessInfo.js` | 所在地・電話番号の開示請求に、書面または電子メールで遅滞なく応じられる体制が整った(請求の受付先・回答文面・本人確認の方法を決めた) |
| `PAID_TERMS_STATUS.final` | `src/lib/legal.js` | 有料機能利用規約の文面を運営者が最終承認した |
| `PRIVACY_PAID_SECTION_STATUS.final` | `src/lib/legal.js` | プライバシーポリシーの有料機能に関する記載((8)・Stripeへの提供)を運営者が最終承認した |
| `contractorEmailVerified` | `src/lib/billingLaunch.js` | 独自SMTPで、確認メールの送信・リンクでの確認・別端末からのログインが本番で動作した |
| `supportedEnvironmentsVerified` | `src/lib/billingLaunch.js` | 特商法の表記の動作環境(iPhoneのSafari・AndroidのChrome・パソコンのChrome)で実機確認した |
| Stripeのキー・Webhook署名シークレット・モードの一致・料金 | Vercel(Productionのみ)・/admin | 3-3・3-5の手順を終えた |

新規受付を止めても(受付条件が未完了に戻っても)、既存契約のWebhook処理・解約・返金・契約管理画面は止まらない
(受付条件と新規受付のフラグは申し込みAPIだけで使う。`tests/billing/e2e.mjs` の「受付停止中」の項目で確認している)。

## 2. 第1段階の手順

### 2-1. 管理画面の二段階認証(本番で管理操作を始める前に有効化)

1. 認証アプリに登録するシークレットを作る:
   `python3 -c "import base64,os;print(base64.b32encode(os.urandom(20)).decode())"`
2. Vercelの環境変数 `ADMIN_TOTP_SECRET` に設定する(Production・Preview の両方)
3. 認証アプリ(Google Authenticator等)に同じシークレットを手動で登録する(時間ベース・6桁・30秒)
4. 再デプロイ後、/admin のログインと重要な操作の再認証で6桁のコードが必要になる
   (シークレットを失った場合は、環境変数を変更して再登録する)

### 2-2. 本番migration適用前のバックアップ

Supabase Freeプランには自動バックアップがないため、適用前に手元へバックアップを取る。
036・037はテーブル・関数の追加と管理用集計関数の置き換えだけで、既存データは書き換えないが、念のため取得する。

1. Supabaseのダッシュボード → Project Settings → Database で接続文字列(Session pooler)とDBパスワードを確認する
   (不明な場合は再設定してよい。アプリはDBパスワードを使っていない)
2. 手元にPostgreSQLのクライアントを入れる: `brew install postgresql@17`
3. 取得(パスワードはその場で入力し、コマンド履歴に残さない):
   ```bash
   read -s PGPASSWORD && export PGPASSWORD
   URL='postgresql://postgres.<プロジェクトID>@aws-0-<リージョン>.pooler.supabase.com:5432/postgres'
   pg_dump "$URL" --format=custom --no-owner --no-privileges --schema=public -f basketball-public-$(date +%Y%m%d-%H%M).dump
   pg_dump "$URL" --format=custom --no-owner --no-privileges --data-only --table=auth.users --table=auth.identities -f basketball-auth-$(date +%Y%m%d-%H%M).dump
   unset PGPASSWORD
   ```
4. 確認: `pg_restore --list basketball-public-*.dump | head`(テーブル一覧が表示されればよい)
5. ファイルはリポジトリに入れず、安全な場所に保管する(個人情報を含む)
6. 復元が必要になったら、自分で上書きせずに相談する(多くの場合、一部のデータだけを戻す)

選手の写真・チームのアイコン(Storage)のファイルはDBの外にあり、migrationの影響を受けない。

### 2-3. migrationの適用(SQL Editor。必ずこの順番で)

| 順番 | ファイル | 内容 |
|---|---|---|
| 1 | `supabase/checks/036_precheck.sql` | 036適用前の確認 |
| 2 | `supabase/migrations/036_practice_schedule.sql` | スケジュール機能(この時点では誰も利用できない) |
| 3 | `supabase/checks/036_postcheck.sql` | 036適用後の確認 |
| 4 | `supabase/checks/037_precheck.sql` | **036を適用した後に**実行する037の事前確認 |
| 5 | `supabase/migrations/037_paid_features.sql` | 有料機能の基盤(機能は非公開・新規受付停止で作成) |
| 6 | `supabase/checks/037_postcheck.sql` | 037適用後の確認 |

各ファイルは1つのトランザクションで、途中で失敗した場合は何も変更されない(5秒でロックを取れない場合も失敗させる)。
問題があったときのロールバックは `supabase/rollbacks/` の037 → 036の順。登録済みのデータを消すため、まずアプリ側の切り戻しを優先する。

### 2-3b. スケジュールデータの保存期間(migration 038)

参加できる日時(player_availability)と出欠(practice_attendance)を、対象日(出欠は練習予定の開催日)から1年を経過したら
毎日自動で削除する。それ以外のデータ(練習・試合の記録、スタッツ、選手、チームなど)は削除しない。
自動実行には Supabase の pg_cron(全プランで利用可・追加費用なし)を使う。Vercel のCronや外部サービスは使わない。

1. **038の適用**(SQL Editor。036・037の後): `supabase/checks/038_precheck.sql` → `supabase/migrations/038_schedule_retention.sql` → `supabase/checks/038_postcheck.sql`。
   この時点では関数と実行記録のテーブルができるだけで、削除はまだ始まらない
2. **削除対象の件数を確認**(読み取りのみ): `select * from app_private.count_expired_schedule_data();`
3. **バックアップ**(自動削除で消えたデータは、migrationのロールバックでは戻らないため):
   ```bash
   read -s PGPASSWORD && export PGPASSWORD
   URL='postgresql://postgres.<プロジェクトID>@aws-0-<リージョン>.pooler.supabase.com:5432/postgres'
   pg_dump "$URL" --format=custom --data-only --no-owner --table=public.player_availability --table=public.practice_attendance -f schedule-$(date +%Y%m%d).dump
   unset PGPASSWORD
   ```
   (2-2のpublicスキーマ全体のバックアップにも含まれる。ファイルは個人情報を含むためリポジトリに入れない)
4. **自動削除の開始**(承認後): `supabase/ops/038_enable_retention_job.sql` を実行(毎日 03:30 日本時間)。
   開始の前後の確認・dry_run・停止の判断は `supabase/ops/retention/`(R01〜R11)と `docs/release/formal-release-23.4.0.md`「自動削除」の手順に従う。
   改定後のプライバシーポリシー(2026年12月9日施行)は「毎日自動で削除します」としているため、正式リリースの後、対象のデータが生じる前
   (最も早いのは、正式リリースの1年後。過去の日付に入力された参加できる日時がある場合はそれより前)に開始する
5. **実行状況の確認**: `supabase/ops/038_retention_status.sql`(削除件数・失敗時のエラーコードとメッセージ・次回の対象件数)
6. **停止**: `supabase/ops/038_disable_retention_job.sql`(関数・記録は残す)。038ごと戻す場合は `supabase/rollbacks/038_schedule_retention_rollback.sql`

**削除したデータを戻す必要がある場合**
1. 先に 6 で自動削除を止める(止めないと、戻した1年より前のデータが翌日また削除される)
2. 3 のバックアップから、必要な範囲を一時テーブルに戻してから本テーブルへ入れる(自分で上書きせず相談する)。
   選手・練習予定が既に削除されている行は、外部キーの制約で戻せない

### 2-3c. スケジュール共有リンク(migration 039)

LINE等で送るリンク(`https://basketball-stats-mu.vercel.app/s#トークン`)から、ログインせずに練習予定の確認・参加できる日時の入力・出欠の回答をする機能。
リンクを開いても匿名ユーザー(auth.users)・チーム所属(team_members)は作られず、既存のRLSも変えない。
共有用の関数が呼ばれるたびに、トークン・無効化・有効期限・機能利用権限・共有範囲・1日の呼び出し回数(1共有あたり5000回)を確認する。
039は038の削除処理を置き換えるため、**038の適用が前提**(順番: 036 → 037 → 038 → 039)。

1. **038の適用状況の確認**(読み取りのみ): `supabase/checks/038_applied_status.sql`
   - 1の4項目がすべて true → 038は適用済み。2へ
   - すべて false → 038は未適用。先に 2-3b の 1(038の確認SQL → 本体 → 確認SQL)を行う(自動削除の開始は別に承認を取る)
2. **039の適用**(SQL Editor): `supabase/checks/039_precheck.sql`(has_036・has_037・has_038 = true、share_table = false) →
   `supabase/migrations/039_schedule_share.sql` → `supabase/checks/039_postcheck.sql`(share_functions = 6、purge_replaced = true、
   実行権限・RLSの期待値はファイル内のコメントのとおり。既存のRLSポリシーの数がprecheckと同じ)
3. **Previewでの確認**(Tokyo Cometsだけで行う): SCHEDULEの右上の共有アイコンが表示される(039適用前は表示されない)。
   リンクを作成し、iPhoneのSafari・LINE内ブラウザ・ホーム画面のPWAがある状態で開いて回答できること、
   SCHEDULE・PRACTICEに反映されること、無効化すると開けなくなることを確かめる
4. **自動削除**: 038の自動削除(pg_cron)を開始済みなら、同じジョブが期限切れ・無効化から30日を過ぎた共有リンクも削除する(追加の設定は不要)。
   未開始なら、開始するまで共有リンクは削除されない(リンク自体は有効期限を過ぎると使えなくなる)。実行記録の `shares_deleted` に件数が残る
5. **ロールバック**: `supabase/rollbacks/039_schedule_share_rollback.sql`(共有リンクと関数を削除し、削除処理を038の定義に戻す。
   共有リンクから保存された回答は既存のテーブルに残る)。038もロールバックする場合は、039のロールバックを先に行う

共有リンクの運用:
- 発行・無効化・削除はアプリ内(SCHEDULEの共有アイコン →「発行済みのリンク」)で、チームのメンバーが行う
- 緊急停止(全チーム・データは残す): `supabase/ops/039_disable_share_links.sql`(共有用の関数6つの実行権限を外す。
  リンクの閲覧・回答・発行がすぐに止まり、SCHEDULEの共有アイコンも消える)。再開は `supabase/ops/039_enable_share_links.sql`
- 特定のチームのリンクだけを止める: `update schedule_shares set revoked_at = now() where team_id = '<team id>' and revoked_at is null;`
  (無効化したリンクは再開できない。機能利用権限を外したチームのリンクも、その時点で使えなくなる)
- 共有リンク経由の利用は匿名ユーザーを作らないため、管理ダッシュボードのDAU・WAU・MAUには含まれない

### 2-3d. 練習(親)の下にスクリメージ・シューティングをまとめる構造・練習と公式戦の出欠(migration 040)

PRACTICEで「練習(日付・場所・任意の時刻)」を作り、その中でスクリメージ・シューティングを記録する構造にする。
既存のスクリメージ・シューティングは、同じチーム・同じ開催日ごとに1つの練習にまとめる(games の行・ID・記録は変更しない)。
出欠の対象は「練習(親)」と「公式戦」だけ(event_attendance)。スクリメージ・シューティング単位の出欠は廃止し、古いバージョンのアプリからの書き込みはDBで拒否する。
これまでの出欠(practice_attendance)はすべて動作確認用のダミーデータのため、新しい出欠へは移さない(運営者の承認後に運用SQLで削除する)。
スケジュール共有リンクの関数・保存期間の関数も置き換える(シグネチャ・実行権限・緊急停止の状態は変えない)。
040の前に発行した共有リンクは、040の後は予定(出欠の対象)が表示されない(範囲を広げないため)。出欠を集めているリンクは無効化して再発行する。
040は既存データが変わっていないことを適用の中で確かめ、違えば適用全体を取り消す。
自動削除(pg_cron)は開始しない。順番: 036 → 037 → 038 → 039 → 040。

1. **適用状況の確認**(読み取りのみ): `supabase/checks/040_applied_status.sql`(未適用なら practice_sessions_table = false)
2. **実行前の確認**: `supabase/checks/040_precheck.sql` の 'TEST_TEAM_UUID' を Tokyo Comets のチームIDに書き換えて実行する(チームIDはリポジトリに保存しない)。
   has_039 = true、already_040 = false、test_team_ok = true、attendance_outside_test_team = 0、attendance_inconsistent = 0、
   attendance_blocking_040 = 0/0 または 0/1 であること(そうでなければ 040 は適用の最初で止まる。Tokyo Comets が開発・テスト専用チームに
   指定されていない場合は /admin で指定する)。active_share_links_with_events(再発行が必要なリンク)の数を控える。
   あわせて `supabase/checks/040_integrity_snapshot.sql`(結果を保存する)
3. **バックアップ**(2-2 と同じ。public スキーマ全体)
4. **適用**(SQL Editor): `supabase/migrations/040_practice_sessions.sql`
5. **実行後の確認**: `supabase/checks/040_postcheck.sql`(期待値はファイル内のコメント)と、`040_integrity_snapshot.sql` をもう一度実行し、2 の結果と全列が同じこと
   (差が出た場合は、その間にアプリで記録・回答の操作がなかったかを確かめる。040自体の変更でないことは適用の中で確認済み)
6. **ダミーの出欠の削除**(承認後): `supabase/ops/040_delete_test_practice_attendance.sql` の 'TEST_TEAM_UUID' を Tokyo Comets のチームIDに書き換え、
   まず 'dry_run' のまま実行して target_rows を確認し、'delete' に書き換えて実行する(deleted_rows = target_rows、remaining_rows = 0)。
   040が正常に適用された状態でのみ実行でき、ほかのチームの出欠・不整合な参照があれば止まる。参加可能時間・新しい出欠・試合・スタッツは削除しない
7. **共有リンクの再発行**: 2 で控えた出欠を含む有効なリンクを、SCHEDULEの共有の管理から無効化し、新しく発行して送り直す
8. **アプリの公開**: 040 の適用後に main へマージする(040 の適用前に公開すると、練習の作成・SCHEDULEが使えない。PRACTICEは開催日ごとにまとめた表示になる)
9. **ロールバック(緊急時)**: `supabase/rollbacks/040_practice_sessions_rollback.sql`(トリガーとメニュー単位の出欠の書き込み拒否を外し、共有リンクの関数を039に戻す。
   練習・新しい出欠・対応関係・保存期間の関数は残す。緊急停止の状態は変えない)。040以降に発行したリンクは、ロールバック中は予定の閲覧・出欠の回答を拒否する
   (参加可能時間はリンクの範囲内で使える)。再適用すると、040以降のリンクは元の範囲で使え、ロールバック中の変更(メニューの作成・開催日の変更)も練習に整える。
   `040_practice_sessions_drop_objects.sql` は元に戻せない完全な削除で、通常の緊急ロールバックには使わない(ロールバックの後、バックアップを取ってからだけ実行できる。
   040以降に発行したリンクは無効化してから列を削除する)
10. **保存期間の状況確認**: `supabase/ops/040_retention_status.sql`(pg_cron が未インストールでも実行できる。読み取りのみ)

### 2-4. アプリの公開と初期設定

承認後に main へマージしてProductionに反映し、本番の /admin で次を行う
(「チーム権限」タブでチーム名またはteam IDを検索し、アイコン・作成日・team IDで対象を確かめてから操作する)。

| チーム | 区分 | 無料開放 |
|---|---|---|
| Tokyo Comets | 「開発・テスト専用に指定」 | 開発者チーム・無期限 |
| WEST PALACE | 通常チーム(実運用)のまま | 開発者チーム・無期限 |

「有料機能」タブの公開・新規受付はオフのまま。料金も作らない。

第1段階から、無料開放チームのメンバーの参加できる日時・出欠を取得し始めるため、次をリリースに含める。
**利用規約・プライバシーポリシーの版数を変える(TERMS_VERSION 2026-12-07・PRIVACY_VERSION 2026-12-07-3。2026-12-07-2 は事前にお知らせした版で施行しない)ため、正式リリース(v23.4.0)の本番反映の時点で、
既存の利用者全員に再同意を求める**(チームに参加済みの利用者は ReconsentGate、未参加の利用者はオンボーディング。版数の違いで自動的に表示され、別の切り替えはない)。
お知らせ・規約の各ページ(版ごとのURLを含む)では再同意の画面を出さない(`src/lib/reconsentExempt.js`)。
(以前の「PRIVACY_VERSION は変えないため再同意は求めない」という方針は、2026-12-07 の改定で変更した)
- 利用規約・プライバシーポリシーの改定(最終更新日 `*_UPDATED_LABEL` = 文書を更新した日、施行日 `LEGAL_EFFECTIVE_LABEL` = 正式アップデートの実施日。
  実施日が 2026年12月9日からずれた場合は、施行日を実際の実施日に変える。版数は変えない)
- スケジュール画面のお知らせ(保存する情報・利用目的・チーム内で共有される範囲。`src/components/schedule/ScheduleDataNotice.jsx`)
リリース後、Tokyo Cometsで動作を確認する(Previewで確認する場合も、変更はTokyo Cometsに限る。
Previewでは開発・テスト専用チーム以外のスケジュールは閲覧のみ)。

## 3. 第2段階(正式有料リリース)の準備

### 3-1. 独自SMTP(契約者のメール確認・アカウント復旧に必要)

Supabase標準のメール送信は、プロジェクトのチームメンバー以外のアドレスに送れず、送信数の上限もごく小さい。
契約者のメール確認(必須)と、別端末からの契約管理のログインに使うため、一般の新規受付を始める前に独自SMTPを設定する。
無料の利用者・一般メンバー・無料開放チームには、引き続きメール登録を求めない。

| 候補 | 費用 | 条件・特徴 |
|---|---|---|
| Gmail(既存の問い合わせ用アドレス)のSMTP | 0円 | 独自ドメイン不要。Googleアカウントの2段階認証とアプリパスワードが必要。送信元は Gmail アドレスになる。1日あたりの送信上限あり(個人アカウント向けの用途) |
| Resend | 無料枠: 月3,000通・1日100通 | 送信元に独自ドメインの認証(DNS設定)が必要。到達率・管理画面がよい |
| Brevo | 無料枠: 1日300通 | 送信元ドメインの認証が基本。マーケティングメールと送信枠を共有 |

推奨: 独自ドメインがない現状では、まず Gmail のSMTPで始め、独自ドメインを用意したら Resend に切り替える
(どちらも月額固定費0円。サービスの登録は承認後に行う)。

設定手順(Gmailの場合):
1. 問い合わせ用のGoogleアカウントで2段階認証を有効にし、「アプリパスワード」を作成する
2. Supabase → Authentication → Emails → SMTP Settings で「Enable custom SMTP」をオンにし、
   ホスト `smtp.gmail.com`・ポート `465`・ユーザー名(Gmailアドレス)・パスワード(アプリパスワード)・送信者名「BASKETBALL STATS」を入力する
3. Authentication → Rate Limits で、メール送信の上限を運用に合う値(例: 1時間あたり30通程度)にする
4. Authentication → Sign In / Providers: Email を有効、「Confirm email」をオン、「Allow anonymous sign-ins」はオンのまま
5. Authentication → URL Configuration: Site URL を `https://basketball-stats-mu.vercel.app`、
   Redirect URLs に `https://basketball-stats-mu.vercel.app/**` を追加
6. Authentication → Emails のテンプレート「Change Email Address」「Magic Link」を日本語にする
7. 確認: Tokyo Cometsのメンバーとして、最終確認画面から自分のメールアドレスに確認メールを送り、
   リンクを開いて「確認済み」になることを確かめる(この時点では申し込みはできない)

Resendに切り替える場合は、Resendで独自ドメインを認証したうえで、ホスト `smtp.resend.com`・ポート `465`・
ユーザー名 `resend`・パスワード(ResendのAPIキー)に置き換える。

### 3-2. Stripeアカウントとテストモード

1. https://dashboard.stripe.com/register でアカウントを作成し、メールアドレスを確認する
2. テスト環境(サンドボックス)を開く(本番の審査を受けなくても使える)
3. テストモードで次を設定する:
   - 顧客ポータル: 解約は「期間の終わりに解約」、支払い方法の更新は許可、プラン変更は無効、請求履歴は表示
   - Checkoutの利用規約URL: `https://basketball-stats-mu.vercel.app/legal/paid-terms`(申し込み時の同意を必須にしているため必要)
   - 支払いの再試行(Smart Retries): 2週間以内に再試行し、すべて失敗したら「サブスクリプションをキャンセル」
   - メール: 支払い失敗・カードの期限切れ・領収書のメールを有効にする
4. テストモードの「開発者 → APIキー」でシークレットキー(sk_test_...)を確認する(チャット・リポジトリには貼らない。Vercelにも設定しない)
5. Stripe CLI を入れてログインする: `brew install stripe/stripe-cli/stripe` → `stripe login`
6. ローカルでの結合確認(本番DB・Vercelは使わない)。手順は `tests/billing/real-stripe.mjs` の先頭のコメント:
   - `stripe listen --forward-to http://localhost:5300/api/stripe-webhook` が表示する whsec_... を使う
   - 料金の作成 → 契約と決済 → 解約予定 → 返金 → テストクロックでの支払い失敗 を確認する
   - テストモードではStripeのダッシュボードにWebhookのエンドポイントを登録する必要はない(Stripe CLIが転送する)

### 3-3. Stripe本番の有効化と設定(承認後)

1. 「アカウントを有効化」から、事業形態・本人確認書類・入金先口座・特定商取引法に基づく表記のURL・商品の説明を登録して審査を受ける
2. 本番モードでも 3-2 の 3. と同じ設定を行う
3. 本番モードでWebhookのエンドポイントを登録する: URL `https://basketball-stats-mu.vercel.app/api/stripe-webhook`、イベントは下記
4. Vercelの Production 環境だけに `STRIPE_SECRET_KEY`(sk_live_...)と `STRIPE_WEBHOOK_SECRET`(本番エンドポイントの署名シークレット)を設定して再デプロイ

Webhookで購読するイベント:
- checkout.session.completed / checkout.session.expired
- customer.subscription.created / updated / deleted / paused / resumed
- invoice.paid / invoice.payment_succeeded / invoice.payment_failed / invoice.voided / invoice.marked_uncollectible
- charge.refunded / charge.refund.updated

テストと本番の混在防止: キーの種類(sk_test_ / sk_live_)と本番DBの設定(billing_settings.entitlement_mode = live)が一致しないと、
申し込み・料金作成・同期はすべて止まる。テストモードの契約は本番DBでは利用権限にならない。

### 3-4. Vercelの商用利用条件

VercelのHobbyプランは利用規約で個人・非商用の利用に限られる。有料機能の提供(第2段階)の前に、
Proプラン(1ユーザー月20ドル)へ移行する(第1段階は無料開放のみで課金しないが、扱いに迷う場合は早めの移行を検討する)。

### 3-5. 公開・新規受付の開始

1. 1章の受付条件の表のうち、コードで管理する項目を記入・trueにする(コード変更→運営者の承認→リリース)
2. 本番の /admin「有料機能」タブで料金(決定後の金額)を作成する。商品の説明(Stripe Checkoutの注文内容に表示)も自動で設定される
3. Stripe Checkoutの表示をテストモードで確認する: 注文内容(月額・自動更新・1年間の目安・無料期間なし)、
   申し込むボタン付近の説明(対象チーム・解約・返金・ボタンで決済されること)、規約・プライバシーポリシー・特商法の表記への同意、戻るボタン
4. 準備状況がすべて「✓」になったことを確認する
5. 「公開」をオン → 「新規契約の受付」をオン

## 4. 日常の運用(管理ダッシュボード /admin)

- 無料開放の付与・期限変更・解除、開発・テスト専用の指定・解除: 「チーム権限」
- 公開・新規受付・提供停止(メンテナンス)・猶予日数・料金、新規受付の準備状況: 「有料機能」
- 契約の確認・Stripeとの再同期・契約者の引き継ぎ: 「契約」(返金はStripeの管理画面で行う)
- Webhookの失敗の確認と再処理・手数料の同期: 「決済連携」
- 売上・MRR・ARR・解約率など: 「売上」(開発・テスト専用チームの除外/含めるを画面上部で切り替え)
- すべての更新は理由の入力が必要で「操作履歴」に残る。料金変更・提供停止・契約者の引き継ぎは直前の再認証が必要。
  Previewから行った操作は「admin(preview)」と記録される。

## 5. 有料機能の一時停止と提供終了

### 一時的な停止(メンテナンス・障害)
- /admin「有料機能」の「機能の提供」をオフにする。契約者・無料開放を含む全チームが使えなくなる
- **Stripeの継続課金(毎月の自動決済)は止まらない。** 停止が長期間になった場合は、有料機能利用規約 第11条に従い、期間に応じた返金を検討する
- 復旧したら「機能の提供」をオンに戻す

### 恒久的な提供終了
有料機能利用規約 第11条(合理的な期間を設けて事前に告知し、提供終了以降の自動更新と継続的な課金を停止する)に従い、次の順で行う。
アプリには自動で契約を解約する機能はなく、Stripeの管理画面で手動で解約する。

1. **新規契約の受付を停止する**: /admin「有料機能」の「新規契約の受付」をオフ(必要に応じて「公開」もオフ)
2. **申し込み途中のCheckout Sessionを確認・終了する**: 申し込み画面は作成から31分で自動的に期限切れになるため、受付停止から31分以上たってから、
   DBで `select id, stripe_session_id, status, expires_at from billing_checkout_sessions where status in ('creating','open');` が0件であることを確認する。
   残っている場合は、Stripeの管理画面でそのセッションの状態を確認し、未完了なら期限切れにする(API: `POST /v1/checkout/sessions/{id}/expire`)。
   受付停止の直前に完了した申し込みがあれば、3以降の対象に含める
3. **既存契約者へ提供終了を告知する**: 提供終了日・最終の請求日・返金の有無・データの扱いを、アプリ内のお知らせと契約者のメールアドレス(Stripeの顧客情報)で、合理的な期間(目安: 1か月以上)前に知らせる
4. **支払い済み期間と提供終了日を考慮する**: 提供終了日を、各契約の支払い済み期間の終わり以降にするか、終了日より後の期間分を返金するかを決める
5. **Stripeの管理画面で対象契約を解約する**: 「Billing → Subscriptions」で対象機能の契約を絞り込み、
   支払い済み期間の終わりで解約(期間終了時にキャンセル)または提供終了日に即時解約する
6. **必要に応じて返金する**: 即時解約で未提供期間が残る場合は、該当の請求から返金する(Stripeの管理画面「Payments」から)
7. **次回請求が発生しないことを確認する**: 各契約が「キャンセル済み」または「期間終了時にキャンセル」になり、次回の請求予定(Upcoming invoice)がないことを確認する
8. **Webhookによる契約状態の同期を確認する**: /admin「決済連携」で customer.subscription.updated / deleted が失敗なく処理されたことを確認し、失敗があれば再処理する
9. **管理ダッシュボードで契約終了を確認する**: /admin「契約」で対象契約が解約予定・終了になっていること(必要なら「Stripeと再同期」)を確認する
10. **有料機能の提供を停止する**: 提供終了日に「機能の提供」をオフにする(無料開放チームの扱いも決めておく)

## 6. 不整合・障害時の対応

| 状況 | 対応 |
|---|---|
| Webhookの処理に失敗した | 「決済連携」で失敗したイベントを再処理(Stripeも自動で再送する) |
| 契約の状態がStripeと違う | 「契約」の詳細から「Stripeと再同期」 |
| Stripeで料金を作ったのにDBに無い | 「有料機能」の「Stripeの料金を取り込む」 |
| 二重契約 | 後の契約は自動で即時解約される。返金はStripeの管理画面で個別に行う |
| アプリの不具合 | まずアプリ(main)を一つ前のタグへ戻す。DBのロールバックSQLは登録済みデータを消すため、必要な場合だけ使う |
| DBのデータを失った | 2-2のバックアップから、相談のうえ必要な範囲を復元する |
