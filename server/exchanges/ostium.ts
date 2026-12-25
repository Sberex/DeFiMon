import { parseAbi, type Address } from 'viem';
import type { ExchangeResult, ExchangeShare } from '../../src/exchanges.js';
import { networkExplorers } from '../../src/networks.js';
import { readAll, reader, split, whole } from '../liquidity/reads.js';
import type { ChainClient } from '../rpc.js';
import { EXCHANGES, remember } from './client.js';
import type { DollarPrice } from './dollar-coins.js';
/**
 * OLP, the pool of Ostium on Arbitrum, read from its contract. Money goes in and out once a day: until then a deposit is USDC and a
 * withdrawal is shares, and both lie in the pool's contract. A locked deposit belongs to whoever holds its ticket, an NFT.
 */
const APP = 'https://app.ostium.com/vault', POOL: Address = '0x20D419a8e12C45f88fDA7c5760bb6923Cee27F98', TICKET: Address = '0xb4f1123BE58f5d69E1cf565ED8756C7fcf31c8D3', USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831', MONEY = 6, PRICE = 18, FULL = 1000, NETWORK = 'Arbitrum';
export const ostiumAbi = parseAbi([
  'function lastSettlementId() view returns (uint32)', 'function withdrawSettlementDelay() view returns (uint32)', 'function shareToAssetsPrice() view returns (uint256)', 'function balanceOf(address) view returns (uint256)', 'function tokenOfOwnerByIndex(address, uint256) view returns (uint256)',
  'function pendingDepositRequest(address, uint32) view returns (uint256)', 'function pendingWithdrawRequest(address, uint32) view returns (uint256)', 'function settlementShareToAssetsPrice(uint32) view returns (uint256)', 'function settlementAllocationScaleP(uint32) view returns (uint256)', 'function totalAssetsToDeposit(uint32) view returns (uint256)', 'function totalSharesToWithdraw(uint32) view returns (uint256)',
  'function getLockedDeposit(uint256) view returns ((address owner, uint256 shares, uint256 assetsDeposited, uint256 assetsDiscount, uint32 atTimestamp, uint32 lockDuration))',
]);
const ask = reader(ostiumAbi), money = (x: bigint) => whole(x, MONEY), total = (all: number[]) => all.reduce((s, x) => s + x, 0);

