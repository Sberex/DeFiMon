import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { createDriveClient } from '../google-drive.js';

// Each UTC month is shared across wallets. Only raw DefiLlama observations and past
// days' on-chain exchange rates (keys `rate@checked-block:<network>:<contract>`) go here, never interpolated prices, wallet data or the current Overview mark.
export interface PriceStore {
  read(name: string): Promise<string | null>;
  write(name: string, body: string): Promise<void>;
}

export function filePriceStore(dir: string): PriceStore {
  return {
    async read(name) {
      try { return await readFile(join(dir, name), 'utf8'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    },
    async write(name, body) {
      await mkdir(dir, { recursive: true });
      const path = join(dir, name), tmp = path + '.' + process.pid + '.tmp';
      await writeFile(tmp, body);
      await rename(tmp, path);
    },
  };
}

// The history workflow serializes writers. Keep existing file IDs between read and write.
export function drivePriceStore(drive: Pick<ReturnType<typeof createDriveClient>, 'find' | 'download' | 'update' | 'upload'>): PriceStore {
  const ids = new Map<string, string>();
  return {
    async read(name) {
      const file = await drive.find(name);
      if (!file) return null;
      ids.set(name, file.id);
      return drive.download(file.id);
    },
    async write(name, body) {
      const id = ids.get(name);
      if (id) await drive.update(id, body);
      else await drive.upload(name, body);
    },
  };
}

export const steps = { '1h': 3600, '4h': 14400, '1d': 86400 };
export type Period = keyof typeof steps;
type Entry = [observedAt: number, price: number] | [requestedAt: number, price: null, retryAt: number];
type Series = Record<number, Entry>;
type Month = { version: 1; series: Record<string, Series> };
const DAY = 86400;
const monthOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 7);

export async function openPriceCache(store: PriceStore | undefined, start: number, end: number, log: (s: string) => void) {
  const months = new Map<string, Month>(), dirty = new Set<string>();
  const now = Math.floor(Date.now() / 1000);
  const name = (month: string) => `defillama-usd-v1-${month}.json`;
  if (store) {
    const date = new Date(start * 1000);
    date.setUTCDate(1);
    date.setUTCHours(0, 0, 0, 0);
    while (date.getTime() <= end * 1000) {
      const month = monthOf(date.getTime() / 1000);
      try {
        const raw = await store.read(name(month));
        const data: Month = raw === null ? { version: 1, series: {} } : JSON.parse(raw);
        if (data.version !== 1 || !data.series || typeof data.series !== 'object' || Array.isArray(data.series)) throw new Error();
        months.set(month, data);
      } catch { log(`Price cache unreadable for ${month}. Fetching prices without overwriting it.`); }
      date.setUTCMonth(date.getUTCMonth() + 1);
    }
  }
  let hits = 0, misses = 0;
  return {
    get(period: Period, key: string, t: number): Entry | undefined {
      const item = months.get(monthOf(t))?.series[`${period}:${key}`]?.[t];
      if (Array.isArray(item) && Number.isInteger(item[0]) && Math.abs(item[0] - t) <= 600 &&
          (item[1] === null ? item[2] > now : Number.isFinite(item[1]) && item[1] > 0)) {
        hits++;
        return item;
      }
      misses++;
    },
    put(period: Period, key: string, t: number, point: [number, number] | null) {
      // Keep the latest day live. Retry confirmed gaps weekly because the provider can backfill them.
      if (t > now - DAY) return;
      const month = monthOf(t), data = months.get(month);
      if (!data) return;
      const id = `${period}:${key}`;
      const series = data.series[id];
      if (!series || typeof series !== 'object' || Array.isArray(series)) data.series[id] = {};
      data.series[id][t] = point ?? [t, null, now + 7 * DAY];
      dirty.add(month);
    },
    async flush() {
      if (!store) return;
      log(`Historical prices: ${hits} cached slots, ${misses} requested slots`);
      for (const month of dirty) {
        try { await store.write(name(month), JSON.stringify(months.get(month))); dirty.delete(month); }
        catch { log(`Could not save prices for ${month}. The next rebuild will retry.`); }
      }
    },
  };
}
export type PriceCache = Awaited<ReturnType<typeof openPriceCache>>;
