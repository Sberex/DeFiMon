import parameters from '../config/config.json' with { type: 'json' };
import { formatUnits, getAddress, type Address } from 'viem';
import { lendingLimits as limits } from '../src/app-config.js';
import type { NetworkId } from '../src/types.js';
import { eulerEvcAbi, eulerVaultAbi } from './abis/euler.js';
import { sellOnExchanges, type Sell } from './collateral-sale.js';
import { PAID_BACK } from './covered-part.js';
import { eulerDeployments } from './deployments/euler.js';
import { createEulerReader, eulerOraclePrices } from './euler.js';
import { termCover, type TermLoan } from './midnight-cover.js';
import type { ChainClient } from './rpc.js';
import { walletPrices } from './wallet-prices.js';
/**
 * How much of the money in a fully lent Euler vault its borrowers can pay back (DeFiMon Manifest rule 88). Euler's own health
 * factors can't tell: they keep the last price of a coin that has failed. Euler's public index proposes the accounts with a
 * loan and is told the vault only, never a wallet. Every loan and what is pledged for it is then read from the contracts.
 */
export type BorrowersOf = (network: NetworkId, vault: Address) => Promise<Address[]>;
const INDEX = 'https://api.goldsky.com/api/public/project_cm4iagnemt1wp01xn4gh1agft/subgraphs/euler-simple-';
export const eulerBorrowers = (fetcher: typeof fetch = fetch): BorrowersOf => async (network, vault) => {
  const query = `{trackingVaultBalances(first:${parameters.lending.eulerLoansRead},orderBy:debt,orderDirection:desc,where:{vault:"${vault.toLowerCase()}",debt_gt:"0"}){account}}`;
  const r = await fetcher(`${INDEX}${network === 'ethereum' ? 'mainnet' : network}/latest/gn`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(8_000) });
  const rows = r.ok ? (await r.json() as { data?: { trackingVaultBalances?: { account?: unknown }[] } }).data?.trackingVaultBalances : undefined;
  if (!Array.isArray(rows)) throw new Error('Euler’s index did not answer');
  return [...new Set(rows.map(row => { if (typeof row.account !== 'string' || !/^0x[\da-f]{40}$/i.test(row.account)) throw new Error('Euler’s index gave no account'); return getAddress(row.account.toLowerCase()); }))];
};
interface Options { borrowersOf?: BorrowersOf; prices?: typeof walletPrices; sell?: Sell }
/** `claim` in the smallest unit of the coin. `silent`: Euler has no price for a coin that borrowers may pledge there. */
export type EulerCover = (vault: Address, claim: bigint, silent?: boolean) => Promise<number | null | undefined>;
/** `part`: of all claims together. Undefined when nobody could list the loans. */
interface Tested { until: number; part: Promise<number | null | undefined> }
const kept = new Map<string, Tested>();