export function createOstium(chain: () => ChainClient, dollarPrice: DollarPrice, now: () => number = Date.now) {
  const keep = EXCHANGES.marketsMinutes * 60_000;
  const facts = remember(keep, async () => { const client = chain(), [last, delay, price] = await readAll(client, [ask(POOL, 'lastSettlementId'), ask(POOL, 'withdrawSettlementDelay'), ask(POOL, 'shareToAssetsPrice')], (await client.getBlock()).number) as [number | null, number | null, bigint | null]; if (last === null || delay === null || !price) throw new Error('Ostium did not answer'); return { last, delay, price: whole(price, PRICE) }; }, keep, now);
  return async function readOstium(address: string): Promise<ExchangeResult> {
    const wallet = address as Address, client = chain(), result: ExchangeResult = { exchange: 'ostium', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] }, miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const [{ last, delay, price }, block, usdc] = await Promise.all([facts(), client.getBlock(), dollarPrice('USDC')]), at = block.number, days = Array.from({ length: last + delay + 2 }, (_, i) => i);
    // Requests are kept by the number of the day they are settled on, and wait until they are collected, however long that takes.
    const rows = await readAll(client, [ask(POOL, 'balanceOf', [wallet]), ask(TICKET, 'balanceOf', [wallet]), ...days.map(d => ask(POOL, 'pendingDepositRequest', [wallet, d])), ...days.map(d => ask(POOL, 'pendingWithdrawRequest', [wallet, d]))], at), [[held, locked], ins, outs] = split(rows, [2, days.length, days.length]) as [(bigint | null)[], (bigint | null)[], (bigint | null)[]];
    if (held === null) throw new Error('Ostium did not answer'); if (rows.includes(null)) miss('A request at Ostium’s pool could not be read. The total may be too low.');
    const asked = days.filter(d => ins[d] || outs[d]), tickets = Array.from({ length: Math.min(Number(locked ?? 0n), FULL) }, (_, n) => BigInt(n)); if (!held && !asked.length && !tickets.length) return result;
    if (usdc === null) miss('OLP could not be valued, because USDC has no price now. It is left out of the total.');
    const [facts4, which] = split(await readAll(client, [...asked.flatMap(d => [ask(POOL, 'settlementShareToAssetsPrice', [d]), ask(POOL, 'settlementAllocationScaleP', [d]), ask(POOL, 'totalAssetsToDeposit', [d]), ask(POOL, 'totalSharesToWithdraw', [d])]), ...tickets.map(n => ask(TICKET, 'tokenOfOwnerByIndex', [wallet, n]))], at), [asked.length * 4, tickets.length]) as [(bigint | null)[], (bigint | null)[]], ids = which.filter(x => x !== null);
    const deposits = await readAll(client, ids.map(x => ask(POOL, 'getLockedDeposit', [x])), at) as ({ shares: bigint; assetsDeposited: bigint; atTimestamp: number; lockDuration: number } | null)[]; if (which.includes(null) || deposits.includes(null)) miss('A locked OLP deposit could not be read. It is left out of the total.');

    const row = (id: string, name: string, amount: number, symbol: string, worth: number, wayOut: string, more: Partial<ExchangeShare> = {}) => {
      const valueUsd = usdc === null ? null : worth * usdc; if (valueUsd !== null && valueUsd < EXCHANGES.smallestUsd) return;
      result.shares.push({ id, name, kind: 'pool', url: `${networkExplorers[NETWORK]}/token/${POOL}`, amount, symbol, coin: 'USDC', valueUsd, paidUsd: null, resultUsd: null, wayOut, waitDays: delay + 2, freeOn: null, notes: [], ...(valueUsd === null ? {} : { holds: [{ symbol: 'USDC', address: USDC, usd: valueUsd, stable: true }] }), ...more });
    };
    const leave = `Ask for it, and collect it after ${delay + 1} daily settlements`, whole4 = (d: number) => { const i = asked.indexOf(d) * 4, [settled, scale, coins, shares] = facts4.slice(i, i + 4); return { settled: settled ? whole(settled, PRICE) : null, scale: scale ? whole(scale, PRICE) : null, coins, shares }; };
    if (held > 0n) row('olp', 'OLP', money(held), 'OLP', money(held) * price, leave, { notes: ['It earns the traders’ fees and stands against their trades.'], token: { chain: NETWORK, address: POOL } });
    // A settled day fixes the price. A day without any request left in it was called off, and the money can be fetched as it was.
    const leaving = asked.filter(d => outs[d]), waiting = leaving.filter(d => d > last), done = leaving.filter(d => d <= last), units = (all: number[]) => total(all.map(d => money(outs[d]!)));
    if (waiting.length) row('olp-leaving', 'OLP on its way out', units(waiting), 'OLP', units(waiting) * price, 'Collect it after the daily settlement', { waitDays: 2 });
    if (done.length) { if (done.some(d => whole4(d).settled === null && whole4(d).shares !== 0n)) miss('An OLP withdrawal has no settled price. It counts at today’s price.'); row('olp-ready', 'OLP that was paid out', units(done), 'OLP', total(done.map(d => { const f = whole4(d); return money(outs[d]!) * (f.shares === 0n || f.settled === null ? price : f.settled); })), 'Ready to collect', { waitDays: 0 }); }
    const arriving = asked.filter(d => ins[d]), before = total(arriving.filter(d => d > last || whole4(d).coins === 0n).map(d => money(ins[d]!))), arrived = arriving.filter(d => d <= last && whole4(d).coins !== 0n);
    if (before) row('olp-deposit', 'Deposit that waits for the pool', before, 'USDC', before, 'It can be called off until the daily settlement', { waitDays: 0 });
    if (arrived.length) { if (arrived.some(d => { const f = whole4(d); return f.settled === null || f.scale === null; })) miss('An OLP deposit has no settled price. It is left out of the total.'); const good = arrived.filter(d => { const f = whole4(d); return f.settled !== null && f.scale !== null; }), taken = (d: number) => money(ins[d]!) * whole4(d).scale!, got = total(good.map(d => taken(d) / whole4(d).settled!)); row('olp-new', 'New OLP', got, 'OLP', got * price + total(good.map(d => money(ins[d]!) - taken(d))), 'Ready to collect'); }
    deposits.forEach((d, i) => { if (!d) return; const free = (d.atTimestamp + d.lockDuration) * 1000, paid = usdc === null ? null : money(d.assetsDeposited) * usdc; row(`olp-locked:${ids[i]}`, 'Locked OLP', money(d.shares), 'OLP', money(d.shares) * price, `The lock is over. Unlock it, then: ${leave[0]!.toLowerCase()}${leave.slice(1)}`, { paidUsd: paid, resultUsd: paid === null || usdc === null ? null : money(d.shares) * price * usdc - paid, freeOn: free > now() ? free : null }); });
    result.shares.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)); return result;
  };
}
