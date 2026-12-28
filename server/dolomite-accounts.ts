import config from '../config/config.json' with { type: 'json' };
import type { NetworkId } from '../src/types.js';
import { DOLOMITE_INDEX, dolomiteDeployments } from './deployments/dolomite.js';
/**
 * The numbers of all Dolomite accounts that have something in them. A borrow position is an account with a random number, and the
 * contract does not list them. Dolomite's own index does: DeFiMon loads the list of all accounts at once, so it never tells the
 * index which wallet somebody looks at. What is in an account is always read from the contract.
 */
export interface DolomiteAccount { owner: string; number: bigint }
export interface AccountList { of: (owner: string) => bigint[]; /** False when newer accounts can be missing. */ fresh: boolean }
const settings = config.dolomite, ID = /^(0x[\da-f]{40})-(\d{1,78})$/, PAGE = 1000, PAGES = 200, AT_ONCE = 8, STARTS = [...'0123456789abcdef'], MINUTE = 60_000, TIMEOUT_MS = 15_000;
type Row = { id: string; hasSupplyValue?: boolean; hasBorrowValue?: boolean };
interface Saved { accounts: Map<string, Set<bigint>>; block: number; readAt: number }
const split = (id: unknown): DolomiteAccount => { const found = typeof id === 'string' ? ID.exec(id) : null; if (!found) throw Error('Dolomite’s index gave an unknown account'); return { owner: found[1]!, number: BigInt(found[2]!) }; };

export function createDolomiteAccounts(fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  const saved = new Map<NetworkId, { list?: Saved; running?: Promise<Saved>; askedAt?: number }>(), loans = new Map<string, { until: number; answer: Promise<DolomiteAccount[]> }>();
  const ask = async (network: NetworkId, query: string) => {
    const name = dolomiteDeployments[network]?.index; if (!name) throw Error('Dolomite is not on this network');
    const response = await fetcher(`${DOLOMITE_INDEX}${name}/latest/gn`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    if (!response.ok) throw Error('Dolomite’s index gave no answer');
    const { data } = await response.json() as { data?: { marginAccounts?: Row[]; _meta?: { block?: { number?: unknown; timestamp?: unknown } } } };
    if (!data || data.marginAccounts !== undefined && !Array.isArray(data.marginAccounts)) throw Error('Dolomite’s index gave no list'); return data;
  };
  /** Everything between two ids, page by page: a page starts after the last id of the one before. */
  const pages = async (network: NetworkId, from: string, to: string, where: string, fields = 'id') => {
    const rows: Row[] = []; let last = from;
    for (let page = 0; page < PAGES; page++) {
      const { marginAccounts: found } = await ask(network, `{ marginAccounts(first: ${PAGE}, orderBy: id, where: {and: [{id_gt: "${last}", id_lt: "${to}"}, ${where}]}) { ${fields} } }`);
      if (!found) throw Error('Dolomite’s index gave no list'); rows.push(...found); if (found.length < PAGE) return rows;
      const next = found.at(-1)!.id; split(next); if (next <= last) throw Error('Dolomite’s index repeats itself'); last = next;
    }
    throw Error('Dolomite’s index has more accounts than expected');
  };
  const newest = async (network: NetworkId) => { const block = Number((await ask(network, '{ _meta { block { number } } }'))._meta?.block?.number); if (!(block > 0)) throw Error('Dolomite’s index names no block'); return block; };
  const all = async (network: NetworkId): Promise<Saved> => {
    const block = await newest(network), readAt = now(), accounts = new Map<string, Set<bigint>>(), parts = STARTS.map((c, i) => [`0x${c}`, `0x${STARTS[i + 1] ?? 'g'}`] as const);
    // Account 0 of a wallet or a vault is always read, so the list leaves it out.
    const work = async () => { for (let part = parts.shift(); part; part = parts.shift()) for (const { id } of await pages(network, ...part, '{accountNumber_not: "0"}, {or: [{hasSupplyValue: true}, {hasBorrowValue: true}]}')) put(accounts, split(id), true); };
    await Promise.all(Array.from({ length: AT_ONCE }, work)); return { accounts, block, readAt };
  };
  const put = (accounts: Saved['accounts'], { owner, number }: DolomiteAccount, used: boolean) => {
    const own = accounts.get(owner); if (used) { if (own) own.add(number); else accounts.set(owner, new Set([number])); } else if (own?.delete(number) && !own.size) accounts.delete(owner);
  };
  /** Only what changed since the last question. */
  const newer = async (network: NetworkId, list: Saved): Promise<Saved> => {
    const block = await newest(network), readAt = now(); if (block <= list.block) return { ...list, readAt };
    for (const row of await pages(network, '0x', '0xg', `{accountNumber_not: "0"}, {_change_block: {number_gte: ${list.block}}}`, 'id hasSupplyValue hasBorrowValue')) put(list.accounts, split(row.id), row.hasSupplyValue === true || row.hasBorrowValue === true);
    return { accounts: list.accounts, block, readAt };
  };
  return {
    /** Throws while the list was never loaded. */
    async list(network: NetworkId): Promise<AccountList> {
      const entry = saved.get(network) ?? {}; saved.set(network, entry);
      // An index that did not answer is left alone for as long as one that did.
      if (!entry.running && !(entry.askedAt !== undefined && now() - entry.askedAt <= settings.accountListMinutes * MINUTE)) {
        const old = entry.list, run = old ? newer(network, old) : all(network); entry.running = run; entry.askedAt = now();
        void run.then(list => { entry.list = list; }, () => {}).finally(() => { delete entry.running; });
      }
      // The last list still names nearly every account when the index is silent.
      const list = await entry.running?.catch(() => undefined) ?? entry.list; if (!list) throw Error('Dolomite’s index gave no list of accounts');
      return { of: owner => [...list.accounts.get(owner.toLowerCase()) ?? []], fresh: now() - list.readAt <= settings.accountListOldAfterMinutes * MINUTE };
    },
    /** Every account that borrowed this coin. The question names a coin and no wallet. */
    loansOf(network: NetworkId, token: string): Promise<DolomiteAccount[]> {
      const coin = token.toLowerCase(), key = `${network}:${coin}`, known = loans.get(key); if (!/^0x[\da-f]{40}$/.test(coin)) throw Error('Unknown coin');
      if (known && known.until > now()) return known.answer;
      const answer = pages(network, '0x', '0xg', `{borrowTokens_contains: ["${coin}"]}`).then(rows => rows.map(r => split(r.id))), entry = { until: now() + config.lending.loansCacheMinutes * MINUTE, answer }; loans.set(key, entry);
      answer.catch(() => { if (loans.get(key) === entry) loans.delete(key); }); return answer;
    },
  };
}
export type DolomiteAccounts = ReturnType<typeof createDolomiteAccounts>;
/** One memory for all wallet checks. */
export const dolomiteAccounts = createDolomiteAccounts();
