# basketball-stats

## コミット・プッシュのたびに行うこと

`main`にプッシュする変更(コード修正・機能追加を問わず)は、都度以下を行う。

1. `package.json`の`version`を、下の「バージョンの規則」に従って上げる(`package-lock.json` も同じ値にする。
   `npm version <バージョン> --no-git-tag-version` で両方が変わる)。
   このバージョンはハンバーガーメニュー下部に表示され(`src/lib/appVersion.js`)、
   ユーザーが実際に最新の変更を受け取れているかの目印にもなる。
2. バージョンを上げたコミットに`v<バージョン>`のgitタグを付け、
   `git push origin main --tags`でタグも一緒にプッシュする。
   これにより、後から特定バージョンへの切り戻し(`git checkout v23.0.2`等)が
   いつでもできる状態を保つ。

### バージョンの規則(BASKETBALL STATS 独自。2026-12-08 から)

`23.<メジャー>.<マイナー>` の3桁で管理する(一般的な Semantic Versioning とは異なる)。

- 左の桁(`23`): 固定。変えない(`24.0.0` などにしない)。
- 中央の桁: メジャーアップデート(正式リリース・大きな機能追加・規約の改定を伴うリリースなど)。1つ上げ、右の桁を `0` に戻す(例: 23.3.3 → 23.4.0)。
- 右の桁: マイナーアップデート(不具合の修正・小さな変更・切り戻しなど、上記以外の main への push)。1つ上げる(例: 23.4.0 → 23.4.1)。
- どちらにするか迷うときは運営者に確認する。リリース手順書(`docs/release/`)・タグ・テストのバージョンの表記も同じ値にそろえる。

## PWA更新機能を変更するとき

`vite.config.js` / `registerType` / Workbox設定 / `vite-plugin-pwa`のバージョン更新 /
Service Worker関連コード(`src/main.jsx`, `src/lib/swUpdate.js`) / 更新モーダル・バナーの
ロジック(`src/components/UpdatePrompt.jsx`) / `public/version.json` の
`minSupportedVersion` のいずれかを変更する場合は、必ず
[`docs/pwa-update-regression-checklist.md`](docs/pwa-update-regression-checklist.md) の
5項目を`vite build`+`vite preview`の本番相当環境で再検証すること。

見た目(バナー/モーダルの表示)だけでなく、`reg.waiting` / `reg.active` /
`navigator.serviceWorker.controller` / `controllerchange` も必ず確認する。過去に
`registerType`とWorkboxの`clientsClaim`設定の不備で、この機能が本番で一度も正常動作していな
かった実績があるため。

## 画面を追加・変更するとき(全ページ共通のローディング)

- 読み込み中の表示は、既存の共通コンポーネント(`src/components/fun/LoadingState.jsx`)を使う。新しいデザインのローディングを個別に作らない。
  - ページ内の読み込み: `<LoadingState />`
  - 画面全体(ルートの遅延読み込みの `Suspense` の fallback、アプリの起動時、共有リンクなどの独立した画面): `<FullScreenLoading />`
- 初回の読み込み(認証情報・所属チーム・選手・予定などの初期取得)の間は、白い画面や「まだ〜がありません」の空状態を出さず、必ずローディングを表示する。
- セルの選択・ボタンの切り替えなどの軽い操作では、ローディング画面を表示しない(押した結果をその場で反映する)。
- 新しいページを `lazy` で読み込む場合は、`Suspense fallback={<FullScreenLoader />}`(App.jsx。中身は `FullScreenLoading`)を使う。

## 画面を追加・変更するとき(横方向のスクロール)

- ページ全体は横に動かさない。縦のスクロールだけにする。
  - `html`・`body` は `overflow-x: hidden`(`src/index.css`)。Layout 配下のスクロール領域(`src/components/PullToRefresh.jsx`)は `overflow-x-hidden`。
  - `overflow-y-auto` だけを付けた要素は横も `auto` 扱いになり、中身が数pxはみ出すだけで横に動く。縦にスクロールする要素には `overflow-x-hidden` も付ける。
- 画面の幅を超える要素を作らない。
  - 負の余白(`-mr-*`・`-mx-*` など)で、スクロール領域の外へはみ出させない。
  - 固定幅(`w-[480px]` など)は `max-w-full` と組み合わせる。Flexbox・Grid の子で中身が長いものには `min-w-0` を付ける。
  - 長いURL・英数字は `body` の `overflow-wrap: break-word` で折り返す。Flexbox の中などで折り返らないときは `break-words` / `[overflow-wrap:anywhere]` を付ける。
  - 画像は `max-w-full`。
