# 正式リリース v23.4.0 の手順(feature/practice-schedule → main)

正式リリースは、運営者の明示的な承認の後に行う。この手順書の作業のうち、本番DB・本番デプロイ・ジョブに関わるものはすべて運営者の承認が必要。

## 0. 含めるもの・含めないもの

| 含める | 含めない |
|---|---|
| プロ版の先行提供(運営者が許可したチームのみ) | いいね(Migration 046 は本番に適用しない。`ANNOUNCEMENT_LIKES_ENABLED` は既定で無効) |
| スケジュール管理・出欠確認・出欠のメモ | 決済(有料機能利用規約・プライバシーポリシーの有料機能の記載は確定前。新規受付はサーバーで拒否) |
| スケジュール共有リンク | 自動削除ジョブの有効化(リリースとは別に承認を取る。下記「自動削除」) |
| アップグレード(開放)リクエスト | PWA の強制更新(registerType: prompt のまま) |
| お知らせの共有ボタン・記事ごとの OGP | |
| 利用規約・プライバシーポリシーの改定(版 2026-12-07 / 2026-12-07-3)・再同意 | 有料機能利用規約・特定商取引法に基づく表記の一般公開(確定前のため非公開。`VITE_PAID_LEGAL_DOCS` を設定しない) |
| 保存期間の運用SQL(`supabase/ops/retention/`) | |

バージョン: **23.4.0**(v23.3.3 からのメジャーアップデート。CLAUDE.md のバージョンの規則。feature の package.json・package-lock.json は 23.4.0 に設定済み。
タグ `v23.4.0` は main への push の時に作る)。

公開予定日時: **2026年12月9日 00:00 JST**(施行日 2026年12月9日)。予定時刻より前に main へ push・本番反映しない。
予定時刻と、実際の本番反映の時刻は区別して記録する(記事の実施日時・updatedAt は実際の時刻)。

切り戻し先(現行の本番): v23.3.3 = main `06365c7`、GitHub の Production deployment `8372414152`(2026-12-08 17:04 JST)、
Vercel のデプロイ `basketball-stats-h8vmik29t-sakumaryoga-rgbs-projects.vercel.app`(Instant Rollback の対象)。

## 1. リリースの前提条件(すべて満たすまでリリースしない)

1. 共有リンクのセキュリティ検証(`tests/security/`)がすべて PASS し、非公開のチーム情報にアクセスできる問題がないこと
2. 正式リリースの回帰テスト(Migration 036〜045 だけを適用したローカルDB)がすべて PASS
3. `node tests/release/v23.4.0/static_checks_release.mjs` がすべて PASS
4. 保護付き Preview で運営者が確認・承認
5. プライバシーポリシー 2026-12-07-3(決済の未確定の記載を除いた版)の文面のレビュー・運営者の承認(未承認のまま施行しない)
6. 本番DB: 036〜045 が適用済み・046 が未適用(`supabase/ops/retention/R01_applied_status_final.sql` の期待値)
   - **2026-12-08 解消**: 本番の 041 の構成不整合は、修復SQL(`supabase/ops/repair_041/`)の適用と 04〜06 の期待値の確認で解消済み
     (ChatGPT 側の確認: 修復対象の関数のハッシュ一致・既存20テーブルの整合性・既存の共有リンク6件の維持・比較ハッシュ 5/5・dry_run 25/25・
     自動削除の対象 0件・046 未適用・pg_cron 未導入/ジョブ未登録)。本番DBの確認・Migration の再適用は行わない
7. Vercel の Production の環境変数に `VITE_ANNOUNCEMENT_LIKES`・`VITE_PAID_LEGAL_DOCS` がない・テスト用の値がない
   (どちらも値が `enabled` / `public` のときだけ有効。運営者が Vercel の Settings → Environment Variables で確認する。
   本番反映の後は、配信された JavaScript にいいねの RPC 名・有料機能利用規約の本文が含まれないことでも確認する)

## 2. 手順

1. **最終確認**: feature/practice-schedule の最新コミットで 1 の 2・3 を実行。`git log origin/main..feature/practice-schedule` に想定外のコミットがないこと
2. **施行日の確認**: 実施日が 2026年12月9日でない場合は `src/lib/legal.js` の `LEGAL_EFFECTIVE_LABEL` を実際の実施日に変える(版数は変えない)
3. **お知らせの記事を実施済みの文面にする**(main へ push する直前):
   ```bash
   node scripts/finalize-release-announcement.mjs --done-at <実際に main へ push する日時> --updated-at <同じ日時>
   # 例(00:03 に push する場合): --done-at 2026-12-09T00:03:00+09:00 --updated-at 2026-12-09T00:03:00+09:00
   ```
   記事ID・publishedAt(2026-12-08T17:02:00+09:00)・カバー画像(= 記事固有の OGP 画像 cover.jpg)は維持。updatedAt は実際の公開日時。
   予定の 00:00 を推測で書かない。施行日と実施日が異なる場合はスクリプトが止まる(`--check` で書き込まずに検査できる)。
   本番反映が失敗し、実施が大きく遅れた場合は、実際の時刻で再実行してパッチ(23.4.1)を出す(事実と異なる実施時刻を残さない)
