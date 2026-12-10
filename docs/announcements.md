# お知らせ(記事)の作成・公開・編集の手順

BASKETBALL STATS の公式のお知らせは、アプリ内の「お知らせ」(ハンバーガーメニューの一番上・ベルのアイコン)から配信する。
新機能・アップデート・セキュリティ・メンテナンス・障害・利用規約などの改定・その他の重要な運営情報は、原則としてここに掲載する。
note は関連サイトとしてリンクを残すが、公式のお知らせの配信・管理には使わない(連携・自動取得もしない)。

記事は Git リポジトリの Markdown ファイルで管理し、Vercel への再デプロイで反映する(DB・管理画面は使わない)。

## 1. ファイルの場所

| 内容 | 場所 |
| --- | --- |
| 記事(Markdown) | `src/content/announcements/<記事ID>.md` |
| 記事の画像 | `public/announcements/`(サブフォルダ可。例: `public/announcements/2026-12/schedule.webp`) |
| 記事の読み込み・検査(ビルド時) | `vite-plugins/announcements.js` |
| 形式の定義・検査 | `src/lib/announcementSchema.js` |
| 記事の取得・公開の判定 | `src/lib/announcements.js` |
| 既読の管理 | `src/lib/announcementReadState.js` |
| 一覧・詳細の画面 | `src/routes/Announcements.jsx`・`src/routes/AnnouncementDetail.jsx` |
| 本文の表示 | `src/components/announcements/AnnouncementBody.jsx` |
| テスト | `tests/announcements/`(テスト記事は `tests/announcements/fixtures/`。本番には含まれない) |

## 2. 記事を追加する

1. `src/content/announcements/` に `<記事ID>.md` を作る(ファイル名と `id` を同じにする)。
2. 先頭に Front Matter(メタデータ)を書き、その下に本文を Markdown で書く。
3. 画像を使う場合は `public/announcements/` に置き、本文から `/announcements/…` で参照する。
4. `npm run dev` で表示を確認する(下書きもローカルでは表示される)。
5. `npm run build` が通ることを確認する(記事の誤りはビルドのエラーとして表示される)。
6. feature ブランチで Preview を確認し、承認後に main へマージする(main へのプッシュのたびにバージョンを上げてタグを付ける。CLAUDE.md)。

### Front Matter

```yaml
---
id: "2026-12-08-update"
title: "アプリアップデートのお知らせ"
description: "一覧に表示する概要(160文字まで)"
category: "UPDATE"
publishedAt: "2026-12-08T20:00:00+09:00"
updatedAt: null
coverImage: null
coverAlt: null
status: "published"
links: [{"label": "利用規約", "url": "/terms"}]
---
```

| 項目 | 必須 | 内容 |
| --- | --- | --- |
| `id` | ○ | 記事ID。英小文字・数字・ハイフンの3〜64文字(「.」不可)。URL(`/announcements/<id>`)と既読の管理に使う。**一度公開したら変えない**(変えると別の記事として未読に戻る・古いURLが見つからなくなる) |
| `title` | ○ | タイトル(80文字まで) |
| `description` | ○ | 概要(160文字まで。一覧に表示) |
| `category` | ○ | `NEWS`(一般)/ `UPDATE`(アップデート)/ `SECURITY`(セキュリティ)/ `MAINTENANCE`(メンテナンス)/ `IMPORTANT`(重要) |
| `publishedAt` | ○ | 公開日時。`"2026-12-08T20:00:00+09:00"` または `"2026-12-08"`(JST の 0時)。タイムゾーンのない日時はエラー |
| `updatedAt` | | 更新日時(書式は publishedAt と同じ)。内容を実質的に更新したときだけ設定する(詳細画面に「更新」と表示) |
| `coverImage` | | メインビジュアル(`/announcements/…` の画像)。一覧ではサムネイルとして表示 |
| `coverAlt` | coverImage があるとき○ | メインビジュアルの説明(代替テキスト) |
| `status` | ○ | `published`(公開)/ `draft`(下書き) |
| `links` | | 関連リンク(10件まで)。`[{"label": "表示名", "url": "/パス または https://…"}]` の形(1行で書く) |

書けるのは「キー: 値」の1行ずつだけ(複数行の値・インデントの入れ子は書けない)。知らない項目(書き間違い)はエラーになる。

### 本文で使える Markdown

見出し(`##`・`###`。タイトルが見出しの最上位のため、本文は `##` から始める。`#` は `##` として表示)、段落、太字 `**…**`、斜体 `*…*`、取り消し線 `~~…~~`、箇条書き、番号付きリスト、引用 `>`、水平線 `---`、表、画像、リンク、タスクリスト。

