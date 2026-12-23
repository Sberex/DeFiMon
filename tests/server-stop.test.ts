import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { expect, it } from 'vitest';

const freePort = () => new Promise<number>(resolve => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); }); });

// The host stops the server at every update. Only a server that hears of it can still upload the Cookbook changes it has queued.
it.skipIf(process.platform === 'win32')('`npm start` passes the stop signal on to the server, which finishes and exits by itself', async () => {
  const port = await freePort();
  // Its own process group, so that nothing stays behind when this test fails.
  const run = spawn('npm', ['start'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(port) }, detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise<number | null>(resolve => run.once('exit', code => resolve(code)));
  try {
    await new Promise<void>((resolve, reject) => { run.stdout.on('data', text => { if (String(text).includes(`listening on port ${port}`)) resolve(); }); run.once('exit', () => reject(new Error('The server did not start.'))); });
    run.kill('SIGTERM');
    expect(await ended).toBe(0);
    await expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();
  } finally { try { process.kill(-run.pid!, 'SIGKILL'); } catch { /* It has ended. */ } }
}, 30_000);
