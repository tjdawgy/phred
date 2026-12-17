/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { colors, cssRootBlock } from './src/theme';
import pkg from './package.json' with { type: 'json' };

// On GitHub Pages the app lives at https://<username>.github.io/<repo-name>/.
// The deploy workflow sets BASE_PATH to "/<repo-name>/". Locally it is "/".
const base = process.env.BASE_PATH || '/';

// On-device OCR (D48): Tesseract.js's worker, core (the LSTM-only builds; the
// worker picks one for the phone) and English data are served from OUR site
// under ocr/<version>/, never a CDN. The service worker caches them on first use.
const require = createRequire(import.meta.url);
const tessDir = dirname(require.resolve('tesseract.js/package.json'));
const coreDir = dirname(require.resolve('tesseract.js-core/package.json', { paths: [tessDir] }));
const engDir = dirname(require.resolve('@tesseract.js-data/eng/package.json'));
const OCR_VERSION: string = JSON.parse(readFileSync(resolve(tessDir, 'package.json'), 'utf8')).version;
const OCR_FILES: Record<string, string> = {
  'worker.min.js': resolve(tessDir, 'dist/worker.min.js'),
  'tesseract-core-lstm.wasm.js': resolve(coreDir, 'tesseract-core-lstm.wasm.js'),
  'tesseract-core-simd-lstm.wasm.js': resolve(coreDir, 'tesseract-core-simd-lstm.wasm.js'),
  'tesseract-core-relaxedsimd-lstm.wasm.js': resolve(coreDir, 'tesseract-core-relaxedsimd-lstm.wasm.js'),
  'eng.traineddata.gz': resolve(engDir, '4.0.0_best_int/eng.traineddata.gz'),
};
const ocrDir = `ocr/${OCR_VERSION}/`;

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __OCR_VERSION__: JSON.stringify(OCR_VERSION) },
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
    {
      // Put the theme (src/theme.ts) into every page before any script runs,
      // so the launch screen and first paint are already the right color.
      name: 'phred-theme',
      transformIndexHtml: (html) =>
        html
          .replace('</head>', `<style>${cssRootBlock()}html,body{background:${colors.bg}}</style></head>`)
          .replaceAll('__THEME_BG__', colors.bg),
    },
    {
      // Self-hosted OCR files: emitted into the build, served in dev.
      name: 'phred-ocr-files',
      generateBundle() {
        for (const [name, file] of Object.entries(OCR_FILES)) this.emitFile({ type: 'asset', fileName: ocrDir + name, source: readFileSync(file) });
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const path = (req.url ?? '').split('?')[0];
          const prefix = base + ocrDir;
          if (!path.startsWith(prefix) || !OCR_FILES[path.slice(prefix.length)]) return next();
          res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
          res.end(readFileSync(OCR_FILES[path.slice(prefix.length)]));
        });
      },
    },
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
        background_color: colors.bg,
        theme_color: colors.bg,
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // wasm: the barcode decoder (zxing-wasm, ~1 MB, D66), precached so scanning works offline.
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest,wasm}'],
        // The OCR files (~7 MB) aren't downloaded at install: only when a label
        // is first scanned. Then they're kept (cache first) for offline use.
        globIgnores: ['ocr/**'],
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.includes('/ocr/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'phred-ocr',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 20 },
            },
          },
        ],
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
