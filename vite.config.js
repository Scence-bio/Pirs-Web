import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'

const isPages = process.env.GITHUB_PAGES === '1' || process.env.CI === 'true'
const base = isPages ? '/Pirs-Web/' : '/'

export default defineConfig({
  // Local: `/`. GitHub Pages / CI / explicit deploy: `/Pirs-Web/`
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      // The offline copy holds what the game draws, not install icons: a
      // first visit on a slow line should not download them in the background.
      includeAssets: ['favicon.svg'],
      includeManifestIcons: false,
      manifest: {
        id: base,
        name: 'پرس — یاریی پرسیار',
        short_name: 'پرس',
        description: 'پرس — یاریی پرسیار. کویز، کۆد، تایمەر و لیدەربۆرد.',
        lang: 'ckb',
        dir: 'rtl',
        theme_color: '#1b0818',
        background_color: '#1b0818',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'any',
        start_url: base,
        scope: base,
        categories: ['games', 'education', 'entertainment'],
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // The plugin adds these for autoUpdate only when it injects the register
        // script itself. Without them a new worker waits until every Pirs tab is
        // closed, so returning players keep an old client the rules may refuse.
        skipWaiting: true,
        clientsClaim: true,
        // Precache shell + core UI; Firebase/fonts load on demand via runtime cache
        globPatterns: ['**/*.{html,ico,png,svg,webmanifest,css,js}'],
        globIgnores: [
          'icons/**',
          'icons.svg',
          'brand-logo.png',
          '**/firebase-*.js',
          '**/fontFaces-*.js',
          '**/CreateQuizPage-*.js',
          '**/AuthPage-*.js',
          '**/LobbyPage-*.js',
          '**/HostPage-*.js',
          '**/PlayPage-*.js',
          '**/ResultsPage-*.js',
          '**/quizDocx-*.js',
          '**/quizDocxImport-*.js',
        ],
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [/^\/api/],
        // Firebase's own traffic matches no route, so it bypasses the worker
        // entirely: a live game connection gains nothing from a stop on the way.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/firebase-.*\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'pirs-firebase',
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            urlPattern: ({ request, url }) =>
              request.destination === 'font' || /\.woff2?$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'pirs-fonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
          {
            urlPattern: ({ url }) => /\/assets\/.+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'pirs-assets',
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    target: 'es2020',
    cssCodeSplit: true,
    modulePreload: { polyfill: false },
    cssMinify: true,
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Players need Firestore only. Everything it shares with Auth stays
            // here (the higher priority wins), so Firestore never pulls Auth in.
            {
              name: 'firebase',
              test: /node_modules[\\/](?:@firebase[\\/](?!auth[\\/])|firebase[\\/](?!auth[\\/])|idb[\\/]|tslib[\\/])/,
              priority: 30,
            },
            {
              name: 'firebase-auth',
              test: /node_modules[\\/](?:@firebase[\\/]auth[\\/]|firebase[\\/]auth[\\/])/,
              priority: 20,
            },
            { name: 'router', test: /node_modules[\\/]react-router/, priority: 10 },
            { name: 'react', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
})
