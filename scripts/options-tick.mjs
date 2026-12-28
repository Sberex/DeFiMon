// One scheduled run of the paper worker (.github/workflows/options-forward.yml).
// Needs Node 24 only: no installed packages, so a run starts within seconds.
import { main, tick } from '../server/options/worker.mjs';
try {
  await (process.argv.includes('--init') ? main(true) : tick());
} catch (error) {
  console.error('Options run stopped.', error instanceof Error ? error.message : 'Unavailable');
  process.exitCode = 1;
}