- 横に動かす部品(スタッツの表・タブ・カルーセル・チップの列など)は、その部品自身に `overflow-x-auto overscroll-x-contain` を付け、部品の中だけでスクロールさせる。
  - 部品の端まで動かしても、ページ全体や戻る操作に横の動きが伝わらない。
  - 引っ張って更新と競合する場合は `data-no-pull-refresh` も付ける。
- 次の方法は使わない。
  - `touch-action` でアプリ全体のタッチ操作をまとめて止める(ピンチでの拡大・アクセシビリティを損なう)。
  - ページ全体(`html`・`body`)に `overscroll-behavior-x: none` を付ける(ブラウザの戻る/進むのスワイプ操作が効かなくなる)。
  - `touch-action` は、ドラッグ・なぞり入力などで必要な部品の中だけで使う。
- 確認: `node tests/layout/horizontal_scroll.mjs`(幅 320/390px・PC で横のはみ出しがないこと、横スクロールの部品が `overscroll-x-contain` を付けていること)。
  共通のレイアウトを変えたときは、スコアシートの印刷(`/scoresheet/:gameId`)も確認する。

## 開発・運用方針(環境とリリースの流れ)

### 環境構成
- Supabaseは既存の本番プロジェクトのみ。独立した開発用プロジェクトは、必要性が生じるまで作らない。
- Vercel Preview: 新機能の実装確認・リリース前の検証。Previewも本番DBにつながっていることを常に前提にする。
- Vercel Production: 正式リリース。
- Stripe: テストモードと本番モードを必ず分離する(テスト決済を本番の売上・有料契約・利用権限にしない。本番Stripeで架空の決済をしない)。
  PreviewとDevelopmentにはStripeのキーを設定しない。テストモードは手元のローカルDBとStripe CLIでの結合確認にだけ使う。
- 自動テストは、ローカルのPostgreSQL/PostgREST・モック環境・フェイクのStripe(必要に応じてStripe CLI)で行う。
- 新しいインフラや有料サービスは、必要性が生じるまで追加しない。

### チームの区分(チーム名ではなく team UUID で管理し、UUIDは公開リポジトリに書かない)
- Tokyo Comets: 正式な開発・テスト専用チーム(本番DB内の擬似的な開発環境)。新機能・スケジュール/出欠・選手/試合/練習データのテスト、
  複数端末の同期、iOS PWAの実機確認、リリース前後の確認に使う。有料拡張機能は無期限で無料開放。
- WEST PALACE: 実際に利用するチーム。有料拡張機能は無期限で無料開放するが、開発・テスト専用としては扱わない。
  テストデータの登録や破壊的な検証はしない(通常の運営と実利用での動作確認のみ)。
- その他: 通常チーム。
- 「無料開放」(team_feature_grants)と「開発・テスト専用チーム」(team_attributes.is_test_team)は別々に管理し、
  どちらも管理ダッシュボード(/admin のチーム権限タブ)から付与・解除する。
- 管理ダッシュボードの利用状況の集計は、既定で開発・テスト専用チームを除外する(含める切り替えあり)。WEST PALACEは通常の集計に含める。
  無料開放だけのチームは、有料契約数・売上・MRR・ARRに含めない。

### Previewでの確認
- 新機能や大きな仕様変更はPreviewを用意し、運営者がUI・UXを確認する。
- migration適用前はデモ・モックデータで確認する。適用後は必要に応じてTokyo Cometsで実DBとの連携を確認する。
- 他チームのデータや既存利用者に影響するテストはしない。Previewからの申し込み・Webhook・Stripeに関わる操作は
  サーバー側で拒否される(BILLING_PREVIEW_DB=dev が設定されていない場合。Stripeのキーのモードと本番DBの設定の不一致でも拒否)。
  管理画面からの無料開放・開発・テスト専用の指定はPreviewからも行え、操作履歴に「admin(preview)」と記録される。

### リリースの流れ
1. featureブランチで実装
2. ローカルテスト
3. Previewで実装状況を確認
4. 必要に応じてTokyo Cometsで動作検証
5. 運営者の承認
6. 必要なmigrationの本番適用(運営者がSupabaseのSQL Editorで実行。実行前/実行後の確認SQLとロールバックSQLを用意する)
7. mainへのマージ・バージョン更新・タグ作成
8. Productionへの反映
9. Tokyo Cometsでのリリース後確認

本番DBへの変更を伴う工程は、必ず運営者の承認後に行う。Tokyo Cometsは独立したDBではないため、
チーム間のデータ分離・RLS・migrationの安全性は、毎回ローカルの本番相当環境で厳密に確認する。
