import { realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openArchive } from '../server/market-archive/store.js';
import { dates, run } from '../server/market-archive/run.js';
import { kinds, type Kind } from '../server/market-archive/types.js';
import { dayOf, planned, shift } from '../server/market-archive/day.js';

const [command, ...args] = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
async function main() {
  // Include shared RPC and Drive clients in the CLI's request identification.
  const request = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('User-Agent', process.env.VITEST ? 'Claude-test-script' : 'DeFiMon/market-archive');
    return request(input, { ...init, headers });
  };
  const db = await openArchive();
  if (command === 'check') {
    for (const kind of kinds) {
      let streak = 0;
      const today = dayOf();
      for (const d of db.days(kind, Date.now() / 1000 < planned(today) ? shift(today, -1) : today)) {
        streak = d.state === 'complete' || d.state === 'filled' ? streak + 1 : 0;
        console.log(kind, d.day, d.state, 'rows', d.rows, 'saved', d.saved, 'missing', d.missing, 'bytes', d.bytes);
      }
      console.log(kind, 'consecutive days', streak);
    }
  } else if (command === 'get') {
    const kind = args[0] as Kind;
    if (!kinds.includes(kind) || !args[1]) throw Error();
    planned(args[1]);
    const out = arg('--out');
    if (kind === 'options' && (!out || process.env.CI)) throw Error('Private output required');
    const data = await db.read(kind, args[1]);
    if (!data) throw Error();
    const text = JSON.stringify(data, null, 2);
    if (!out) console.log(text);
    else {
      const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
      const dir = realpathSync(dirname(resolve(out)));
      if (kind === 'options' && !relative(root, dir).startsWith('..' + sep) && relative(root, dir) !== '..') throw Error();
      writeFileSync(out, text, { mode: 0o600, flag: 'wx' });
    }
  } else if (command === 'fill') {
    const start = arg('--from');
    if (!start) throw Error();
    await run(db, dates(db, start, Number(arg('--every') ?? 1)), true);
  } else if (command === 'save') await run(db, dates(db));
  else throw Error();
}
main().catch(() => {
  console.error(
    'Market archive could not finish. Check private Drive access, coverage and arguments. Options require --out outside the repository.',
  );
  process.exitCode = 1;
});
