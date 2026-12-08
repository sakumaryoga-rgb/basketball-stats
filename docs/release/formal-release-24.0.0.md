# 正式リリース v24.0.0 の手順(feature/practice-schedule → main)

正式リリースは、運営者の明示的な承認の後に行う。この手順書の作業のうち、本番DB・本番デプロイ・ジョブに関わるものはすべて運営者の承認が必要。

## 0. 含めるもの・含めないもの

| 含める | 含めない |
|---|---|
| プロ版の先行提供(運営者が許可したチームのみ) | いいね(Migration 046 は本番に適用しない。`ANNOUNCEMENT_LIKES_ENABLED` は既定で無効) |
| スケジュール管理・出欠確認・出欠のメモ | 決済(有料機能利用規約・プライバシーポリシーの有料機能の記載は確定前。新規受付はサーバーで拒否) |
| スケジュール共有リンク | 自動削除ジョブの有効化(リリースとは別に承認を取る。下記「自動削除」) |
| アップグレード(開放)リクエスト | PWA の強制更新(registerType: prompt のまま) |
| お知らせの共有ボタン・記事ごとの OGP | |
| 利用規約・プライバシーポリシーの改定(版 2026-12-07 / 2026-12-07-2)・再同意 | |
| 保存期間の運用SQL(`supabase/ops/retention/`) | |

バージョン: **24.0.0**(feature の package.json は 24.0.0 に設定済み。タグ `v24.0.0` は main への push の時に作る)。

## 1. リリースの前提条件(すべて満たすまでリリースしない)

1. 共有リンクのセキュリティ検証(`tests/security/`)がすべて PASS し、非公開のチーム情報にアクセスできる問題がないこと
2. 正式リリースの回帰テスト(Migration 036〜045 だけを適用したローカルDB)がすべて PASS
3. `node tests/release/static_checks_release.mjs` がすべて PASS
4. 保護付き Preview で運営者が確認・承認
5. 規約の扱い(決済の「確定前の案」を含む版のまま施行するか、新しい版にするか)を運営者が決定(`docs/release` 外のレビュー資料「規約変更案」)
6. 本番DB: 036〜045 が適用済み・046 が未適用(`supabase/ops/retention/R01_applied_status_final.sql` の期待値)
7. Vercel の Production の環境変数に `VITE_ANNOUNCEMENT_LIKES` がない・テスト用の値がない

## 2. 手順

1. **最終確認**: feature/practice-schedule の最新コミットで 1 の 2・3 を実行。`git log origin/main..feature/practice-schedule` に想定外のコミットがないこと
2. **施行日の確認**: 実施日が 2026年12月9日でない場合は `src/lib/legal.js` の `LEGAL_EFFECTIVE_LABEL` を実際の実施日に変える(版数は変えない)
3. **お知らせの記事を実施済みの文面にする**(main へ push する直前):
   ```bash
   node scripts/finalize-release-announcement.mjs --done-at <main へ push する日時(例: 2026-12-09T00:03:00+09:00)>
   ```
   記事ID・publishedAt は維持、updatedAt は実行時刻。施行日と実施日が異なる場合はスクリプトが止まる。
   本番反映が失敗し、実施が大きく遅れた場合は、実際の時刻で再実行してパッチ(24.0.1)を出す(事実と異なる実施時刻を残さない)
4. **コミット**: 記事の更新をコミット(package.json は 24.0.0 のまま)
5. **main へ反映**: `git checkout main && git merge --no-ff feature/practice-schedule`(または運営者の指定の方法)→ `git tag v24.0.0` →
   `git push origin main --tags`(CLAUDE.md: バージョンとタグ)
6. **本番デプロイの確認**: GitHub の deployments で Production・success・sha が main の先頭と一致すること
7. **本番での確認**(運営者の Chrome。Tokyo Comets のみ変更可。WEST PALACE・その他のチームは閲覧のみ):
   - 「更新する」で新しいビルド(24.0.0)に切り替わる(強制更新なし)
   - チームに参加済みの端末で再同意の画面が出て、同意すると閉じる。お知らせ・規約のページでは出ない
   - `/terms`・`/privacy-policy`: 最終更新日 2026年12月7日・施行日 2026年12月9日。版ごとのページに「適用前」の案内がない
   - お知らせ: 実施済みの文面・updatedAt・既読の維持・共有ボタン・ハートが表示されない
   - プロ版: 許可済みチーム(Tokyo Comets)でスケジュール・出欠・メモ・共有リンク。未許可のチームは紹介とリクエストのみ
   - 既存機能(GAMES・PRACTICE・PLAYERS・LEADERS・TEAM・スコアシート)・管理ダッシュボード(運営者がログイン)
8. **記録**: デプロイID・コミット・タグ・確認結果を残す

## 3. 自動削除(保存期間)— リリースとは別の承認で行う

改定後のプライバシーポリシー(2026年12月9日施行)は、参加できる日時・出欠・メモを対象日から1年で、共有リンクを期限切れ・無効化から30日で
「毎日自動で削除します」としている。

- **有効化の時期(推奨)**: 正式リリースの本番確認が済んだ後、なるべく早く(目安: リリース後1週間以内)。
  共有リンクの30日の期限は、正式リリース前に Tokyo Comets 等で発行したリンクについて、早ければ2027年1月上旬に到来するため、それより前に開始する。
- **手順**(`supabase/ops/retention/` と既存の運用SQL。期待値と停止条件は各ファイルの先頭):
  1. R01 適用状態 → 2. 041_postcheck / 041_retention_check → 3. 043_retention_check → 4. R04 関数・権限・cron →
  5. R05 件数 → 6. R07 スナップショット(前)→ 7. R06 dry_run → 8. R07 スナップショット(後。前と完全一致)→
  9. バックアップ(docs/billing-setup.md 2-3b)→ 10. R08 = `038_enable_retention_job.sql` → 11. R09(直後)→ 翌日 R09・R11
- **停止条件**: 期待値と異なる結果が1つでもあれば、その時点で中止(有効化後なら R10 = `038_disable_retention_job.sql`)
- 停止: `supabase/ops/038_disable_retention_job.sql`(関数・実行記録は残る)

## 4. 切り戻し

`docs/release/rollback-24.0.0.md` を参照。
