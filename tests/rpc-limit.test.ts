import { expect, it } from 'vitest';
import { withRpcSlot } from '../server/rpc-limit';

it('removes cancelled queued reads, releases failed slots and keeps providers independent', async () => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const running = Array.from({ length: 4 }, () => withRpcSlot('provider-a', () => blocked));
  const controller = new AbortController();
  let cancelledRan = false;
  const cancelled = withRpcSlot('provider-a', async () => { cancelledRan = true; }, controller.signal);
  const rejection = expect(cancelled).rejects.toThrow('cancelled');
  controller.abort(new Error('cancelled')); await rejection;
  await expect(withRpcSlot('provider-b', async () => 123)).resolves.toBe(123);
  const failure = withRpcSlot('provider-a', async () => { throw new Error('read failed'); });
  const failed = expect(failure).rejects.toThrow('read failed');
  const recovered = withRpcSlot('provider-a', async () => 456);
  release(); await Promise.all(running); await failed;
  await expect(recovered).resolves.toBe(456); expect(cancelledRan).toBe(false);
  await expect(withRpcSlot('provider-a', async () => 789)).resolves.toBe(789);
});
