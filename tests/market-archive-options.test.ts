import { it, expect } from 'vitest';
import { books } from '../server/market-archive/options.js';
import { weighted } from '../server/market-archive/read.js';
import { check } from '../server/market-archive/checks.js';
it('reconnects for only unanswered contracts', async () => {
  const sent: string[][] = [];
  const result = await books(['BTC-A', 'BTC-B'], () => {
    const ws = {
      send(s: string) {
        sent.push(JSON.parse(s).params.channels);
        ws.onmessage?.({
          data: JSON.stringify({
            params: { data: { instrument_name: sent.length === 1 ? 'BTC-A' : 'BTC-B', timestamp: 1000, bids: [], asks: [] } },
          }),
        } as MessageEvent);
        ws.onclose?.({} as CloseEvent);
      },
      close() {},
    } as WebSocket;
    queueMicrotask(() => ws.onopen?.({} as Event));
    return ws;
  });
  expect(result.size).toBe(2);
  expect(sent[1]).toEqual(['book.BTC-B.none.10.100ms']);
});
it('keeps crossed books, measures executable size and rejects thin snapshots', () => {
  const r = {
    t: 'option' as const,
    id: 'BTC-A',
    time: 1,
    mark: 3,
    bids: [[2, 1] as [number, number]],
    asks: [[1, 2] as [number, number]],
    flags: [],
    volume: null,
    coin: null,
    iv: null,
    open: null,
    future: null,
  };
  expect(check([r], [], 0)).toBe(1);
  expect(r.flags).toContain('crossed');
  expect(
    weighted(
      [
        [1, 7.6],
        [2, 10],
        [3, 16],
      ],
      12,
    ),
  ).toBeCloseTo((7.6 + 8.8) / 12);
  expect(
    weighted(
      [
        [1, 7.6],
        [2, 10],
        [3, 16],
      ],
      40,
    ),
  ).toBeNull();
});