画像とキャプション(タイトルの部分がキャプションになる):

```markdown
![画像の説明(代替テキスト)](/announcements/2026-12/schedule.webp "キャプション")
```

- 画像は本文の任意の位置に何枚でも入れられる。元の縦横比のまま、画面の幅に合わせて表示する(遅延読み込み)。
- 形式は WebP(推奨)・PNG・JPEG・GIF・AVIF。SVG は使えない。
- 1枚 1MB を超えるとビルドが止まる。400KB を超える・長い辺が 2400px を超えると警告が出る。表示幅は最大でも約 512px のため、横幅 1200px 程度・WebP(品質 80 前後)を目安にする。
- 外部の画像・`data:` は使えない(ビルドが止まる)。

リンク:

- アプリ内: `[利用規約](/terms)`(同じタブで移動)
- 外部: `[サイト名](https://example.com/)`(新しいタブで開く)
- メール: `[お問い合わせ](mailto:…)`

## 3. 公開・下書き・公開予定

- `status: "draft"` の記事は、本番・Preview のビルドに含まれない(`npm run dev` のローカルでだけ表示される)。
- `publishedAt` が未来の記事は、その日時(JST)になるまで一覧にも詳細にも表示しない。ただし**ビルドには含まれる**(ブラウザから取得できる)ため、内容を秘密にする必要がある記事は、公開日時を迎えるまでリポジトリに追加しない(または draft にしておく)。
- 一覧は公開日時の新しい順。
- 存在しない・公開前・下書きの記事の URL を開くと「お知らせが見つかりません」と表示する。

## 4. 記事を編集する

- 誤字の修正などの軽微な修正: 本文・タイトルを直すだけ(`id` は変えない)。既読の状態は記事IDで管理しているため、既読のままになる。
- 内容を実質的に更新した場合: `updatedAt` を設定する(詳細画面に更新日が出る)。既読のままになる。改めて読んでほしい内容は、下の「既存の記事への追記」で加える(既読の利用者にも未読として表示される)。
- 掲載を終える: ファイルを削除するか `status: "draft"` にする(URL を開くと「お知らせが見つかりません」になる)。
- 日程の変更(延期など): 本文と `updatedAt` を更新する。

### 既存の記事への追記(日付ごと)

マイナーアップデートなど、新しい記事を作らずに既存の記事へ内容を加える場合に使う。

- ファイル: `src/content/announcements/<記事ID>/addenda/<追記のキー>.md`(キーは英小文字・数字・ハイフン。例: `likes-privacy`)
  ```markdown
  ---
  status: "draft"
  publishedAt: null
  requires: ["privacy-next", "likes"]
  ---

  ### 見出し(「###」から使う)

  本文。
  ```
- 表示: 追記の公開日時(`publishedAt`)を過ぎると、記事の本文の末尾に「区切り線 + `## 追記（公開日）`」を付けて表示する。見出しの日付は公開日時から自動で作る。
  - 追記が複数あるときは、公開日時の古い順に並べる。
  - 記事の本文・タイトル・ID・URL・`publishedAt`・カバー画像・OGP は変えない。
- 更新日: 詳細画面の更新日は、記事の `updatedAt` と、表示中の追記の公開日時のうち新しい方。記事の `updatedAt` は書き換えない(追記の公開前に更新日が出ないようにするため)。
- `requires`(表示の条件): 条件を満たすビルドだけで表示する。機能の公開・規約の施行の前に「追加しました」「改定しました」と表示しないため。
  - `privacy-next` = `VITE_PRIVACY_NEXT=enabled`(プライバシーポリシーの新版を施行したビルド)
  - `likes` = `VITE_ANNOUNCEMENT_LIKES=enabled`
  - `privacy-next` の追記は、`lib/legalNext.js` の施行日が決まっていて、公開日時が施行日以降のときだけ公開できる(ビルドで検査する)。
- 置き換え: `{{PRIVACY_NEXT_PATH}}`(新版のURL)・`{{PRIVACY_NEXT_VERSION}}`・`{{PRIVACY_NEXT_EFFECTIVE}}`(施行日)。値は `lib/legalNext.js` の値で、記事に二重に書かない。
- 使えないもの: 画像・`#`/`##` の見出し・区切り線(見出しと区切り線は自動で付ける)。
- 公開: `node scripts/publish-announcement-addendum.mjs <記事ID> <キー> --published-at <実際の公開日時>`。`status` と `publishedAt` だけを書き換える。
- 未読: 追記が表示されると、記事を読んだ利用者にも未読として表示する(下の「未読・既読」)。

