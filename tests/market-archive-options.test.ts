import { it, expect } from 'vitest';
import { books, options } from '../server/market-archive/options.js';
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
  expect(check([r], [])).toEqual({ gaps: 1, short: false });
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
it('does not mistake a rounding remainder for a missing coin, and an unread book has no price', () => {
  expect(
    weighted(
      [
        [1, 0.1],
        [2, 0.2],
      ],
      0.1 + 0.2,
    ),
  ).toBeCloseTo(5 / 3);
  expect(weighted(null, 1)).toBeNull();
});
/** Deribit with two options, of which only the given books answer. */
function deribit(answers: string[], broken: string[] = []) {
  const summary = (instrument_name: string) => ({
    instrument_name,
    creation_timestamp: 5000,
    mark_price: 0.1,
    estimated_delivery_price: 50000,
  });
  const get = async (url: string) => {
    if (broken.some((b) => url.includes(b))) throw Error('Source unavailable');
    if (url.includes('get_index_price')) return { result: { index_price: 50001 } };
    return { result: url.includes('kind=future') ? [summary('BTC-PERPETUAL')] : [summary('BTC-A-C'), summary('BTC-B-C')] };
  };
  const connect = () => {
    const ws = {
      send() {
        for (const instrument_name of answers)
          ws.onmessage?.({
            data: JSON.stringify({ params: { data: { instrument_name, timestamp: 9000, change_id: 7, bids: [[0.1, 1]], asks: [] } } }),
          } as MessageEvent);
        ws.onclose?.({} as CloseEvent);
      },
      close() {},
    } as unknown as WebSocket;
    queueMicrotask(() => ws.onopen?.({} as Event));
    return ws;
  };
  return { get, connect };
}
it('keeps the coin when one book, the futures or the index price do not come', async () => {
  const { get, connect } = deribit(['BTC-A-C'], ['kind=future', 'get_index_price']);
  const rows = await options('BTC', get, connect);
  expect(rows).toMatchObject([
    { id: 'BTC-A-C', time: 9, bids: [[0.1, 1]], asks: [], flags: [] },
    { id: 'BTC-B-C', time: 5, bids: null, asks: null, mark: 0.1, flags: ['noBook'] },
    { t: 'index', id: 'BTC_USD', mark: 50000 },
  ]);
  const full = deribit(['BTC-A-C', 'BTC-B-C']);
  expect((await options('BTC', full.get, full.connect)).map((r) => r.t)).toEqual(['option', 'option', 'future', 'index']);
  await expect(options('BTC', deribit([], ['kind=option']).get, connect)).rejects.toThrow();
});
