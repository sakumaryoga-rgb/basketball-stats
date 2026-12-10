# v23.4.1 リリース手順(候補。運営者の承認前)

対象: スケジュール共有の改善(Migration 047)と、お知らせのいいね(Migration 046)の正式公開。
本番DBへの適用・main へのマージ・本番デプロイ・いいねの有効化は、すべて運営者の承認後に行う。

## 0. 前提

- 本番: v23.4.0(main 51363ff)。Migration 036〜045 と 041 の修復を適用済み。046・047 は未適用。
- 046 と 047 は独立している。どちらか一方だけの適用・切り戻しもできる(ローカルで 4 通りを確認: 通常 / 041 修復済みの本番相当 / それぞれ 046 あり・なし)。
- 自動削除ジョブの設定は変更しない(047 は既存の削除処理をそのまま使う)。

## 1. 047(スケジュール共有の日付の個別選択)

| 手順 | ファイル | 期待値 |
|---|---|---|
| 1-1 適用前確認 | `supabase/checks/047_precheck.sql` | `t|t|t|t|f|f|t` |
| 1-2 データ整合性(適用前) | `supabase/checks/047_integrity_snapshot.sql` | 結果を控える |
| 1-3 適用 | `supabase/migrations/047_schedule_share_dates.sql` | エラーなし(全体で1つのトランザクション) |
| 1-4 適用後確認 | `supabase/checks/047_postcheck.sql` | `t|t|t|t|t|t|f|f|f|t|t|0` |
| 1-5 データ整合性(適用後) | `supabase/checks/047_integrity_snapshot.sql` | 1-2 と完全に同じ |

- 適用後は `supabase/ops/repair_041/06_関数ハッシュ・権限確認.sql` の3関数(schedule_share_events・get_shared_schedule・save_shared_availability)のハッシュが変わる(047 の置き換えのため。想定どおり)。
  047 を切り戻すと、041 の修復の直後と同じハッシュに戻る(ローカルで確認済み)。
- アプリ(v23.4.1)は 047 の新しい関数で発行する。**047 の適用前に v23.4.1 を本番へ出さない**(発行できず「サーバーの更新の前のため…」と表示される)。
  逆に、047 を先に適用しても v23.4.0 のアプリは従来どおり動く(既存の関数・シグネチャ・権限は変えない)。
- 推奨の順序: 047 の適用 → 適用後確認 → main へのマージ・タグ v23.4.1 → 本番デプロイ → Tokyo Comets で確認。

### 緊急停止・切り戻し

- 047 の新規発行だけを止める: `supabase/ops/047_disable_share_dates.sql`(再開は `047_enable_share_dates.sql`)。発行済みのリンクの閲覧・回答は続く。
- 共有リンク全体を止める: 従来どおり `supabase/ops/043_disable_share_links.sql`(047 の発行も止まる)。
- 切り戻し: `supabase/rollbacks/047_schedule_share_dates_rollback.sql`。期待値 `f|f|f`。
  切り戻しでは、047 で発行した有効なリンクを**先に無効にする**(列を消すとそのリンクの範囲が広がるため)。行は残り、30日後に既存の自動削除で消える。
  アプリを v23.4.0 に戻してから切り戻す(v23.4.1 のまま切り戻すと発行できない)。

## 2. 046(お知らせのいいね)

| 手順 | ファイル | 期待値 |
|---|---|---|
| 2-1 適用前確認 | `supabase/checks/046_precheck.sql` | `t|f|f|f|f|t|f|t|f` |
| 2-2 適用 | `supabase/migrations/046_announcement_likes.sql` | エラーなし |
| 2-3 適用後確認 | `supabase/checks/046_postcheck.sql` | `t|t|t|t|0|t|t|f|f|t|f|f|f|2|1|0|f|t|t|f|f|t|t|t|2026-12-07/2026-12-07-3|30|0|t` |
| 2-4 必要な同意の版 | `supabase/ops/046_set_required_consent.sql` | プライバシーポリシーを改定した場合だけ、新しい版に更新する |
| 2-5 本番での有効化 | Vercel の Production に `VITE_ANNOUNCEMENT_LIKES=enabled` を設定して再デプロイ | 2-3 の後・運営者の承認後 |

- いいねの登録・取り消しはサーバーで判定する: 受付スイッチ(`announcement_like_settings.writes_enabled`)、要求する版の利用規約・プライバシーポリシーへの同意の記録(`user_consents`)、
  匿名アカウントごとの呼び出し回数(10分に30回)。Origin による Preview の拒否は誤操作の防止のためだけ(境界ではない)。
- **プライバシーポリシーの扱いは未決定**(`privacy_assessment.md`)。改定する場合は、新しい版をアプリで公開・再同意を求め始めた後に 2-4 を実行する。

### 緊急停止・切り戻し

- サーバー側の受付スイッチ: `supabase/ops/046_stop_like_writes.sql`(再開 `046_resume_like_writes.sql`)。アプリの設定・実行権限と独立に効く。
- 実行権限で止める: `supabase/ops/046_disable_likes.sql`(再開 `046_enable_likes.sql`)。
- 記事の非公開・削除: `supabase/ops/046_unpublish_announcement.sql`(非公開 = 件数を返さない・データは残す / 削除 = いいねも削除)。
- 切り戻し: `supabase/rollbacks/046_announcement_likes_rollback.sql`。期待値 `f|f|f|f|f|f`。いいねのデータはすべて削除される。

## 3. リリース後の確認(Tokyo Comets のみ)

- PRACTICE の日付の詳細 →「この日のスケジュール確認を共有する」→ 日付の選択 →「リンクを作成し共有する」→ iOS の共有メニューが開く(開かない場合は「共有する」「コピー」)。
- 連続しない日付・予定の個別選択のリンクを開き、選んだ日・予定だけが表示・回答できること。
- 既存のリンク(v23.4.0 以前に発行)が従来どおり開けること。
- いいね(有効化した場合): 一覧と記事のハートの同期・取り消し、未同意の端末では保存されないこと。
