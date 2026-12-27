// Read-only deployment preflight. Deliberately excludes all private storage.
import { snapshot } from '../server/options/worker.mjs';
import { choose } from '../server/options/engine.mjs';
for (const asset of ['BTC', 'ETH']) {
  try {
    const { items, excluded, rows } = await snapshot(asset, Date.now(), 'preview');
    console.log(asset, items.length, 'events,', excluded, 'excluded,', rows?.length ?? 0, 'primary quotes');
    console.table(
      items.map((item) => ({
        close: new Date(item.event.end).toISOString(),
        books: Object.keys(item.books).length,
        bins: item.event.bins.length,
        covered: item.prices?.filter((b) => b.covered).length ?? 0,
        status: item.error ?? (choose(item) ? 'candidate only' : 'no qualifying signal'),
      })),
    );
    if (!items.some((item) => !item.error)) process.exitCode = 1;
  } catch (error) {
    console.error(asset, error.message);
    process.exitCode = 1;
  }
}
