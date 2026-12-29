import { settings, json, num, type Option, type Row, type Level } from './types.js';
export type SocketFactory = () => WebSocket;
type Book = { change_id?: number; instrument_name: string; timestamp: number; bids: Level[]; asks: Level[] };
export async function books(ids: string[], connect: SocketFactory = () => new WebSocket('wss://www.deribit.com/ws/api/v2')) {
  const seen = new Map<string, Book>(),
    wanted = new Set(ids);
  for (let attempt = 0; attempt < 2 && wanted.size; attempt++)
    await new Promise<void>((resolve) => {
      const ws = connect();
      const end = () => {
        clearTimeout(timer);
        ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null;
        ws.close();
        resolve();
      };
      const timer = setTimeout(end, settings.bookWaitSeconds * 1000);
      ws.onerror = ws.onclose = end;
      ws.onopen = () => {
        const channels = [...wanted].map((k) => 'book.' + k + '.none.10.100ms');
        for (let i = 0; i < channels.length; i += 400)
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: i + 1,
              method: 'public/subscribe',
              params: { channels: channels.slice(i, i + 400) },
            }),
          );
      };
      ws.onmessage = (e) => {
        try {
          const b: Book = JSON.parse(String(e.data))?.params?.data;
          if (
            !b ||
            !wanted.has(b.instrument_name) ||
            !b.timestamp ||
            ![b.bids, b.asks].every(
              (side) => Array.isArray(side) && side.every((l) => l.length === 2 && l.every(Number.isFinite)),
            )
          )
            return;
          seen.set(b.instrument_name, b);
          wanted.delete(b.instrument_name);
          if (!wanted.size) end();
        } catch {
          /* wait for a valid snapshot */
        }
      };
    }).catch(() => {});
  return seen;
}
interface Summary {
  instrument_name: string;
  creation_timestamp: number;
  bid_price: number;
  ask_price: number;
  mark_price: number;
  mark_iv: number;
  underlying_price: number;
  underlying_index: string;
  open_interest: number;
  volume: number;
  funding_8h: number;
  estimated_delivery_price: number;
}
export async function options(coins: string[], get = json, connect?: SocketFactory) {
  const all = await Promise.all(
    coins
      .map(async (coin) => {
        const [opts, futs]: Summary[][] = await Promise.all(
          ['option', 'future'].map(async (kind) => {
            const { result } = await get(
              'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=' + coin + '&kind=' + kind,
            );
            const list = result.filter((r: Summary) => r.instrument_name.startsWith(coin + '-'));
            if (!list.length) throw Error('Empty list');
            return list;
          }),
        );
        return { coin, opts, futs };
      })
      .map((p) => p.catch(() => null)),
  );
  const depth = await books(
    all.flatMap((c) => c?.opts.map((o) => o.instrument_name) ?? []),
    connect,
  );
  const results = new Map<string, Row[]>();
  for (const group of all) {
    if (!group || group.opts.some((o) => !depth.has(o.instrument_name))) continue;
    const { coin, opts, futs } = group;
    const rows: Row[] = opts.map((o): Option => {
      const b = depth.get(o.instrument_name)!;
      return {
        t: 'option',
        id: o.instrument_name,
        time: Math.floor(b.timestamp / 1000),
        changeId: b.change_id ?? null,
        bids: b.bids.slice(0, settings.bookLevels),
        asks: b.asks.slice(0, settings.bookLevels),
        mark: num(o.mark_price),
        iv: num(o.mark_iv),
        coin: num(o.underlying_price),
        future: o.underlying_index ?? null,
        open: num(o.open_interest),
        volume: num(o.volume),
        flags: [],
      };
    });
    for (const f of futs)
      rows.push({
        t: 'future',
        id: f.instrument_name,
        time: Math.floor(f.creation_timestamp / 1000),
        bid: num(f.bid_price),
        ask: num(f.ask_price),
        mark: num(f.mark_price),
        open: num(f.open_interest),
        funding: f.instrument_name.endsWith('PERPETUAL') ? num(f.funding_8h) : null,
      });
    const idx = await get(
      'https://www.deribit.com/api/v2/public/get_index_price?index_name=' + coin.toLowerCase() + '_usd',
    ).catch(() => null);
    if (!idx?.result?.index_price) continue;
    rows.push({
      t: 'index',
      id: coin + '_USD',
      mark: idx.result.index_price,
      time: Math.floor(Date.now() / 1000),
      bid: null,
      ask: null,
      open: null,
      funding: null,
    });
    results.set(coin, rows);
  }
  return results;
}
