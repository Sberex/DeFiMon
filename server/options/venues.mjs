import { json } from './markets.mjs';
const der = 'https://www.deribit.com/api/v2/public/';
const derive = 'https://api.derive.xyz/v3/public/';
const ok = 'https://www.okx.com/api/v5/';
const cache = new Map();
async function metadata(key, load) {
  if (cache.get(key)?.until > Date.now()) return cache.get(key).data;
  // Both assets request the same Derive catalog concurrently.
  const data = load();
  for (const [name, v] of cache) if (v.until <= Date.now()) cache.delete(name);
  cache.set(key, { data, until: Date.now() + (key.includes('-') ? 21600000 : 900000) });
  try {
    return await data;
  } catch (err) {
    if (cache.get(key)?.data === data) cache.delete(key);
    throw err;
  }
}
function bracket(dates, ends) {
  const sorted = [...new Set(dates)].sort((a, b) => a - b).filter((d) => d > Date.now());
  return new Set(
    ends.flatMap((t) => [sorted.filter((x) => x <= t).at(-1), sorted.find((x) => x >= t)]).filter(Boolean),
  );
}
async function pool(items, n, fn) {
  const result = [];
  let index = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (index < items.length) {
        const item = items[index++];
        try {
          const value = await fn(item);
          if (value) result.push(value);
        } catch {
          /* count only verified quotes */
        }
      }
    }),
  );
  return result;
}
// Subscribe once per snapshot. Continuously streaming overnight wastes bandwidth.
async function tickers(names) {
  const result = new Map();
  if (!names.length) return result;
  await new Promise((resolve) => {
    const socket = new WebSocket('wss://www.deribit.com/ws/api/v2');
    function done() {
      clearTimeout(timer);
      socket.close();
      resolve();
    }
    const timer = setTimeout(done, 1400);
    socket.onerror = done;
    socket.onclose = () => {
      clearTimeout(timer);
      resolve();
    };
    socket.onopen = () => {
      for (let i = 0; i < names.length; i += 100)
        socket.send(
          JSON.stringify({
            jsonrpc: '2.0',
            id: i + 1,
            method: 'public/subscribe',
            params: { channels: names.slice(i, i + 100).map((n) => 'ticker.' + n + '.100ms') },
          }),
        );
    };
    socket.onmessage = (msg) => {
      try {
        const q = JSON.parse(msg.data).params?.data;
        if (names.includes(q?.instrument_name)) result.set(q.instrument_name, q);
        if (result.size === names.length) done();
      } catch {
        done();
      }
    };
  });
  return result;
}
export async function deribit(asset, ends, { spot, rate }) {
  const instruments = await metadata(
    'der' + asset,
    async () => (await json(der + 'get_instruments?currency=' + asset + '&kind=option&expired=false')).result,
  );
  const dates = bracket(
    instruments.map((m) => m.expiration_timestamp),
    ends,
  );
  const choices = instruments.filter(
    (m) =>
      dates.has(m.expiration_timestamp) &&
      m.is_active &&
      m.instrument_type === 'reversed' &&
      m.quote_currency === asset &&
      m.base_currency === asset &&
      m.contract_size === 1,
  );
  // Use an OTM strip on each side. A missing contract never becomes a zero price.
  const selected = [...dates].flatMap((d) =>
    ['put', 'call'].flatMap((side) =>
      choices
        .filter(
          (m) =>
            m.expiration_timestamp === d &&
            m.option_type === side &&
            (side === 'put' ? m.strike * rate <= spot * 1.005 : m.strike * rate >= spot * 0.995),
        )
        .sort((a, b) => Math.abs(a.strike * rate - spot) - Math.abs(b.strike * rate - spot))
        .slice(0, 7),
    ),
  );
  const start = Date.now();
  const quotes = await tickers(selected.map((m) => m.instrument_name));
  return pool(selected, 4, async (m) => {
    if (Date.now() - start > 3800) return;
    const id = m.instrument_name;
    if (quotes.size && !quotes.has(id)) return;
    const q = quotes.get(id) ?? (await json(der + 'ticker?instrument_name=' + encodeURIComponent(id))).result;
    if (q?.instrument_name !== id || q.state !== 'open') return;
    return {
      id,
      expiry: m.expiration_timestamp,
      strike: m.strike * rate,
      put: m.option_type === 'put',
      time: q.timestamp,
      received: Date.now(),
      forward: q.underlying_price * rate,
      index: q.index_price * rate,
      bid: q.best_bid_price,
      ask: q.best_ask_price,
      bi: q.bid_iv / 100,
      ai: q.ask_iv / 100,
      bidSize: q.best_bid_amount,
      askSize: q.best_ask_amount,
      tick: m.tick_size,
      multiplier: 1,
      currency: asset,
    };
  });
}
export async function deriveQuotes(asset, ends, { rate }) {
  const names = await metadata('drv', async () => (await json(derive + 'get_all_live_instruments', {})).result);
  const dates = bracket(
    names
      .filter((n) => n.startsWith(asset + '-') && /^\w+-\d{8}-[\d.]+-[CP]$/.test(n))
      .map((n) => {
        const s = n.split('-')[1];
        return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6), 8);
      }),
    ends,
  );
  return (
    await Promise.all(
      [...dates].map(async (d) => {
        const expiry_date = new Date(d).toISOString().slice(0, 10).replaceAll('-', '');
        const response = await json(derive + 'get_tickers', {
          currency: asset,
          instrument_type: 'option',
          expiry_date,
        });
        // Apply necessary curve filters before paying for per-strike metadata.
        const entries = Object.entries(response.result.tickers).filter(([id, q]) => {
          const [, date, strike, side] = id.split('-');
          const v = q.option_pricing;
          return (
            date === expiry_date &&
            v &&
            (side === 'P') === +strike < +v.f &&
            +q.A > 0 &&
            +q.B > 0 &&
            +q.a > +q.b &&
            +q.b > 0 &&
            +v.ai >= +v.bi &&
            +v.bi >= 0.05 &&
            +v.ai <= 2.5 &&
            v.ai - v.bi <= 0.15
          );
        });
        return pool(entries, 5, async ([id, q]) => {
          const m = await metadata(
            id,
            async () => (await json(derive + 'get_instrument', { instrument_name: id })).result,
          );
          const v = q.option_pricing;
          if (
            m.instrument_name !== id ||
            m.base_currency !== asset ||
            m.quote_currency !== 'USDC' ||
            !m.is_active ||
            m.option_details.expiry * 1000 !== d
          )
            return;
          return {
            id,
            expiry: d,
            time: +q.t,
            received: Date.now(),
            put: m.option_details.option_type === 'P',
            strike: +m.option_details.strike * rate,
            index: +q.I * rate,
            forward: +v.f * rate,
            multiplier: v.df * v.f,
            tick: +m.tick_size,
            bid: +q.b,
            ask: +q.a,
            bidSize: +q.B,
            askSize: +q.A,
            ai: +v.ai,
            bi: +v.bi,
            currency: 'USDC',
          };
        });
      }),
    )
  ).flat();
}
export async function okxQuotes(asset, ends, { rate }) {
  const family = asset + '-USD',
    query = '?instType=OPTION&instFamily=' + family;
  const [meta, prices, summaries, index] = await Promise.all([
    metadata('ok' + asset, () => json(ok + 'public/instruments' + query)),
    json(ok + 'market/tickers' + query),
    json(ok + 'public/opt-summary?instFamily=' + family),
    json(ok + 'market/index-tickers?instId=' + family),
  ]);
  const dates = bracket(
    meta.data.map((m) => +m.expTime),
    ends,
  );
  const pricesById = new Map(prices.data.map((p) => [p.instId, p])),
    vols = new Map(summaries.data.map((p) => [p.instId, p]));
  return meta.data
    .filter(
      (m) =>
        dates.has(+m.expTime) &&
        m.state === 'live' &&
        m.ctType === 'inverse' &&
        m.settleCcy === asset &&
        m.ctMult > 0 &&
        m.ctVal > 0 &&
        pricesById.has(m.instId) &&
        vols.has(m.instId),
    )
    .map((m) => {
      const q = pricesById.get(m.instId),
        v = vols.get(m.instId);
      return {
        id: m.instId,
        expiry: +m.expTime,
        strike: +m.stk * rate,
        put: m.optType === 'P',
        time: Math.min(+q.ts, +v.ts, +index.data[0].ts),
        received: Date.now(),
        forward: +v.fwdPx * rate,
        index: +index.data[0].idxPx * rate,
        bid: +q.bidPx,
        ask: +q.askPx,
        bidSize: +q.bidSz,
        askSize: +q.askSz,
        bi: +v.bidVol,
        ai: +v.askVol,
        tick: +m.tickSz,
        multiplier: 1,
        contractSize: +m.ctMult * m.ctVal,
        currency: asset,
      };
    });
}
