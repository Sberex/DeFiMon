import { copyFile, mkdir } from 'node:fs/promises';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
/** GitHub Pages serves files only: the hidden page /protocols gets its own copy of index.html (dist/protocols/index.html). */
const hiddenPages = (): Plugin => ({
  name: 'defimon-hidden-pages', apply: 'build',
  async writeBundle(options) { const dir = options.dir ?? 'dist'; await mkdir(`${dir}/protocols`, { recursive: true }); await copyFile(`${dir}/index.html`, `${dir}/protocols/index.html`); },
});
export default defineConfig({ base: process.env.VITE_BASE_PATH || '/', plugins: [react(), hiddenPages()], server: { proxy: { '/api': 'http://127.0.0.1:3001' } } });
