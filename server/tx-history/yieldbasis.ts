import { parseAbi, toEventSelector, zeroAddress, type Address } from 'viem';
import type { PoolPosition } from '../../src/pools.js';
import { readAll, reader, split, whole } from '../liquidity/reads.js';
import { contract, escrows, inCoin, knownMarkets, readWorth, type Market } from '../liquidity/yieldbasis.js';
import type { ChainClient } from '../rpc.js';
import type { MeasuredAmount } from './onchain.js';
import { holdingKey, splitKey, type ChainTx, type HoldingKey, type InterpretedTx, type Location } from './types.js';
/**
 * Yieldbasis in History (docs/amms/yieldbasis-specification.md, "Since the deposit, in History"). A share, staked or not, in the
 * wallet or in its Hybrid Vault, is one position per market, counted in the coin that was put in. Staking and moving it
 * between these places changes nothing. YB and fees belong to the wallet from the day they can be claimed.
 */
export const isYieldbasis = (location: string) => location.startsWith('yieldbasis');
const poolAt = (market: number) => `yieldbasis:${market}`, waitingAt = (what: number | string) => `yieldbasis-waiting:${what}`, vaultAt = (vault: string) => `yieldbasis-vault:${vault}`;
const FEES = waitingAt('fees'), USD = 'usd', NAME = 'Yieldbasis';
const lc = (a: string) => a.toLowerCase(), YB = lc(contract('yb')), VE = lc(contract('votingEscrow')), DISTRIBUTOR = lc(contract('feeDistributor')), LOCK = `held:${VE}`, PLANS = escrows.map(lc);
const abi = parseAbi([
  'function market_count() view returns(uint256)', 'function markets(uint256) view returns(address asset,address pool,address amm,address lt,address oracle,address vp,address gauge)', 'function balanceOf(address) view returns(uint256)', 'function previewRedeem(uint256) view returns(uint256)',
  'function convertToAssets(uint256) view returns(uint256)', 'function asset() view returns(address)', 'function preview_claim(address,address) view returns(uint256)', 'function user_to_vault(address) view returns(address)', 'function crvusd_vault() view returns(address)',
  'function recipient_to_cliff(address) view returns(address)', 'function locked(address) view returns(int256,uint256)',
]);
const feeAbi = parseAbi(['function preview_claim(address,uint256,bool) returns(address[],uint256[])']);
const ask = reader(abi), askFees = reader(feeAbi);
const TRANSFER = toEventSelector('Transfer(address,address,uint256)'), DEPOSIT = toEventSelector('Deposit(address,address,uint256,uint256)'), WITHDRAW = toEventSelector('Withdraw(address,address,address,uint256,uint256)');
const word = (data: string, i: number) => BigInt(`0x${data.slice(2 + 64 * i, 66 + 64 * i) || '0'}`), person = (topic: string) => lc(`0x${topic.slice(26)}`), size = (n: bigint) => n < 0n ? -n : n;
/** The block of 15 September 2025 in which the factory was made. Before it nothing was there to ask. */
const FIRST_BLOCK = 23_371_071;
/** What the wallet had at Yieldbasis at one block. A null could not be read; a contract that did not exist yet held nothing. */
interface State {
  /** Shares by market, staked ones turned into plain ones, and what they are worth in the market's coin. */
  shares: Map<number, bigint | null>; worth: Map<number, number | null>;
  /** YB that could be claimed: by market, or by the contract of a vesting plan. */
  waiting: Map<number | string, number | null>;
  /** Fees for locked YB by coin. */
  fees: Map<string, number> | null;
  /** crvUSD that the Hybrid Vault keeps, and locked YB. */
  cash: number | null; locked: number | null;
}
export interface YieldbasisMoves { changes: { location: string; token: string; amount: number }[]; kinds: Set<'position' | 'reward'>; /** Pools whose shares came from or went to somebody else. */ passed: Set<string>; parties: string[]; notes: string[] }
/** Amounts that the replay puts in the place of its own at the end of a period, going back: what the pool made since is its result. */
export type PoolResets = Map<string, Map<string, Map<string, number>>>;
/** A holding that grew evenly between two moments, in token units a second. */
export interface Growth { from: number; to: number; perSecond: number }
/** What the wallet had there at every month start and right after each of its transactions. */
export interface YieldbasisReadings { marks: { time: number; block: number; state: State }[]; after: Map<number, State>; fees: boolean }
export interface YieldbasisPast { measured: Map<number, Map<string, Map<string, MeasuredAmount>>>; resets: PoolResets; growth: Map<HoldingKey, Growth[]> }
export type YieldbasisBook = Awaited<ReturnType<typeof openYieldbasis>>;

