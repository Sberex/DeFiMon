import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Portfolio } from '../src/types.js';
import { dataFilesFromEnv, type DataFiles } from './data-files.js';
import { emptyCookbook, mergeCookbooks, parseCookbook, updateCookbook, type CookbookFile, type CookbookResponse } from '../src/cookbook.js';
export interface CookbookStore { read(): Promise<CookbookResponse>; record(portfolio: Portfolio, options?: { positionOnly?: boolean }): Promise<void>; /** Uploads queued changes now (used before the server stops). */ flush?(): Promise<void> }
/**
 * Wallets kept out of the public Cookbook (it is a public file on GitHub): PRIVATE_WALLETS, comma-separated, set only
 * in the server and workflow settings, never in the code. Their positions are not recorded, and any copy already in
 * the shared file is removed at the next upload.
 */
export function privateWalletsFromEnv(value = process.env.PRIVATE_WALLETS): Set<string> {
  return new Set((value ?? '').split(',').map(v => v.trim().toLowerCase()).filter(v => /^0x[0-9a-f]{40}$/.test(v)));
}
export function withoutPrivateWallets(file: CookbookFile, hidden: ReadonlySet<string>): CookbookFile {
  return hidden.size && file.wallets.some(w => hidden.has(w.address.toLowerCase())) ? { ...file, wallets: file.wallets.filter(w => !hidden.has(w.address.toLowerCase())) } : file;
}
export const defaultCookbookPath = fileURLToPath(new URL('../analysis/cookbook.json', import.meta.url));
export function createCookbookStore(options: { path?: string; token?: () => string | undefined; repository?: string; branch?: string; fetcher?: typeof fetch; now?: () => number; dataFiles?: DataFiles | null; syncDelayMs?: number; privateWallets?: () => ReadonlySet<string>; /** Puts today's risk labels on saved positions (server/cookbook-labels.ts). */ labels?: (file: CookbookFile) => CookbookFile } = {}): CookbookStore {
  // The shared Cookbook is ~1.3 MB and every upload counts against the Render plan's outbound bandwidth.
  // With a delay, changes are saved locally at once and uploaded together once the delay has passed.
  const syncDelayMs = Math.max(0, options.syncDelayMs ?? 0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hidden = options.privateWallets ?? (() => privateWalletsFromEnv());
  const strip = (file: CookbookFile) => (options.labels ?? (f => f))(withoutPrivateWallets(file, hidden()));
  const drive = options.dataFiles !== undefined ? options.dataFiles : options.fetcher ? null : dataFilesFromEnv();
  const path = options.path ?? defaultCookbookPath, token = options.token ?? (() => process.env.COOKBOOK_GITHUB_TOKEN);
  const repository = options.repository ?? 'Sberex/DeFiMon', branch = options.branch ?? 'main', fetcher = options.fetcher ?? fetch, now = options.now ?? Date.now;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid Cookbook repository');
  const endpoint = `https://api.github.com/repos/${repository}/contents/analysis/cookbook.json`;
  let current: CookbookFile | undefined, loaded: Promise<void> | undefined, queue = Promise.resolve();
  let pending = false, lastRemoteRead = -Infinity, remoteLoaded = false, warning: string | undefined;
  const headers = () => ({ Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token() ? { Authorization: `Bearer ${token()}` } : {}) });
  async function load() {
    loaded ??= (async () => {
      try { current = strip(parseCookbook(JSON.parse(await readFile(path, 'utf8')))); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') current = emptyCookbook(); else throw new Error('Cookbook JSON could not be read. Existing data was not replaced.'); }
    })();
    await loaded;
  }
  async function save(file: CookbookFile) {
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(file)}\n`);
    await rename(temp, path); current = file;
  }
  // The Cookbook is kept on GitHub (the website downloads it from GitHub, not through the API). Google Drive is used
  // only when no GitHub token is set, and as the source of the first GitHub copy after the move back from Drive.
  const useDrive = () => !!drive && !token();
  const remoteOn = () => !!drive || !!token();
  async function driveCopy() { const file = drive ? await drive.read('analysis/cookbook.json').catch(() => null) : null; return file ? { data: parseCookbook(file.data), sha: file.version } : null; }
  async function remote(): Promise<{ data: CookbookFile; sha: string | undefined; hadPrivate?: boolean }> {
    const raw = await remoteRaw(), data = strip(raw.data);
    return { ...raw, data, hadPrivate: data !== raw.data };
  }
  async function remoteRaw(): Promise<{ data: CookbookFile; sha: string | undefined }> {
    if (useDrive()) return (await driveCopy()) ?? { data: emptyCookbook(), sha: undefined };
    const response = await fetcher(`${endpoint}?ref=${encodeURIComponent(branch)}`, { headers: headers(), signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (response.status === 404) { const seed = await driveCopy(); return { data: seed?.data ?? emptyCookbook(), sha: undefined }; }
    if (!response.ok) throw new Error('GitHub Cookbook read unavailable');
    const body = await response.json();
    if (typeof body.sha !== 'string') throw new Error('Invalid GitHub Cookbook version');
    let content = body;
    // Contents omits base64 data above 1 MiB; read the immutable blob by SHA.
    if (body.encoding === 'none') {
      const blob = await fetcher(`https://api.github.com/repos/${repository}/git/blobs/${encodeURIComponent(body.sha)}`, { headers: headers(), signal: AbortSignal.timeout(8000), cache: 'no-store' });
      if (!blob.ok) throw new Error('GitHub Cookbook blob unavailable');
      content = await blob.json();
    }
    if (content.encoding !== 'base64' || typeof content.content !== 'string') throw new Error('Invalid GitHub Cookbook response');
    return { data: parseCookbook(JSON.parse(Buffer.from(content.content, 'base64').toString('utf8'))), sha: body.sha };
  }
  async function sync(initialRemote?: { data: CookbookFile; sha: string | undefined; hadPrivate?: boolean }) {
    if (!pending || !remoteOn()) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const base = attempt === 0 && initialRemote ? initialRemote : await remote();
        const merged = mergeCookbooks(base.data, current!);
        // A missing file (sha undefined) is always written, so a copy seeded from Drive reaches GitHub.
        if (base.sha !== undefined && !base.hadPrivate && JSON.stringify(merged) === JSON.stringify(base.data)) { await save(merged); pending = false; warning = undefined; return; }
        if (useDrive()) {
          if (await drive!.write('analysis/cookbook.json', merged, base.sha ?? null) === 'conflict') continue;
          await save(merged); pending = false; lastRemoteRead = now(); warning = undefined; return;
        }
        const response = await fetcher(endpoint, { method: 'PUT', headers: { ...headers(), 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000), body: JSON.stringify({ branch, message: 'Update Cookbook snapshots [skip ci] [skip render]', sha: base.sha, content: Buffer.from(`${JSON.stringify(merged)}\n`).toString('base64') }) });
        if ([409, 422].includes(response.status)) continue;
        if (!response.ok) throw new Error('GitHub Cookbook write unavailable');
        await save(merged); pending = false; lastRemoteRead = now(); warning = undefined; return;
      } catch { break; }
    }
    // A persistence failure must never discard a successful wallet analysis.
    warning = 'Cookbook GitHub sync is unavailable. The local JSON still contains the new snapshots.';
  }
  function serial<T>(run: () => Promise<T>): Promise<T> {
    const result = queue.then(run); queue = result.then(() => {}, () => {}); return result;
  }
  return {
    read: () => serial(async () => {
      await load();
      if (now() - lastRemoteRead > 300000) {
        const refresh = async () => {
          try { const base = await remote(); await save(mergeCookbooks(base.data, current!)); remoteLoaded = true; if (base.hadPrivate) pending = true; }
          catch { warning = 'The latest GitHub Cookbook could not be fetched. Showing the saved JSON snapshot.'; }
        };
        lastRemoteRead = now();
        // Only the first read after a start waits for the shared file. Later refreshes run in the background
        // (stale-while-revalidate), so opening the Cookbook does not wait several seconds for Drive/GitHub.
        if (remoteLoaded) void serial(refresh); else await refresh();
      }
      return { data: structuredClone(current!), persistence: { mode: remoteOn() ? 'github' : 'local', synced: !pending || !!timer,
        message: !remoteOn() ? 'Automatic saving to GitHub is not configured. New snapshots are saved locally and can be lost when the server restarts.' : pending && timer ? undefined : pending ? 'New snapshots are saved locally, but GitHub sync failed. The next wallet check will retry.' : warning } };
    }),
    record: (portfolio, options) => serial(async () => {
      await load();
      if (hidden().has(portfolio.address.toLowerCase())) return;
      let initialRemote: Awaited<ReturnType<typeof remote>> | undefined;
      try {
        if (remoteOn() || now() - lastRemoteRead > 300000) {
          initialRemote = await remote(); lastRemoteRead = now();
          current = mergeCookbooks(initialRemote.data, current!);
        }
      } catch { warning = 'GitHub Cookbook could not be fetched. Updates are saved locally.'; }
      const next = updateCookbook(current!, portfolio, options);
      if (JSON.stringify(next) === JSON.stringify(current!) && !pending) return;
      await save(next); pending = true;
      if (!remoteOn()) return;
      if (syncDelayMs > 0) { timer ??= setTimeout(() => { timer = undefined; void serial(() => sync()); }, syncDelayMs); return; }
      await sync(initialRemote);
    }),
    flush: () => { if (timer) { clearTimeout(timer); timer = undefined; } return serial(() => sync()); },
  };
}
