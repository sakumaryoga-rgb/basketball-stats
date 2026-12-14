(DB・PWA・規約・いいね・お知らせ・依存関係を main から変えていないこと、変更はカレンダー形式の回答の選択だけ)。
- 静的な確認(v2# ローカルの本番相当環境での検証

本番のSupabaseとは別に、手元のPostgreSQL・PostgRESTでSupabaseと同じ権限構成(anon / authenticated / service_role、
auth.uid()、publicスキーマの既定権限)を再現し、migrationとサーバーAPIを検証する。本番DB・本番Stripeには接続しない。

必要なもの: PostgreSQL 15以上(`brew install postgresql@17`)、PostgREST(`brew install postgrest`)、Node.js、Python 3。

```bash
bash tests/db/cluster.sh start                 # ローカルのPostgreSQLを起動(ポート55432)

bash tests/db/run_billing_rls.sh               # migration 036/037 のRLS・権限・期限・集計・ロールバックの検証
BASE_VARIANT=full bash tests/db/run_billing_rls.sh  # 同上。032〜035をそのまま適用した状態(既定は本番と同じくadmin_daily_games_by_typeが無い状態)
bash tests/db/verify_roundtrip.sh              # 036→037の連続適用と037→036のロールバック: 既存データ・集計関数・スキーマが適用前と一致するか(両方の状態で)
bash tests/billing/setup_stack.sh              # 036〜040を適用したDB + PostgREST(ポート3901)
node tests/billing/e2e.mjs                     # 申し込み・Webhook・管理APIの結合テスト(フェイクのStripe)
bash tests/billing/setup_stack.sh && node tests/billing/phase1.mjs   # 第1段階(Stripe・事業者情報・規約が未設定)の確認
bash tests/billing/setup_stack.sh && npm run build && node tests/billing/admin-ui.mjs   # 管理画面をChrome(ヘッドレス)で実際に操作する確認(無料開放・テスト専用の指定・失敗時の表示と記録)
bash tests/db/test_practice_sessions.sh        # migration 040(練習(親)・練習と公式戦の出欠): 既存データ(同じチーム・同じ開催日だけ・公式戦は含めない・記録が変わらない)、適用の中の自己確認、確認SQL、トリガー、出欠(重複・同じ日の練習と公式戦・チーム/種類/ゲスト)、メニュー単位の出欠の書き込み拒否、共有リンク(039以前のリンクは広げない・IDの種類の混同)、緊急停止の状態の維持、保存期間、ロールバック中の変更と再適用、運用SQL(チームIDで限定したダミー出欠の削除・ロック・040の状態)、通常画面からの保存の照合・保存期間・同時変更、ロールバック中の040以降のリンクの範囲、確認SQLの実行権限の個別確認、完全な削除。M040=/R040=/D040= で別の版を検証できる
WITH_040=1 bash tests/db/test_retention.sh     # 040で置き換えた削除処理でも、参加できる日時・出欠の削除が同じか
bash tests/db/test_schedule_share.sh           # migration 039(スケジュール共有リンク): 範囲・無効化・期限切れ・機能利用権限の失効・呼び出し回数の上限・不正なリクエスト・ユーザーと所属が増えないこと・削除処理・ロールバック
WITH_039=1 bash tests/db/test_retention.sh     # 039で置き換えた削除処理でも、参加できる日時・出欠の削除が038と同じか
bash tests/db/test_retention.sh                # migration 038(参加できる日時・出欠の保存期間1年): 境界・うるう年・冪等性・権限・対象外データ
node tests/schedule/unit.mjs                   # スケジュール調整の計算(2時間ブロックと既存データの互換・予定の配置・日付タップの行き先・人数の上限なし)
node tests/schedule/ui.mjs                     # スケジュール画面の部品をiPhone相当の画面・タッチ操作で確認(ブロック入力・予定ブロック・出欠のメンバー切り替え・スクロール)
bash tests/billing/setup_stack.sh && node tests/schedule/practice.mjs  # PRACTICE: 日付・場所だけで練習を作成、練習の画面からスクリメージ・シューティングを作成(日付の再入力なし)、結果の表示、出欠は回答があるときだけ、編集・削除、カレンダーの凡例、公式戦(作成時の時刻・試合詳細の出欠・SCHEDULE・削除)、040の適用前の表示
bash tests/billing/setup_stack.sh && node tests/schedule/share.mjs  # 共有リンクの画面(ログイン情報なし・LINEのUser-Agent)と共有の設定: 表示範囲・保存・SCHEDULEとの同期・連続操作・無効化・期限切れ・匿名ユーザーが増えないこと・トークンが通信のURLや端末に残らないこと
bash tests/billing/setup_stack.sh && node tests/schedule/live.mjs   # 実際のSCHEDULE画面: 即時反映・座標でのタップ判定(境界付近・高速連続・スクロール)・終日ボタンの3段階・入力中は保存しない・提出(二重送信なし・低速通信・失敗と再提出・取り直しとの競合)・出欠の提出と予定変更時の扱い
bash tests/billing/setup_stack.sh && node tests/schedule/input.mjs  # 入力方式: なぞる操作・入力中は保存しない・提出(一部失敗・再提出)・選手の切り替えと画面離脱の確認・通常画面の提出完了

bash tests/db/cluster.sh stop
```

Stripeのテストモードで実際の連携を確認する手順は `tests/billing/real-stripe.mjs` の先頭のコメントを参照
(Stripe CLI の `stripe listen` でWebhookをローカルへ転送する。本番キーでは実行できない)。

管理画面をローカルで確認する場合は `npm run build` のあと `node tests/billing/devserver.mjs`
(http://localhost:5300/admin、パスワードは既定で `admin-pass`)。

## 正式リリース(v23.4.0)の確認

- 練習・大会の予定の判定・カレンダーの参加可能人数(v23.4.3): `node tests/schedule/practice_status.mjs`
- 静的な確認(v23.4.3): `node tests/release/static_checks_23_4_3.mjs`(DB・PWA・規約・いいね・お知らせ・依存関係を main から変えていないこと、変更は予定の判定・人数バッジだけ)。
- カレンダー形式の回答の選択(v23.4.2): `node tests/schedule/calendar_answer.mjs`
- 静的な確認(v23.4.2。リリース済み・他のバージョンでは対象外): `node tests/release/v23.4.2/static_checks_release.mjs`(DB・PWA・規約・いいね・お知らせ・依存関係を main から変えていないこと、変更はカレンダー形式の回答の選択だけ)。
- 静的な確認(v23.4.1。リリース済み・他のバージョンでは対象外): `node tests/release/v23.4.1/static_checks_release.mjs`(Migration 036〜045・041 の修復の不変性・046 と 047 の分離・いいねの既定の無効・ポリシー新版の版と施行日・PWA・依存関係)。
- v23.4.0(リリース済み)の確認: `node tests/release/v23.4.0/static_checks_release.mjs`(v23.4.0 の作業ツリーでだけ実行する。ほかのバージョンでは「対象外」と表示して終了する)。
  事前周知(v23.3.3)の確認は `tests/announcements/static_checks_notice.mjs`(main で実行)。
- 回帰テストは Migration 036〜045 だけを適用したローカルDBで行う(046 は適用しない)。いいね(046)のテストは別に実行する
  (`tests/db/test_announcement_likes.sh`、`VITE_ANNOUNCEMENT_LIKES=enabled` でビルドする `tests/announcements/likes_share_*.mjs`)。
- 共有リンクのセキュリティ: `node tests/security/share_links_api.mjs` → `node tests/security/share_links_ui.mjs`(同じDBで、この順に実行)。
  非公開のチーム情報にアクセスできる問題が検出された場合は、解消するまで正式リリースを保留する。
- 自動削除の運用SQL: `bash tests/db/test_retention_ops.sh`(supabase/ops/retention/ の R01〜R11・R08a)。
- 有料機能利用規約・特定商取引法に基づく表記は既定で非公開。公開時の画面を確かめる場合だけ `VITE_PAID_LEGAL_DOCS=public` でビルドする。