## 5. 未読・既読

- この端末・このブラウザごとに、localStorage の `announcementsRead.v1` に既読の記事IDを保存する(サーバーには送らない)。
- 記事の詳細を開き、本文を表示した時点で既読にする。
- 追記のある記事は、表示中の最新の追記も読んだときだけ既読とする。追記が表示されると、記事を読んだ利用者にも未読として表示し、開くと `<記事ID>#<追記のキー>` を保存して既読に戻る。
  - 未読に戻すのは追記の公開だけ。タイトル・本文の修正、`updatedAt` の変更、いいねの件数の変化では未読に戻らない。
  - 他の記事の既読は変わらない。
- 未読の記事があると、ハンバーガーメニューのアイコンとメニュー内の「お知らせ」に赤いドットが出る。全記事を読むと消える。
- チームの切り替え・参加では変わらない(チームとは関係なく保存している)。ブラウザのデータを消去すると、すべて未読に戻る。

## 6. 反映(Vercel・PWA)

- 記事の追加・変更は Vercel への再デプロイで反映する(main へのマージ → 本番デプロイ)。
- 記事はアプリのファイル(JavaScript)に含まれるため、ホーム画面に追加した PWA では、これまでのアプリの更新と同じく「最新のアップデートがあります」→「更新する」を押したときに新しい記事が表示される(強制更新はしない)。更新するまでは古い記事の一覧のまま。
- 画像(`public/announcements/`)は Service Worker の precache に含めない(開いたときにネットワークから取得する)。オフラインでは画像が表示されないことがある。

## 7. セキュリティ

- 本文の HTML は表示・実行しない(`<script>`・`<img onerror>`・`<iframe>` などは無視される)。
- リンクはアプリ内のパス・https/http・mailto・ページ内の # だけ。`javascript:`・`data:`・`//…` などはリンクにしない。
- 画像はアプリ内の `/announcements/…` だけ。
- Front Matter・画像の誤りはビルド時に検出してビルドを止める。表示側でももう一度検査する。
- お知らせの閲覧で本番DBにはアクセスしない。ページ表示の記録(page_views)は既存の処理のまま(パスは `/announcements/:id` の形にまとめて記録。Preview では記録しない)。

## 8. テスト

```sh
node tests/announcements/unit.mjs              # 形式の検査・公開の判定・既読・Markdown の表示と無害化
node tests/announcements/build_validation.mjs  # ビルド時の検査・下書きの除外・本番用のビルドにテスト記事が入らないこと
node tests/announcements/static_checks.mjs     # main との差分・変更してはいけないファイル・改定後の規約の文面・記事の内容と新旧比較表
node tests/announcements/e2e.mjs               # 実際のブラウザでの表示・未読/既読・改定後の規約のページ・記録(ローカルの PostgREST が必要)
```

テスト記事(`tests/announcements/fixtures/`)は `ANNOUNCEMENTS_EXTRA_DIR` を指定したときだけ読み込まれ、通常のビルドには含まれない。

## 9. 将来の移行(Supabase・管理ダッシュボード)

記事の取得は `src/lib/announcements.js` の `loadAnnouncementIndex`・`loadAnnouncementBody` に集めてある。
DB から取得する方式に移すときは、この2つを差し替え(取得したデータも `validateAnnouncementMeta` で検査する)、
画面(`routes/Announcements*.jsx`)・本文の表示・既読の管理はそのまま使う。既読は記事IDで管理しているため、同じ ID を引き継げば既読の状態も引き継がれる。

## 10. 改定後の利用規約・プライバシーポリシー(版ごとのURL)

改定を予定している利用規約・プライバシーポリシーは、現行の文書(`/terms`・`/privacy-policy`)を上書きせず、版ごとのURLで全文を公開する。

| 文書 | URL | 画面 |
| --- | --- | --- |
| 改定後の利用規約(版 2026-12-07) | `/terms/2026-12-07` | `src/routes/TermsRevised.jsx` |
| プライバシーポリシー(施行する版 2026-12-07-3) | `/privacy-policy/2026-12-07-3` | `src/routes/PrivacyPolicyRevised.jsx` |
| 事前にお知らせしたプライバシーポリシー(版 2026-12-07-2。施行しない・URL と本文を維持) | `/privacy-policy/2026-12-07-2` | `src/routes/PrivacyPolicyAnnounced.jsx` |

