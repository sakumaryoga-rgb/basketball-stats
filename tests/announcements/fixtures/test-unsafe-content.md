---
id: "test-unsafe-content"
title: "【テスト記事】不正なHTML・URLの無害化の確認"
description: "本文中のHTML・スクリプト・危険なURLが表示・実行されないことを確認します。"
category: "IMPORTANT"
publishedAt: "2026-11-10T12:00:00+09:00"
updatedAt: null
coverImage: "/announcements/_fixtures/test-square.webp"
coverAlt: "テスト用のサムネイル(正方形)"
status: "published"
---

<script>window.__xss = 'script'</script>

<img src="x" onerror="window.__xss='img'">

<iframe src="https://example.com/"></iframe>

<style>body { display: none }</style>

<a href="javascript:window.__xss='atag'">aタグ</a>

- [javascriptリンク](javascript:window.__xss='link')
- [大文字のjavascript](JaVaScRiPt:window.__xss='upper')
- [実体参照のjavascript](&#106;avascript:window.__xss='entity')
- [dataリンク](data:text/html,xss)
- [vbscriptリンク](vbscript:msgbox)
- [プロトコル相対](//evil.example.com/x)
- [バックスラッシュ](/\evil.example.com)
- <javascript:window.__xss='autolink'>
- [参照形式のリンク][ref]

[ref]: javascript:window.__xss='ref'

**正常な太字**のあとも、本文の表示が続くこと(SAFE_TAIL_MARKER)。
