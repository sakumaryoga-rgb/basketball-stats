import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { announcementsPlugin } from './vite-plugins/announcements.js'

// https://vite.dev/config/
export default defineConfig({
  // Vercelのビルド環境('production' | 'preview' | 'development')。ローカルでは空文字。
  // スケジュール機能のデモモード(ダミーデータ)をPreview・開発環境だけに限定するために使う(src/lib/scheduleApi.js)
  define: {
    'import.meta.env.VITE_DEPLOY_ENV': JSON.stringify(process.env.VERCEL_ENV ?? ''),
  },
  plugins: [
    react(),
    tailwindcss(),
    // お知らせの記事(src/content/announcements/*.md)の読み込み・検査(下書きは本番用のビルドに含めない)
    announcementsPlugin(),
    VitePWA({
      // registerType:'autoUpdate'は、vite-plugin-pwaのvirtual:pwa-registerクライアント側の
      // 実装上、onNeedRefreshコールバックが一切発火しない(waitingイベントを購読しない)モードに
      // なってしまう。UpdatePromptによる「更新する」ボタンでの明示的な反映を機能させるには
      // registerType:'prompt'が必須(この名前は「デフォルトのプロンプトUIを注入する」という
      // 意味ではなく、単に「自動でskipWaitingしない」モードを指す。デフォルトUIの注入自体は
      // 下のinjectRegister:falseで別途無効化している)
      registerType: 'prompt',
      // main.jsxでvirtual:pwa-registerを使い、定期的な更新チェック+即時反映を自前で行うため、
      // 何もしないデフォルトの自動注入スクリプトは無効化する(そうしないと、デプロイ後も
      // 端末が古いキャッシュ済みバンドルを使い続けてしまう問題が起きていた)
      injectRegister: false,
      // clientsClaimがないと、skipWaiting後も既に開いているタブはnavigator.serviceWorker.
      // controllerchangeイベントを一切受け取れず(clients.claim()されないため)、
      // UpdatePromptの「更新する」を押してもページがリロードされない不具合が起きる
      workbox: {
        clientsClaim: true,
      },
      includeAssets: ['apple-touch-icon.png', 'favicon.png'],
      manifest: {
        name: 'BASKETBALL STATS',
        short_name: 'BASKETBALL STATS',
        description: 'チームのバスケットボールスタッツを記録・集計するアプリ',
        start_url: '/',
        display: 'standalone',
        background_color: '#FBFBFA',
        theme_color: '#FBFBFA',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
  build: {
    // 共有リンク用にOGPだけ差し替えたinvite.htmlも出力する(vercel.jsonで/t/*を振り分け)
    rollupOptions: {
      input: {
        index: path.resolve(fileURLToPath(new URL('.', import.meta.url)), 'index.html'),
        invite: path.resolve(fileURLToPath(new URL('.', import.meta.url)), 'invite.html'),
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(fileURLToPath(new URL('.', import.meta.url)), './src'),
    },
  },
})
