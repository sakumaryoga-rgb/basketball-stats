---
id: "test-markdown-showcase"
title: "【テスト記事】Markdownの表示確認(画像あり)"
description: "見出し・段落・太字・斜体・リスト・引用・表・画像・キャプション・リンクの表示を確認するためのローカル専用の記事です。"
category: "NEWS"
publishedAt: "2026-12-01T10:00:00+09:00"
updatedAt: "2026-12-03T09:00:00+09:00"
coverImage: "/announcements/_fixtures/test-cover.webp"
coverAlt: "テスト用のメインビジュアル(16:9)"
status: "published"
links: [{"label": "お問い合わせ", "url": "/contact"}, {"label": "外部サイトの例(example.com)", "url": "https://example.com/"}]
---

これは**ローカル専用のテスト記事**です。本文の*斜体*、**太字**、~~取り消し線~~、`コード`の表示を確認します。

## 見出し(レベル2)

通常の段落です。行間・文字サイズ・余白が読みやすいかを確認します。長い文章が続いた場合にも、スマートフォンでは横幅を有効に使い、PCでは本文が横に広がりすぎないことを確認します。

### 小見出し(レベル3)

- 箇条書きの1つ目
- 箇条書きの2つ目
  - 入れ子の項目
- 箇条書きの3つ目

1. 番号付きリストの1つ目
2. 番号付きリストの2つ目
3. 番号付きリストの3つ目

> 引用のブロックです。
> 2行目の引用です。

---

#### 表

| 項目 | 内容 | 備考 |
| --- | :---: | ---: |
| 試合記録 | 無料 | 継続 |
| スケジュール | 利用条件あり | 運営者が許可したチーム |
| 長い文字列の列 | とても長い説明の文章が入った場合でも、表は横にスクロールして画面からはみ出さないことを確認します | 右寄せ |

## 画像(本文中の任意の位置)

縦長の画像(4:5・PNG):

![縦長のテスト画像](/announcements/_fixtures/test-portrait.png "キャプション: 縦長の画像も元の縦横比のまま表示します")

横長の画像(2:1・JPEG)とキャプション:

![横長のテスト画像](/announcements/_fixtures/test-wide.jpg "キャプション: 横長の画像")

キャプションのない画像:

![正方形のテスト画像](/announcements/_fixtures/test-square.webp)

## リンク

- アプリ内のリンク: [利用規約(予告版)](/terms/upcoming)
- アプリ内のリンク: [お知らせ一覧](/announcements)
- 外部リンク: [example.com](https://example.com/)
- メール: [お問い合わせ先](mailto:basketballstats.help@gmail.com)

- [x] 完了したタスク
- [ ] 未完了のタスク

本文の終わりです。
