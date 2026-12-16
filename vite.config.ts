/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { resolve } from 'node:path';

// On GitHub Pages the app lives at https://<username>.github.io/<repo-name>/.
// The deploy workflow sets BASE_PATH to "/<repo-name>/". Locally it is "/".
const base = process.env.BASE_PATH || '/';

export default defineConfig({
  base,
  build: {
    rollupOptions: {
      // Two pages: the app, and the COROS sign-in callback.
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        corosCallback: resolve(import.meta.dirname, 'coros-callback/index.html'),
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        name: 'Phred',
        short_name: 'Phred',
        description: 'Phred, a personal health tracker',
        display: 'standalone',
        start_url: base,
        scope: base,
        background_color: '#0a0a0c',
        theme_color: '#0a0a0c',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest}'],
        // Never answer the sign-in callback with the main app page.
        navigateFallbackDenylist: [/\/coros-callback/],
      },
    }),
  ],
  test: {
    environment: 'node',
    env: { TZ: 'America/Denver' },
  },
});
