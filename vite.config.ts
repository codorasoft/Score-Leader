import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { configDefaults } from 'vitest/config'

export default defineConfig({
  // The Vercel–Supabase integration provides NEXT_PUBLIC_* names; only public values use that prefix
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  // The mobile app lives in apps/ with its own tooling. Nothing in there may reach the web app's dev server
  // (its file watcher and its dependency scan, which would otherwise read every *.html in the repo), its
  // tests or its CSS. The matching rules are in package.json and .oxlintrc.json (lint) and src/index.css (Tailwind).
  optimizeDeps: { entries: ['index.html'] },
  server: { watch: { ignored: ['**/apps/**'] } },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // The generated service worker also loads the app's push handlers (public/push-sw.js)
      workbox: { importScripts: ['push-sw.js'] },
      // Drawn by scripts/makeIcons.ts
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'icons/badge-96.png'],
      manifest: {
        name: 'ScoreLeader',
        short_name: 'ScoreLeader',
        description: 'Weekly 5v5 football booking manager',
        theme_color: '#0b1220',
        background_color: '#0b1220',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          // A phone may cut this one to its own shape; the mark sits inside the part always kept
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
    exclude: [...configDefaults.exclude, 'apps/**'],
  },
} as Parameters<typeof defineConfig>[0])
