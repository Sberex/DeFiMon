import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
/** GitHub Pages serves files only: the hidden page /protocols gets its own copy of index.html (dist/protocols/index.html). */
const hiddenPages = (): Plugin => ({
  name: 'defimon-hidden-pages',
  apply: 'build',
  async writeBundle(options) {
    const dir = options.dir ?? 'dist';
    await mkdir(`${dir}/protocols`, { recursive: true });
    await copyFile(`${dir}/index.html`, `${dir}/protocols/index.html`);
    await mkdir(`${dir}/options`, { recursive: true });
    const html = await readFile(`${dir}/index.html`, 'utf8');
    // A public page with its own title, text and picture for links in chats and social networks.
    const about = 'A 12-page report: price ranges for each quarter of 2027, what would move Bitcoin and Ether, and how the method did in past years. Sign in with your wallet to get it.';
    await mkdir(`${dir}/marketoutlook`, { recursive: true });
    await writeFile(
      `${dir}/marketoutlook/index.html`,
      html
        .replace(/<meta name="description" content="[^"]*"\/?>/, `<meta name="description" content="${about}"/><meta property="og:type" content="website"/><meta property="og:title" content="Bitcoin and Ether: 2027 outlook"/><meta property="og:description" content="${about}"/><meta property="og:url" content="https://app.sberex.com/marketoutlook"/><meta property="og:image" content="https://app.sberex.com/market-report/share.jpg"/>`)
        .replace(/<title>.*?<\/title>/, '<title>Bitcoin and Ether: 2027 outlook · DeFiMon</title>'),
    );
    await mkdir(`${dir}/admin`, { recursive: true });
    await writeFile(`${dir}/admin/index.html`, html.replace('<head>', '<head><meta name="robots" content="noindex,nofollow,noarchive">').replace(/<title>.*?<\/title>/, '<title>DeFiMon</title>'));
    await writeFile(
      `${dir}/options/index.html`,
      html
        .replace('<head>', '<head><meta name="robots" content="noindex,nofollow,noarchive">')
        .replace(/<title>.*?<\/title>/, '<title>Price forecasts from options | DeFiMon</title>'),
    );
  },
});
export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), hiddenPages()],
  server: { proxy: { '/api': 'http://127.0.0.1:3001' } },
});
