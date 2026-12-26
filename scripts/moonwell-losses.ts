/**
 * Counts what the borrowers of Moonwell's core markets on Base will never pay back, after the theft of 27 August 2026. The
 * result is saved in server/deployments/moonwell-losses.ts. Nobody can borrow there since, so no new borrower can appear.
 * It reads every borrower from the markets' own events (a few minutes on a public node) and checks that their debts add up.
 * Run: npx tsx scripts/moonwell-losses.ts
 */
import { createPublicClient, http, parseAbiItem, type Address } from 'viem';
import { base } from 'viem/chains';
import { ctokenAbi } from '../server/ctokens.js';
import { clearLosses } from '../server/ctoken-losses.js';
import { ctokenLender } from '../server/deployments/ctoken-lenders.js';

/** Moonwell opened on Base after this block. */
const START = 2_100_000n;
/** The node gives the events of this many blocks at once. */
const SPAN = 9_999n;
const CALLS = 700, AT_ONCE = 6;
const node = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL ?? 'https://base-rpc.publicnode.com', { retryCount: 3 }) });
const events = createPublicClient({ chain: base, transport: http(process.env.BASE_LOGS_URL ?? 'https://base.gateway.tenderly.co', { retryCount: 3, timeout: 25_000 }) });
const event = parseAbiItem('event Borrow(address borrower, uint256 borrowAmount, uint256 accountBorrows, uint256 totalBorrows)');
const { comptroller } = ctokenLender('moonwell', 'base')!, blockNumber = await node.getBlockNumber();

async function each<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < items.length) { const i = next++; out[i] = await run(items[i]!); }
  }));
  return out;
}
const parts = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
interface Question { address: Address; functionName: string; args?: readonly unknown[] }
async function ask(questions: Question[]): Promise<unknown[]> {
  const answers = await each(parts(questions, CALLS), some => node.multicall({ contracts: some.map(q => ({ abi: ctokenAbi, ...q })) as never[], blockNumber, allowFailure: false, batchSize: 0 }));
  return answers.flat();
}

const [markets, oracle] = await ask([{ address: comptroller, functionName: 'getAllMarkets' }, { address: comptroller, functionName: 'oracle' }]) as [Address[], Address];
/** Who ever borrowed, and from which markets. */
const users = new Map<Address, Set<Address>>();
/** A busy range can be too much for the node, so it is asked again in halves. */
async function borrowers(address: Address[], from: bigint, to: bigint): Promise<void> {
  try {
    for (const log of await events.getLogs({ address, event, fromBlock: from, toBlock: to, strict: true })) {
      const user = log.args.borrower.toLowerCase() as Address;
      users.set(user, (users.get(user) ?? new Set()).add(log.address.toLowerCase() as Address));
    }
  } catch (error) {
    if (to - from < 100n) throw error;
    const middle = (from + to) / 2n;
    await borrowers(address, from, middle);
    await borrowers(address, middle + 1n, to);
  }
}
const ranges: [bigint, bigint][] = [];
for (let from = START; from <= blockNumber; from += SPAN + 1n) ranges.push([from, from + SPAN < blockNumber ? from + SPAN : blockNumber]);
await each(ranges, async ([from, to]) => { for (const some of parts(markets, 10)) await borrowers(some, from, to); });

const perMarket = ['symbol', 'totalBorrows', 'getCash', 'totalReserves'];
const facts = await ask(markets.flatMap(address => [...perMarket.map(functionName => ({ address, functionName })), { address: oracle, functionName: 'getUnderlyingPrice', args: [address] }]));
const books = markets.map((address, i) => {
  const [symbol, borrowed, cash, reserves, price] = facts.slice(i * 5, i * 5 + 5) as [string, bigint, bigint, bigint, bigint];
  return { address, symbol, borrowed, all: borrowed + cash - reserves, usd: (raw: bigint) => Number(raw * price) / 1e36 };
});
type Snapshot = readonly [error: bigint, shares: bigint, owed: bigint, rate: bigint];
const snapshot = (address: Address, user: Address): Question => ({ address, functionName: 'getAccountSnapshot', args: [user] });
const pairs = [...users].flatMap(([user, from]) => [...from].map(market => ({ user, market }))), debts = await ask(pairs.map(p => snapshot(p.market, p.user))) as Snapshot[];
const owing = [...new Set(pairs.filter((_, i) => debts[i]![2] > 0n).map(p => p.user))], snapshots = await ask(owing.flatMap(user => markets.map(address => snapshot(address, user)))) as Snapshot[];
const rows = owing.map((_, u) => snapshots.slice(u * markets.length, (u + 1) * markets.length));
books.forEach((b, j) => {
  const found = Number(rows.reduce((s, row) => s + row[j]![2], 0n)) / Number(b.borrowed || 1n);
  if (b.borrowed > 0n && Math.abs(found - 1) > 0.001) throw new Error(`${b.symbol}: the borrowers found owe ${found} of the market's loans`);
});
const accounts = rows.map(row => ({ held: books.map((b, j) => b.usd(row[j]![1] * row[j]![3] / 10n ** 18n)), owed: books.map((b, j) => b.usd(row[j]![2])) }));
const sum = (list: readonly number[]) => list.reduce((s, x) => s + x, 0), usd = (x: number) => `$${Math.round(x).toLocaleString('en-US')}`;
const lent = books.map(b => b.usd(b.all)), loss = clearLosses(accounts, lent), bare = sum(accounts.map(a => Math.max(0, sum(a.owed) - sum(a.held))));
console.log(`// Block ${blockNumber}: ${users.size} borrowers ever, ${rows.length} still owe. Loans without collateral: ${usd(bare)}. Lent: ${usd(sum(lent))}.`);
books.forEach((b, j) => console.log(`  '${b.address.toLowerCase()}': ${loss[j]!.toFixed(3)}, // ${b.symbol}, ${usd(lent[j]!)} lent`));
