# v23.4.2 リリース(2026-12-11)

## 内容
- 共有リンクのカレンダー形式: 日付の終日ボタンを押すと、回答を直接選ぶ画面を開く(タップごとの切り替えを廃止)。
  - 全日OK(全ビット)/ 未定(hour_mask = null・undecided = true)/ 終日NG(0・false)/ 解除(未回答に戻す。null・false)
  - 現在の回答を表示する(一部の時間帯の日は時間帯を表示し、「時間帯を指定する」から従来の1日分の入力画面を開く)。
  - 表示形式のないリンク(048 の前に発行)もカレンダー表示のため同じ操作。
- 変更しないもの: ブロック形式、アプリ内の個人のスケジュールの終日ボタン、DB(Migration・RPC・RLS・権限)、
  プライバシーポリシー新版の公開(VITE_PRIVACY_NEXT=enabled のまま)、いいねの受付・お知らせの公開状態、PWA の更新処理。

## 確認
- `node tests/schedule/calendar_answer.mjs`(4つの回答の保存・再表示・切り替え・未定 → 未回答・時間帯・チーム全体との整合・ブロック形式・旧リンク・320px)
- `node tests/release/v23.4.2/static_checks_release.mjs`
- 関連の回帰: unit / share_blocks / share / share_dates / share_old_pwa / ui / live / input / v2341_app / undecided_probe、lint(既存の46件のみ)、build

## 切り戻し
- アプリのみの変更。v23.4.1(main 8c9d937)のデプロイへ戻せばよい(DB の切り戻しは不要)。
