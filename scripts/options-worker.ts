import 'dotenv/config';
import { main } from '../server/options/worker.mjs';
main(process.argv.includes('--init')).catch((error) => {
  console.error(
    'Options worker stopped. Verify pinned files and single-writer ownership before restarting.',
    error instanceof Error ? error.message : 'Unavailable',
  );
  process.exitCode = 1;
});
