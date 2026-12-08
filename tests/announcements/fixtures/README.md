# お知らせのテスト記事(ローカル専用)

このフォルダの記事・画像は、テストのときだけ `ANNOUNCEMENTS_EXTRA_DIR=tests/announcements/fixtures` を指定して読み込む。
通常のビルド(本番・Preview)には含まれない(vite-plugins/announcements.js は src/content/announcements/ だけを読む)。
架空の内容のため、src/content/announcements/ に移さないこと。