- 版数・URL・適用開始の日時・ページ先頭の案内文は `src/lib/legalRevised.js` で管理する。
- これらのページは閲覧専用。現行の版数(`src/lib/legal.js`)、同意の判定・同意の記録には一切関係しない(開いても同意したことにはならない)。
- 本文は `/terms`・`/privacy-policy` と同じであること、公開済みの版(main の版別ページ)を上書きしていないことを `tests/release/v23.4.0/static_checks_release.mjs` で確認する
  (事前周知の時点の確認は `tests/announcements/static_checks_notice.mjs`)。版ごとの文書は上書きしない。文書を実質的に変える場合は新しい版数・新しいURLを作る。

### アップデートの日時が変わった(延期した)場合

1. `src/lib/legalRevised.js` の `REVISED_EFFECTIVE_LABEL`・`REVISED_EFFECTIVE_NOTE` を新しい日時に合わせる。
2. お知らせの記事(`src/content/announcements/2026-12-08-update.md`)の日時を新しい日時に合わせ、`updatedAt` を設定する。
3. 実施されるまでは現行の利用規約・プライバシーポリシーが適用される(記事・案内文に記載済み)。

### 正式リリース(feature/practice-schedule の取り込み)後

- `/terms`・`/privacy-policy` が改定後の版になり、再同意の画面で同意を求める(feature/practice-schedule の実装)。
- 版ごとのURL(`/terms/2026-12-07` など)は、お知らせの記事のリンク先として残す。ページ先頭の案内は「2026年12月9日施行の版」(施行日は `LEGAL_EFFECTIVE_LABEL`)とし、
  「アップデート実施後から適用」の案内は出さない(v23.4.0 で変更済み)。
- お知らせの記事は、本番反映の後に `node scripts/finalize-release-announcement.mjs --done-at <実際に実施した日時>` で実施済みの文面にする
  (テンプレート: `docs/release/2026-12-08-update.post-release.md`。記事ID・publishedAt は維持、updatedAt は実行時刻。既読は維持される)。

## 共有ボタン・記事ごとの OGP

- 記事の詳細ページの「共有」: Web Share API(非対応はURLのコピー)。共有するURLは常に `https://basketball-stats-mu.vercel.app/announcements/<記事ID>`(`src/lib/announcementShare.js`)。
- ビルド時に `announcements/<記事ID>/index.html`(記事のタイトル・概要・URL・OGP 画像)を出力する(`vite-plugins/announcements.js`)。
  Vercel は静的ファイルを rewrite(SPA の index.html)より先に返すため、JavaScript を実行しないクローラー(LINE など)にも記事の OGP が届く。
  記事ごとの OGP の設定・実装は不要。
- OGP 画像は、記事のカバー画像(`coverImage`)と同じ場所・同じ名前の JPEG(`cover.webp` → `cover.jpg`。1200×630px)。
  `node scripts/make-announcement-og.mjs <記事ID>` でカバー画像から作れる(macOS の sips を使う)。ビルド時に
  `og/announcements/<記事ID>-<内容のハッシュ>.jpg` として出力し、絶対URL(`https://basketball-stats-mu.vercel.app/og/...`)で og:image に設定する
  (画像を差し替えるとURLが変わるので、LINE などのキャッシュに古い画像が残らない)。`/og/` は X-Robots-Tag の対象外(vercel.json)。
- JPEG が無い記事・カバー画像が無い記事は、アプリ共通の OGP 画像のまま(JPEG が無いときはビルド時に警告する)。
- チーム招待リンク(`/t/<トークン>`)は `invite.html`(招待用の OGP)のままで、記事の OGP とは別。
- 共有したURLのプレビューが古いままのときは、まず `curl -s <記事のURL> | grep og:` でアプリが返す OGP を確認する。
  正しい値が返っていれば外部サービス側のキャッシュ(LINE は URL ごとに一定期間キャッシュする)。

## いいね(後続リリース。v23.4.0 では無効)

- 実装と Migration 046 はあるが、`src/lib/featureFlags.js` の `ANNOUNCEMENT_LIKES_ENABLED` が既定で無効(Vercel の本番・Preview のビルドでは環境変数を設定しない)。
  無効の間は、ハートを表示せず、いいねの RPC を呼ばない。ローカルのテスト(`tests/announcements/likes_share_e2e.mjs`)だけ `VITE_ANNOUNCEMENT_LIKES=enabled` でビルドする。
- 有効にする前に必要なこと: プライバシーポリシーの改定(新しい版)・周知、046 の本番適用、同意の確認(後続リリースの設計を参照)。
  記事を公開するときは `supabase/ops/046_register_announcement.sql` で記事を登録する。