/** Answers as `createCoverTest`: undefined where nothing points to a loss, else the part that is paid back, and null when it can't be worked out. */
export function createEulerCover(client: ChainClient, network: NetworkId, blockNumber: bigint, reader: ReturnType<typeof createEulerReader>, options: Options = {}): EulerCover {
  const { borrowersOf = eulerBorrowers(), prices = walletPrices, sell = sellOnExchanges } = options, evc = eulerDeployments[network]!.evc;
  const saved = Object.keys(options).length ? new Map<string, Tested>() : kept;
  const state = async (vault: Address) => { const { cash, borrowed } = await reader.interest(vault); return cash === null || borrowed === null ? null : { cash, borrowed, all: cash + borrowed, full: borrowed > 0n && Number(cash) < Number(cash + borrowed) * limits.fullBelowPercent / 100 }; };
  async function read(calls: { address: Address; abi: typeof eulerVaultAbi | typeof eulerEvcAbi; functionName: string; args: unknown[] }[]): Promise<unknown[]> {
    const rows: unknown[] = [];
    for (let i = 0; i < calls.length; i += 600) for (const r of await client.multicall({ contracts: calls.slice(i, i + 600) as never, blockNumber, allowFailure: true, batchSize: 16384 }) as { status: string; result?: unknown }[]) rows.push(r.status === 'success' ? r.result : null);
    return rows;
  }
  async function test(vault: Address, inside: boolean): Promise<number | null | undefined> {
    const now = await state(vault); if (!now) return undefined;
    const accounts = await borrowersOf(network, vault).catch(() => null); if (!accounts?.length) return undefined;
    const ask = (functionName: string, address: Address, args: unknown[]) => ({ address, abi: eulerVaultAbi, functionName, args });
    const debts = await read(accounts.map(a => ask('debtOf', vault, [a]))) as (bigint | null)[], owed = accounts.map((account, i) => ({ account, debt: debts[i] ?? 0n })).filter(l => l.debt > 0n).sort((a, b) => a.debt > b.debt ? -1 : 1);
    // The index only proposes. The loans it named must be all loans of the vault.
    if (Number(owed.reduce((s, l) => s + l.debt, 0n)) < Number(now.borrowed) * PAID_BACK) return undefined;
    // The smallest loans can't change the answer, and each would cost requests.
    let small = 0n; const least = now.all * BigInt(Math.round(parameters.lending.eulerSmallLoansPercent * 1e4)) / 1_000_000n; while (owed.length && small + owed.at(-1)!.debt <= least) small += owed.pop()!.debt;
    const facts = await read(owed.flatMap(l => [{ address: evc, abi: eulerEvcAbi, functionName: 'getCollaterals', args: [l.account] }, ask('accountLiquidity', vault, [l.account, true])]));
    const pledged = owed.flatMap((l, i) => { const list = facts[i * 2]; if (!Array.isArray(list)) throw new Error('A loan could not be read'); return (list as Address[]).map(at => ({ loan: i, account: l.account, at: getAddress(at.toLowerCase()) })); }), places = [...new Set(pledged.map(p => p.at))];
    const ltv = await read(places.map(at => ask('LTVLiquidation', vault, [at]))), counts = new Set(places.filter((_, i) => { if (ltv[i] === null) throw new Error('A limit could not be read'); return Number(ltv[i]) > 0; })), used = pledged.filter(p => counts.has(p.at));
    const shares = await read(used.map(p => ask('balanceOf', p.at, [p.account]))) as (bigint | null)[]; if (shares.includes(null)) throw new Error('A pledge could not be read');
    const held = used.flatMap((p, i) => shares[i] ? [{ ...p, shares: shares[i]! }] : []), coins = await read(held.map(p => ask('convertToAssets', p.at, [p.shares]))) as (bigint | null)[]; if (coins.includes(null)) throw new Error('A pledge could not be read');
    const loan = await reader.vault(vault), infos = new Map(await Promise.all([...new Set(held.map(p => p.at))].map(async at => [at, await reader.vault(at)] as const))), most = Number(await client.readContract({ address: vault, abi: eulerVaultAbi, functionName: 'maxLiquidationDiscount', blockNumber })) / 10_000;
    // What is pledged is itself lent out in another vault, and that one can have failed too. One step deep, or two vaults would ask each other for ever.
    const parts = new Map(await Promise.all([...infos.keys()].map(async at => [at, inside ? 1 : await cover(at, held.reduce((s, p, i) => p.at === at ? s + coins[i]! : s, 0n), false, true)] as const)));
    const known = await prices(client, network, blockNumber, [...new Map([loan, ...infos.values()].map(v => [v.asset.toLowerCase(), { address: v.asset, decimals: v.decimals }])).values()]).catch(() => new Map<string, number>()), loanUsd = known.get(loan.asset.toLowerCase()) ?? (await eulerOraclePrices(client, vault, [{ address: loan.asset, decimals: loan.decimals }], blockNumber)).get(loan.asset.toLowerCase());
    if (!loanUsd) return null;
    // Undefined: nothing points to a loss there. Null: that vault could not be judged.
    const pledgePart = (at: Address, unknown: number) => { const part = parts.get(at); return part === null ? unknown : part ?? 1; };
    const amount = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals)), holder = new Map([...infos].map(([at, v]) => [v.asset.toLowerCase(), at]));
    const loansWith = (unknown: number) => owed.map((l, i): TermLoan => {
      const health = facts[i * 2 + 1] as readonly [bigint, bigint] | null, short = health && health[1] > 0n ? 1 - Number(health[0]) / Number(health[1]) : 1, discount = Math.min(most, Math.max(0, short));
      return { debt: amount(l.debt, loan.decimals), penalty: 1 / (1 - discount) - 1, coins: held.flatMap((p, n) => p.loan === i ? [{ token: infos.get(p.at)!.asset, amount: amount(coins[n]!, infos.get(p.at)!.decimals) * pledgePart(p.at, unknown) }] : []) };
    });
    const free = amount(now.cash + small, loan.decimals);
    const answer = (unknown: number) => termCover({ claims: amount(now.all, loan.decimals), free, loans: loansWith(unknown), penalty: () => 0, guess: token => known.get(token.toLowerCase()) ?? null, loanUsd }, (token, n) => sell(client, network, holder.get(token.toLowerCase())!, token, n, { token: loan.asset, usd: loanUsd }));
    // A pledge that could not be judged matters only when the answer hangs on it.
    const best = await answer(1); if (![...parts.values()].includes(null) || !best) return best;
    return await answer(0) === best ? best : null;
  }
  async function cover(vault: Address, claim: bigint, silent = false, inside = false): Promise<number | null | undefined> {
    const now = await state(vault); if (!now || !now.full && !silent) return undefined;
    // Whoever can take everything out now has lost nothing, whatever happens to the others.
    if (claim <= now.cash) return silent ? 1 : undefined;
    const key = `${network}:${vault}:${inside}`.toLowerCase(), old = saved.get(key), at = Date.now();
    for (const [k, t] of saved) if (t.until < at) saved.delete(k);
    let entry = old && old.until >= at ? old : undefined;
    if (!entry) {
      entry = { until: at + limits.saleCacheMinutes * 60_000, part: test(vault, inside).catch(() => null) }; saved.set(key, entry);
      const own = entry; void own.part.then(p => { if (p === null || p === undefined) own.until = Math.min(own.until, Date.now() + 60_000); });
    }
    const part = await entry.part;
    return part === undefined ? silent ? null : undefined : part === null ? null : Math.min(1, Math.max(part, Number(now.cash) / Number(claim)));
  }
  return (vault, claim, silent) => cover(vault, claim, silent);
}
