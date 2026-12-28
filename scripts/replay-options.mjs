import { drive } from '../server/options/storage.mjs';
import { replay } from '../server/options/replay.mjs';

try {
  const id = process.env.OPTIONS_DRIVE_HEAD_ID;
  if (!id) throw Error('Missing head');
  const client = drive();
  console.log(await replay({ download: (id) => client.download(id) }, id, Number(process.argv[2] ?? 12)));
} catch (error) {
  console.error(
    error.message?.startsWith('Options replay mismatch')
      ? error.message
      : 'Replay unavailable. Check the private Drive configuration, revision count and saved data.',
  );
  process.exitCode = 1;
}