4. **コミット**: 記事の更新をコミット(package.json は 23.4.0 のまま)
5. **main へ反映**: `git checkout main && git merge --no-ff feature/practice-schedule`(または運営者の指定の方法)→ `git tag v23.4.0` →
   `git push origin main --tags`(CLAUDE.md: バージョンとタグ)
6. **本番デプロイの確認**: GitHub の deployments で Production・success・sha が main の先頭と一致すること
7. **本番での確認**(運営者の Chrome。Tokyo Comets のみ変更可。WEST PALACE・その他のチームは閲覧のみ):
   - 「更新する」で新しいビルド(23.4.0)に切り替わる(強制更新なし)
   - チームに参加済みの端末で再同意の画面が出て、同意すると閉じる。お知らせ・規約のページでは出ない
   - `/terms`: 最終更新日 2026年12月7日・施行日 2026年12月9日。`/privacy-policy`: 最終更新日 2026年12月8日・施行日 2026年12月9日(版 2026-12-07-3)
   - `/privacy-policy/2026-12-07-3`: 施行済みの案内。`/privacy-policy/2026-12-07-2`: 「施行されていません」と施行した版へのリンク。どちらも「適用前」の案内がない
   - メニューに「特定商取引法に基づく表記」がない。`/legal/paid-terms`・`/legal/tokushoho` は「このページは現在公開していません」
   - お知らせ: 実施済みの文面・updatedAt・既読の維持・共有ボタン・ハートが表示されない
   - プロ版: 許可済みチーム(Tokyo Comets)でスケジュール・出欠・メモ・共有リンク。未許可のチームは紹介とリクエストのみ
   - 既存機能(GAMES・PRACTICE・PLAYERS・LEADERS・TEAM・スコアシート)・管理ダッシュボード(運営者がログイン)
8. **記録**: 実際の本番反映の時刻(GitHub の deployment の success の時刻)・デプロイID・コミット・タグ・確認結果を残す。
   本番反映が 2026年12月9日 中に終わらなかった場合は、施行日(`LEGAL_EFFECTIVE_LABEL`)・記事の実施日時・自動削除の R08a の effective_at を
   実際の日付に合わせる(手順 2・3)

## 3. 自動削除(保存期間)— リリースとは別の承認で行う

改定後のプライバシーポリシー(2026年12月9日施行)は、参加できる日時・出欠・メモを対象日から1年で、共有リンクを期限切れ・無効化から30日で
「毎日自動で削除します」としている。

- **有効化の時期**: 正式リリース(施行)の時点でプライバシーポリシーの記載と運用を一致させるため、正式リリースの本番反映と本番での確認が
  終わった直後に、運営者が R01〜R11 を順に実行する(R01〜R11 は別途レビュー)。
- **初回の実行が施行前に起きないこと**: ジョブは登録した時点では実行されず、登録後の最初の 03:30(日本時間)に初めて実行される
  (`'30 18 * * *'` は UTC。pg_cron の `cron.timezone` が既定の GMT であることを R08a で確認する)。
  R08 の直前に `R08a_pre_enable_guard.sql` を実行し、`after_effective = true`(施行日時を過ぎている)・`cron_timezone_ok = true`・
  `job_already_registered = false`・`first_run_after_effective = true` を確認してから登録する。
  正式リリースが遅れた場合は、施行日時(R08a の `effective_at`)を実際の実施日時に読み替える。正式リリースの前には登録しない。
- **手順**(`supabase/ops/retention/` と既存の運用SQL。期待値と停止条件は各ファイルの先頭):
  1. R01 適用状態 → 2. 041_postcheck / 041_retention_check → 3. 043_retention_check → 4. R04 関数・権限・cron →
  5. R05 件数 → 6. R07 スナップショット(前)→ 7. R06 dry_run → 8. R07 スナップショット(後。前と完全一致)→
  9. バックアップ(docs/billing-setup.md 2-3b)→ 10. R08a(登録直前の確認)→ 11. R08 = `038_enable_retention_job.sql` → 12. R09(直後)→ 翌日 R09・R11
- **停止条件**: 期待値と異なる結果が1つでもあれば、その時点で中止(有効化後なら R10 = `038_disable_retention_job.sql`)
- 停止: `supabase/ops/038_disable_retention_job.sql`(関数・実行記録は残る)

## 4. 切り戻し

`docs/release/rollback-23.4.0.md` を参照。
