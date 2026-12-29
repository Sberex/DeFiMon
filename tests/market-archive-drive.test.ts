import { it, expect } from 'vitest';
import { openArchive } from '../server/market-archive/store.js';
import { createDriveClient } from '../server/google-drive.js';
it('moves non-UTF8 bytes through the private Drive upload, replacement and download paths', async () => {
  const bytes = new Uint8Array([0x1f, 0x8b, 0xff, 0x00]);
  const methods: string[] = [];
  const mock: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('oauth2')) return Response.json({ access_token: 'dummy' });
    if (url.includes('?alt=media')) return new Response(bytes);
    if (url.includes('/upload/')) {
      methods.push(init!.method!);
      const body = Buffer.from(await (init!.body as Blob).arrayBuffer());
      expect(body.includes(Buffer.from(bytes))).toBe(true);
      expect(body.includes('application/gzip')).toBe(true);
      return Response.json({ id: 'fake' });
    }
    const query = new URL(url).searchParams.get('q');
    if (query?.includes('in parents')) {
      expect(query).not.toContain('name contains');
      return Response.json({
        files: [
          {
            id: 'one',
            name: 'loans-2026-12-20.jsonl.gz',
            appProperties: { kind: 'loans', day: '2026-12-20', state: 'complete' },
          },
        ],
      });
    }
    return Response.json({ files: [{ id: 'test' }] });
  };
  const drive = createDriveClient({ clientId: 'dummy', clientSecret: 'dummy', refreshToken: 'dummy' }, mock, 'test archive');
  await drive.uploadBytes('test', bytes, {});
  await drive.replaceBytes('fake', bytes, {});
  expect(await drive.downloadBytes('fake')).toEqual(bytes);
  expect((await openArchive(drive)).list('loans')).toHaveLength(1);
  expect(methods).toEqual(['POST', 'PATCH']);
});
