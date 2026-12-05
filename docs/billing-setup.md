# 有料拡張機能(Stripe)の準備と運用手順

スケジュール調整・出欠管理(月額200円・税込・チーム単位)を提供するための準備と、日常の運用手順。
チームのUUID・APIキー・シークレットはこのファイルに書かない(公開リポジトリのため)。

## 1. 全体の流れ

1. Stripe(テストモード)の設定とVercelの環境変数(Preview・Development)
2. 運営者が本番DBへ migration 036 → 037 を適用(SQL Editor。各実行前/実行後の確認SQLを使う)
3. Previewで確認(Tokyo Cometsで実DBとの連携確認。申し込み・決済はPreviewでは行えない)
4. 承認後に main へマージ → Production
5. 本番の管理ダッシュボード(/admin)で初期設定(下記「4. 初期設定」)
6. Stripeの本番モードの設定と、本番用の料金作成・新規受付の開始(承認後)

## 2. Stripe(テストモード)の設定

| 項目 | 設定 |
|---|---|
| 顧客ポータル(Customer Portal) | 解約: 期間の終わりに解約 / 支払い方法の更新: 許可 / プラン変更: 無効 / 請求履歴: 表示 |
| Checkoutの利用規約URL | `https://<ドメイン>/legal/paid-terms`(申し込み時に同意を必須にしているため、未設定だとCheckoutの作成がエラーになる) |
| 支払いの再試行(Smart Retries) | 2週間以内に再試行し、すべて失敗したら「サブスクリプションをキャンセル」 |
| メール | 支払い失敗・カードの期限切れ・領収書のメールを有効にする |
| Webhook | URL `https://<ドメイン>/api/stripe-webhook`、イベントは下記 |

Webhookで購読するイベント:

- checkout.session.completed / checkout.session.expired
- customer.subscription.created / updated / deleted / paused / resumed
- invoice.paid / invoice.payment_succeeded / invoice.payment_failed / invoice.voided / invoice.marked_uncollectible
- charge.refunded / charge.refund.updated

## 3. Vercelの環境変数

| 変数 | Production | Preview / Development |
|---|---|---|
| `STRIPE_SECRET_KEY` | 本番キー(承認後に設定) | テストキー(`sk_test_...`) |
| `STRIPE_WEBHOOK_SECRET` | 本番のWebhook署名シークレット | テストのWebhook署名シークレット |
| `ADMIN_TOTP_SECRET`(任意) | 認証アプリ用のBase32シークレット。設定すると管理画面のログインと重要操作で6桁コードが必要になる | 同左 |
| `BILLING_PREVIEW_DB` | 設定しない | 設定しない(Previewは本番DBにつながっているため、申し込み・Webhookは拒否される) |

テストと本番の混在防止:
- キーの種類(`sk_test_` / `sk_live_`)と、DBの `billing_settings.entitlement_mode`(本番DBは `live`)が一致しない場合、申し込み・料金作成・同期などはすべて止まる。
- テストモードの契約(mode = test)は、本番DBでは利用権限にならない。

## 4. 初期設定(migration適用後、管理ダッシュボードで行う)

/admin の「チーム権限」タブでチーム名または team ID を検索し、アイコン・作成日・team IDで対象を確かめてから操作する。

| チーム | 区分 | 無料開放 |
|---|---|---|
| Tokyo Comets | 「開発・テスト専用に指定」 | 開発者チーム・無期限 |
| WEST PALACE | 通常チーム(実運用)のまま | 開発者チーム・無期限 |

「有料機能」タブで料金(月額200円)を作成し、準備が整ったら「新規契約の受付」をオンにする。
特定商取引法に基づく表記(`src/lib/businessInfo.js`)と有料機能利用規約の文面が確定するまでは、新規受付をオンにしない。

## 5. 決済のテスト

- 本番Stripeで架空の決済はしない。テストモードのテストカードだけを使う。
- Previewは本番DBにつながっているため、申し込み・Webhookの処理は行われない。決済まで含めた確認は次のどちらかで行う。
  - ローカルの検証環境(PostgreSQL + PostgREST + 実際のAPIハンドラー)に Stripe CLI で Webhook を転送する
    (`stripe listen --forward-to http://localhost:<port>/api/stripe-webhook` で表示される署名シークレットを `STRIPE_WEBHOOK_SECRET` に使う)
  - 将来、開発用のSupabaseプロジェクトを用意した場合は、PreviewをそちらにつないでBILLING_PREVIEW_DB=devを設定する
- 自動更新・期限切れ・支払い失敗は、Stripeのテストクロック(Test clocks)で時間を進めて確認する。

## 6. 日常の運用(管理ダッシュボード)

- 無料開放の付与・期限変更・解除、開発・テスト専用の指定・解除: 「チーム権限」
- 公開・新規受付・提供停止(メンテナンス)・猶予日数・料金: 「有料機能」
- 契約の確認・Stripeとの再同期・契約者の引き継ぎ: 「契約」(返金はStripeの管理画面で行う)
- Webhookの失敗の確認と再処理・手数料の同期: 「決済連携」
- 売上・MRR・ARR・解約率など: 「売上」(開発・テスト専用チームの除外/含めるを画面上部で切り替え)
- すべての更新は理由の入力が必要で、「操作履歴」に残る。料金変更・提供停止・契約者の引き継ぎは直前のパスワード再入力が必要。

## 7. 不整合が起きたときの復旧

| 状況 | 対応 |
|---|---|
| Webhookの処理に失敗した | 「決済連携」で失敗したイベントを再処理。Stripe側も自動で再送する |
| 契約の状態がStripeと違う | 「契約」の詳細から「Stripeと再同期」 |
| Stripeで料金を作ったのにDBに無い | 「有料機能」の「Stripeの料金を取り込む」 |
| 二重契約 | 後の契約は自動で即時解約される。返金はStripeの管理画面で個別に行う |
| アプリの不具合 | まずアプリ(main)を一つ前のタグへ戻す。DBのロールバックSQLは登録済みデータを消すため、必要な場合だけ使う |
