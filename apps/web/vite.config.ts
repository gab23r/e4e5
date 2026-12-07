/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** assets.json: every file of the build under assets/, cached by the service worker for offline use (lazy pages included). */
const assetList = (): Plugin => ({
  name: 'asset-list',
  apply: 'build',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).sort();
    this.emitFile({ type: 'asset', fileName: 'assets.json', source: JSON.stringify(files) });
  },
});

export default defineConfig({
  // Where the app is served: / (dev, mobile app), /e4e5/ on GitHub Pages (VITE_BASE).
  base: process.env.VITE_BASE ?? '/',
  plugins: [react(), assetList()],
  // SQLite (local mode) loads its own .wasm file: left out of Vite's dependency pre-bundling.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  // Tests in French (test-setup.ts).
  test: { setupFiles: ['src/test-setup.ts'] },
  server: { port: 5173 },
});
