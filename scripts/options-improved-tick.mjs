// One scheduled run of the improved method's paper test (.github/workflows/options-improved.yml).
// Needs Node 24 only: no installed packages, so a run starts within seconds.
import { tick } from '../server/options/v2/worker.mjs';
try {
  await tick();
} catch (error) {
  console.error('Improved options run stopped.', error instanceof Error ? error.message : 'Unavailable');
  process.exitCode = 1;
}
