import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const BUILD_ID = Date.now().toString(36);

function pwaServiceWorker(buildVersion: string): Plugin {
  return {
    name: 'pokebinder-pwa-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const swTemplatePath = path.resolve(__dirname, 'pwa/sw.js');
      if (!fs.existsSync(swTemplatePath)) return;

      const assets: string[] = ['/card-visual-db.bin', '/card-visual-meta.json'];
      for (const fileName of Object.keys(bundle)) {
        if (fileName.startsWith('assets/')) {
          assets.push('/' + fileName);
        }
      }

      const shell = [
        '/',
        '/manifest.webmanifest',
        '/theme-init.js',
        '/icon-192.png',
        '/icon-512.png',
        '/pokebinder-icon.jpg',
        '/pokebinder-mark.svg',
      ];

      const source = fs
        .readFileSync(swTemplatePath, 'utf-8')
        .replace('__POKEBINDER_BUILD__', JSON.stringify(buildVersion))
        .replace('__POKEBINDER_SHELL__', JSON.stringify(shell))
        .replace('__POKEBINDER_ASSETS__', JSON.stringify(assets));

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source,
      });

      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: buildVersion }),
      });
    },
  };
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(BUILD_ID),
  },
  plugins: [react(), pwaServiceWorker(BUILD_ID)],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