/** The same, when one of these contracts belongs to Yieldbasis. Null for transactions that have nothing to do with it. */
export async function yieldbasisIn(client: ChainClient, address: string, block: number, contracts: Iterable<string>) {
  const own = new Set([...(await knownMarkets(client, BigInt(block))).flatMap(m => [m.share, m.gauge ?? '']), DISTRIBUTOR, ...PLANS].map(lc));
  return [...contracts].some(c => own.has(lc(c))) ? openYieldbasis(client, address, block) : null;
}
/** The markets and the wallet's own contracts there. */
export async function openYieldbasis(client: ChainClient, address: string, block: number) {
  const wallet = lc(address) as Address, markets = await knownMarkets(client, BigInt(block)), stable = markets[0]?.stable ?? zeroAddress;
  const [found, ...cliffs] = await readAll(client, [ask(contract('hybridVaultFactory'), 'user_to_vault', [wallet]), ...PLANS.map(p => ask(p, 'recipient_to_cliff', [wallet]))], BigInt(block)) as (Address | null)[];
  const real = (a: Address | null) => a && a !== zeroAddress ? lc(a) as Address : null, vault = real(found), own = vault ? [wallet, vault] : [wallet], mine = new Set<string>(own);
  // What a plan with a waiting time holds is in a contract of its own, which History does not follow.
  const plans = PLANS.filter((_, i) => !real(cliffs[i])), cliffOf = new Set(cliffs.map(real).filter(x => x !== null));
  const receipts = new Set(markets.flatMap(m => [m.share, ...(m.gauge ? [m.gauge] : [])])), byShare = new Map(markets.map(m => [m.share as string, m]));
  const place = (id: string): Location => {
    const cut = id.indexOf(':'), what = id.slice(cut + 1), m = markets[Number(what)], name = m && /^\d+$/.test(what) ? `${m.symbol} market ${m.index}` : '';
    return id.startsWith('yieldbasis:') ? { id, label: `${NAME} ${name}`, protocol: NAME, kind: 'lp' } : id.startsWith('yieldbasis-vault:') ? { id, label: 'crvUSD in the Hybrid Vault', protocol: NAME, kind: 'held' }
      : { id, label: name ? `YB not claimed yet, ${name}` : id === FEES ? 'Fees for locked YB, not claimed yet' : id === LOCK ? 'Locked YB' : 'YB from a vesting plan, not claimed yet', protocol: NAME, kind: id === LOCK ? 'held' : 'rewards' };
  };
  async function state(at: number, want: { worth?: boolean; fees?: boolean } = {}): Promise<State> {
    const all = markets.map(m => m.index); if (at < FIRST_BLOCK) return { shares: new Map(all.map(i => [i, 0n])), worth: new Map(all.map(i => [i, 0])), waiting: new Map([...all, ...plans].map(i => [i, 0])), fees: new Map(), cash: 0, locked: 0 };
    const block = BigInt(at), sizes = markets.map(m => 1 + own.length * (m.gauge ? 3 : 1));
    const answers = await readAll(client, [ask(contract('factory'), 'market_count'), ask(VE, 'locked', [wallet]), ...(vault ? [ask(vault, 'crvusd_vault')] : []), ...(want.fees ? [askFees(DISTRIBUTOR, 'preview_claim', [wallet, 50n, false])] : []), ...plans.map(p => ask(p, 'balanceOf', [wallet])),
      ...markets.flatMap(m => [ask(contract('factory'), 'markets', [BigInt(m.index)]), ...own.flatMap(o => [ask(m.share, 'balanceOf', [o]), ...(m.gauge ? [ask(m.gauge, 'balanceOf', [o]), ask(m.gauge, 'preview_claim', [YB, o])] : [])])])], block);
    const next = answers.values(), take = () => next.next().value, count = Number(take() as bigint | null ?? 0n), lock = take() as readonly [bigint, bigint] | null, savings = vault ? take() as Address | null : null, fees = want.fees ? take() as readonly [readonly Address[], readonly bigint[]] | null : null;
    const out: State = { shares: new Map(), worth: new Map(), waiting: new Map(), fees: null, cash: vault && savings ? null : 0, locked: lock ? whole(lock[0], 18) : count ? null : 0 };
    for (const p of plans) { const v = take() as bigint | null; out.waiting.set(p, v === null ? 0 : whole(v, 18)); }
    const rows = split([...next], sizes) as [readonly Address[] | null, ...(bigint | null)[]][];
    const staked = markets.flatMap((m, i) => { const here = rows[i][0], there = m.index < count && here && m.gauge && lc(here[6]) === m.gauge; return m.gauge && there ? own.flatMap((_, o) => { const units = rows[i][2 + o * 3] as bigint | null; return units ? [{ i, units }] : []; }) : []; });
    const [turned, kept] = await Promise.all([readAll(client, staked.map(s => ask(markets[s.i].gauge!, 'previewRedeem', [s.units])), block) as Promise<(bigint | null)[]>, vault && savings ? readAll(client, [ask(savings, 'balanceOf', [vault])], block) as Promise<(bigint | null)[]> : [0n]]);
    markets.forEach((m, i) => {
      if (m.index >= count) { out.shares.set(m.index, 0n); out.waiting.set(m.index, 0); return; }
      const [here, ...r] = rows[i], live = !!here && !!m.gauge && lc(here[6]) === m.gauge, step = m.gauge ? 3 : 1, free = own.map((_, o) => r[o * step]), plain = staked.flatMap((s, k) => s.i === i ? [turned[k]] : []);
      const waits = live ? own.map((_, o) => r[o * 3 + 2]) : [], units = live ? own.map((_, o) => r[o * 3 + 1]) : [];
      out.shares.set(m.index, !here || free.includes(null) || plain.includes(null) || units.includes(null) ? null : [...free, ...plain].reduce<bigint>((s, v) => s + v!, 0n));
      out.waiting.set(m.index, !here || waits.includes(null) ? null : whole(waits.reduce<bigint>((s, v) => s + v!, 0n), 18));
    });
    const due = new Map<string, bigint>(); fees?.[0].forEach((t, i) => { if (fees[1][i]) due.set(lc(t), (due.get(lc(t)) ?? 0n) + fees[1][i]); });
    const open = want.worth ? markets.filter(m => out.shares.get(m.index)) : [], paid = [...due].flatMap(([t, units]) => byShare.has(t) ? [{ market: byShare.get(t)!, units }] : []);
    const list = [...open.map(m => ({ market: m, units: out.shares.get(m.index)! })), ...paid].map(x => ({ ...x, staked: false, waiting: [] }));
    const [reading, [cash]] = await Promise.all([list.length ? readWorth(client, block, 0, list) : null, kept[0] ? readAll(client, [ask(savings!, 'convertToAssets', [kept[0]])], block) as Promise<(bigint | null)[]> : kept]);
    const coins = list.map((h, i) => { const w = reading!.worth[i]; return w ? inCoin(w, reading!, h.market) : null; });
    for (const m of want.worth ? markets : []) { const i = open.indexOf(m); out.worth.set(m.index, i < 0 ? out.shares.get(m.index) === null ? null : 0 : coins[i]); }
    if (want.fees && (fees || !out.locked)) { out.fees = new Map(); paid.forEach((p, i) => { const v = coins[open.length + i]; if (v === null) out.fees = null; else out.fees?.set(p.market.asset, (out.fees.get(p.market.asset) ?? 0) + v); }); }
    if (vault && savings) out.cash = cash === null ? null : whole(cash, 18);
    return out;
  }
  /** What a number of shares is worth in the market's coin. Zero when the market gives no answer, with a note. */
  async function worthOf(m: Market, units: bigint, block: number, notes: string[]) {
    const r = await readWorth(client, BigInt(block), 0, [{ market: m, staked: false, units, waiting: [] }]), v = r.worth[0] && inCoin(r.worth[0], r, m);
    if (v === null) notes.push(`What ${m.symbol} shares of ${NAME} were worth could not be read.`);
    return v ?? 0;
  }
  /** What one transaction did to the wallet's holdings here. Coins that the wallet itself paid or got are booked by the caller. */
  async function moves(tx: ChainTx): Promise<YieldbasisMoves | null> {
    const logs = tx.receipt.logs.map(l => ({ ...l, address: lc(l.address) })), changes: YieldbasisMoves['changes'] = [], kinds: YieldbasisMoves['kinds'] = new Set(), passed = new Set<string>(), parties = new Set<string>(), notes: string[] = [];
    const add = (location: string, token: string, amount: number) => { if (amount) changes.push({ location, token, amount }); };
    const sent = logs.filter(l => l.topics[0] === TRANSFER && l.topics.length === 3).map(l => ({ token: l.address, from: person(l.topics[1]!), to: person(l.topics[2]!), value: word(l.data, 0) })).filter(t => t.value && t.from !== t.to);
    const events = (topic: string, own: (address: string) => boolean) => logs.filter(l => l.topics[0] === topic && l.topics.length === (topic === DEPOSIT ? 3 : 4) && own(l.address)).map(l => ({ at: l.address, owner: person(l.topics.at(-1)!), assets: word(l.data, 0), shares: word(l.data, 1) }));
    const net = (token: string) => sent.reduce((s, t) => t.token !== token ? s : s + (mine.has(t.to) ? t.value : 0n) - (mine.has(t.from) ? t.value : 0n), 0n);
    for (const m of markets) {
      if (!logs.some(l => l.address === m.share || l.address === m.gauge)) continue;
      const id = poolAt(m.index), into = events(DEPOSIT, a => a === m.gauge).filter(e => mine.has(e.owner)), out = events(WITHDRAW, a => a === m.gauge).filter(e => mine.has(e.owner)), sum = (list: { assets: bigint; shares: bigint }[], part: 'assets' | 'shares') => list.reduce((s, e) => s + e[part], 0n);
      let change = net(m.share) + sum(into, 'assets') - sum(out, 'assets');
      // Staked shares that somebody sent or received as they are.
      const other = m.gauge ? net(m.gauge) - sum(into, 'shares') + sum(out, 'shares') : 0n;
      if (other) { const [plain] = await readAll(client, [ask(m.gauge!, 'previewRedeem', [size(other)])], BigInt(tx.block - (other < 0n ? 1 : 0))) as [bigint | null]; if (plain === null) notes.push('Staked shares could not be read.'); else change += other < 0n ? -plain : plain; }
      // Coins that went into the market or came out of it for these shares, also through a helper contract.
      let rest = change, coins = 0n; const put = events(DEPOSIT, a => a === m.share), took = events(WITHDRAW, a => a === m.share), near = size(change) / 1_000_000n + 1000n;
      for (const e of put) if (mine.has(e.owner)) { coins += e.assets; rest -= e.shares; }
      for (const e of took) if (mine.has(e.owner)) { coins -= e.assets; rest += e.shares; }
      for (const e of put) if (!mine.has(e.owner) && e.shares <= rest + near) { coins += e.assets; rest -= e.shares; }
      for (const e of took) if (!mine.has(e.owner) && e.shares <= near - rest) { coins -= e.assets; rest += e.shares; }
      if (coins) { add(id, m.asset, whole(coins, m.decimals)); kinds.add('position'); }
      if (size(rest) <= near) { if (into.length || out.length) kinds.add('position'); continue; }
      // A balanced withdrawal writes no event of its own: the shares are burnt, all coins go out, and crvUSD pays the loan.
      const inside = new Set([m.pool, m.amm, m.share].map(lc)), burnt = sent.reduce((s, t) => t.token === m.share && t.to === zeroAddress && !(m.gauge && t.from === m.gauge) ? s + t.value : s, 0n) - sum(took, 'shares');
      if (rest < 0n && burnt > near) {
        const flow = (token: string) => sent.reduce((s, t) => t.token !== token ? s : s + (t.from === m.share && !inside.has(t.to) ? t.value : 0n) - (t.to === m.share && !inside.has(t.from) ? t.value : 0n), 0n), part = Math.min(1, Number(-rest) / Number(burnt));
        add(id, m.asset, -whole(flow(m.asset), m.decimals) * part); add(id, m.stable, -whole(flow(m.stable), 18) * part); kinds.add('position'); rest += burnt < -rest ? burnt : -rest;
        if (size(rest) <= near) continue;
      }
      // The rest came from somebody or went to somebody as shares.
      const worth = await worthOf(m, size(rest), tx.block - (rest < 0n ? 1 : 0), notes), sign = rest < 0n ? -1 : 1;
      add(id, m.asset, sign * worth);
      const here = (a: string) => mine.has(a) || a === m.gauge, others = sent.filter(t => t.token === m.share || t.token === m.gauge).map(t => sign > 0 ? [t.to, t.from] : [t.from, t.to]).filter(([near, far]) => here(near!) && !here(far!) && far !== zeroAddress).map(([, far]) => far!);
      if (sign > 0 && others.includes(DISTRIBUTOR)) { add(FEES, m.asset, -worth); kinds.add('reward'); } else { passed.add(id); for (const a of others) parties.add(a); }
    }
    for (const t of sent) {
      if (!mine.has(t.to) || mine.has(t.from)) continue;
      const m = markets.find(x => x.gauge === t.from);
      if (m && t.token !== m.share) { if (t.token === YB) add(waitingAt(m.index), YB, -whole(t.value, 18)); kinds.add('reward'); }
      if (t.from === DISTRIBUTOR && !byShare.has(t.token)) kinds.add('reward');
      if (t.token === YB && plans.includes(t.from)) { add(waitingAt(t.from), YB, -whole(t.value, 18)); kinds.add('reward'); }
      if (t.token === YB && cliffOf.has(t.from as Address)) kinds.add('reward');
    }
    // crvUSD that the Hybrid Vault keeps in a savings vault of its owner's choice.
    if (vault) {
      const savings = (a: string) => !receipts.has(a as Address);
      for (const [topic, sign] of [[DEPOSIT, 1], [WITHDRAW, -1]] as const) for (const e of events(topic, savings)) if (e.owner === vault) { add(vaultAt(vault), stable, sign * whole(e.assets, 18)); kinds.add('position'); }
      for (const t of sent) if ((t.from === vault && t.to === wallet || t.from === wallet && t.to === vault) && savings(t.token) && t.token !== stable && t.token !== YB && !markets.some(m => m.asset === t.token)) {
        const [asset, value] = await readAll(client, [ask(t.token, 'asset'), ask(t.token, 'convertToAssets', [t.value])], BigInt(tx.block)) as [Address | null, bigint | null];
        if (asset && lc(asset) === stable && value !== null) { add(vaultAt(vault), stable, (t.to === vault ? 1 : -1) * whole(value, 18)); kinds.add('position'); }
      }
    }
    return changes.length || kinds.size ? { changes, kinds, passed, parties: [...parties], notes } : null;
  }
  /** Everything the wallet has here at the closing block. Null when it has nothing. */
  async function today(block: number): Promise<Map<string, Map<string, number>> | null> {
    const first = await state(block, { worth: true, fees: true }), holdings = new Map<string, Map<string, number>>(), put = (location: string, token: string, amount: number | null) => {
      if (amount === null) throw new Error(`${NAME} did not answer`);
      if (amount > 0) holdings.set(location, new Map([...holdings.get(location) ?? [], [token, amount]]));
    };
    for (const m of markets) { put(poolAt(m.index), m.asset, first.worth.get(m.index)!); put(waitingAt(m.index), YB, first.waiting.get(m.index)!); }
    for (const p of plans) put(waitingAt(p), YB, first.waiting.get(p)!);
    if (vault) put(vaultAt(vault), stable, first.cash);
    put(LOCK, YB, first.locked);
    for (const [coin, amount] of first.fees ?? []) put(FEES, coin, amount);
    return holdings.size ? holdings : null;
  }
  /** Reads the months between: `marks` are the last blocks before each month start, oldest first, and the closing block. */
  async function readings(all: InterpretedTx[], marks: { time: number; block: number }[]): Promise<YieldbasisReadings> {
    const first = marks[0], own = !first ? [] : all.filter(e => e.block > first.block && [...e.deltas.keys()].some(k => isYieldbasis(splitKey(k).location))), fees = all.some(e => [...e.deltas.keys()].some(k => [LOCK, FEES].includes(splitKey(k).location)));
    const [states, after] = await Promise.all([Promise.all(marks.map(m => state(m.block, { worth: true, fees: true }))), Promise.all([...new Set(own.map(e => e.block))].map(async b => [b, await state(b, { fees })] as const))]);
    return { marks: marks.map((m, i) => ({ ...m, state: states[i]! })), after: new Map(after), fees: fees || states.some(s => !!s.locked || !!s.fees?.size) };
  }
  /**
   * For each market the replay gets the amounts with which a period began plus what was moved in it, so that the pool's result
   * is booked at the period's end and at that day's price, as the specification says. A period ends at a month start, at the
   * closing time, or when the last share leaves. YB and fees grow evenly between two readings.
   */
  function past({ marks, after, fees }: YieldbasisReadings, all: InterpretedTx[], holdings: Map<HoldingKey, number>, anchorTime: number, price: (token: string, time: number) => number | null): YieldbasisPast {
    const out: YieldbasisPast = { measured: new Map(), resets: new Map(), growth: new Map() };
    // Fees are paid in shares of many markets, so what waits is kept in dollars, like Merkl rewards.
    const toUsd = (amounts: Map<HoldingKey, number>, time: number) => { for (const [k, v] of [...amounts]) { const s = splitKey(k); if (s.location !== FEES || s.token === USD) continue; amounts.delete(k); const key = holdingKey(s.network, FEES, USD); amounts.set(key, (amounts.get(key) ?? 0) + v * (price(s.token, time) ?? 0)); } };
    toUsd(holdings, anchorTime); for (const e of all) toUsd(e.deltas, e.timestamp);
    const usd = (coins: Map<string, number> | null, t: number) => { if (!coins) return null; let sum = 0; for (const [c, v] of coins) { const p = price(c, t); if (p === null) return null; sum += v * p; } return sum; };
    const points = [...marks.map(m => ({ time: Math.min(m.time, anchorTime), block: m.block, event: null as InterpretedTx | null, state: m.state })), ...all.filter(e => after.has(e.block)).map(e => ({ time: e.timestamp, block: e.block, event: e, state: after.get(e.block)! }))]
      .sort((a, b) => a.block - b.block || (a.event ? 0 : 1) - (b.event ? 0 : 1) || (a.event && b.event ? a.event.index - b.event.index : a.time - b.time));
    const at = (e: InterpretedTx, location: string) => new Map([...e.deltas].map(([k, v]) => [splitKey(k), v] as const).filter(([s]) => s.location === location).map(([s, v]) => [s.token, v]));
    const plus = (a: Map<string, number>, b: Map<string, number>) => { const sum = new Map(a); for (const [k, v] of b) sum.set(k, (sum.get(k) ?? 0) + v); return sum; };
    for (const m of markets) {
      const id = poolAt(m.index); let start: Map<string, number> | null = null, held: bigint | null = null, moved = new Map<string, number>();
      const end = (point: string) => { const target = plus(start!, moved); if (target.size) out.resets.set(point, new Map([...out.resets.get(point) ?? [], [id, target]])); };
      for (const p of points) {
        const shares = p.state.shares.get(m.index) ?? null;
        if (!p.event) {
          const worth = p.state.worth.get(m.index) ?? null; if (worth === null) continue;
          if (start) end(`t:${p.time}`);
          start = new Map(worth ? [[m.asset, worth]] : []); moved = new Map(); held = shares; continue;
        }
        const step = at(p.event, id); if (!step.size) continue;
        // Everything left: the gap that was still open becomes final here. Everything new: a period of its own begins.
        if (shares !== null && (shares === 0n || held !== null && shares < held / 1_000_000n)) { if (start) end(p.event.hash); start = new Map(); moved = new Map(); }
        else if (shares !== null && held !== null && held <= shares / 1_000_000n) { start = new Map(); moved = step; }
        else moved = plus(moved, step);
        held = shares;
      }
    }
    const grow = (location: string, token: string, amount: (s: State, time: number) => number | null) => {
      const list: Growth[] = [], market = Number(location.split(':')[1]); let from: { time: number; amount: number } | null = null, claimed = 0;
      for (const p of points) {
        const step = p.event ? at(p.event, location).get(token) ?? 0 : 0; claimed += step;
        // The speed changes with the shares, so every change of them is a point as well.
        if (p.event && !step && !(Number.isInteger(market) && at(p.event, poolAt(market)).size)) continue;
        const now = amount(p.state, p.time); if (now === null) continue;
        if (from && p.time > from.time && now - claimed !== from.amount) list.push({ from: from.time, to: p.time, perSecond: (now - claimed - from.amount) / (p.time - from.time) });
        from = { time: p.time, amount: now }; claimed = 0;
      }
      if (list.length) out.growth.set(holdingKey('ethereum', location, token), list);
    };
    for (const what of [...markets.map(m => m.index), ...plans]) grow(waitingAt(what), YB, s => s.waiting.get(what) ?? null);
    if (fees) grow(FEES, USD, (s, t) => usd(s.fees, t));
    if (vault) for (const m of marks) if (m.time <= anchorTime) out.measured.set(m.time, new Map([[vaultAt(vault), new Map([[stable as string, { amount: m.state.cash, accrues: true }]])]]));
    return out;
  }
  return {
    markets, vault, receipts: receipts as ReadonlySet<string>, coins: [YB, stable] as string[], place, moves, today, readings, past,
    /** Whether History follows a position of Wallet overview, by its id there. */
    follows: (id: string) => { const own = lc(id); return receipts.has(own.slice(own.indexOf(':') + 1) as Address) || own === vault || own === VE || plans.includes(own); },
  };
}
/** Where History keeps a position of Wallet overview, for the closing column. */
export function closingRows(p: PoolPosition): { location: string; label: string; token: string; symbol: string; amount: number; usd: number }[] {
  const id = lc(p.id), own = p.tokens[0], waiting = (p.rewards ?? []).reduce((s, r) => s + (r.valueUsd ?? 0), 0), first = p.rewards?.[0], rest = p.liquidityUsd ?? 0;
  const row = (location: string, label: string, usd: number, coin?: { address: string; symbol: string; amount: number | null }) => ({ location, label: `${NAME} · ${label}`, token: coin?.amount == null ? USD : lc(coin.address), symbol: coin?.amount == null ? 'USD' : coin.symbol, amount: coin?.amount ?? usd, usd });
  const rewards = (what: number | string, label: string) => !waiting ? [] : [row(waitingAt(what), label, waiting, p.rewards!.length === 1 && lc(first!.address) === YB ? first : undefined)];
  if (p.loan) return [row(poolAt(p.loan.market), p.name ?? own?.symbol ?? '', rest, own && { ...own, amount: p.loan.amount }), ...rewards(p.loan.market, `YB not claimed yet, ${p.name}`)];
  const coin = own && { ...own, amount: own.balance };
  return id === VE ? [row(LOCK, 'Locked YB', rest, coin), ...rewards('fees', 'Fees for locked YB, not claimed yet')] : [row(PLANS.includes(id) ? waitingAt(id) : id.includes(':') ? id : vaultAt(id), p.name ?? '', rest, coin), ...rewards(id, 'Fees not claimed yet')];
}
