import { readdirSync, readFileSync } from 'node:fs';
import { parseAbiItem, toFunctionSelector, type AbiEvent } from 'viem';
import { isNetworkId, type HistoryPlace } from '../src/networks.js';
import type { NetworkId } from '../src/types.js';
/**
 * Protocol descriptions (config/protocols/*.json): how each protocol is put together from the DeFiMon Manifest's
 * building blocks (docs/accounting/defimon-manifest.md), and where on chain its numbers are read. The accounting comes with the
 * block, so a new protocol needs a description and no new accounting.
 */
export const BLOCKS = ['cash', 'deposit', 'debt', 'fixed-claim', 'bought-yield', 'pool-share', 'option', 'margin-trade', 'reward', 'in-transit'] as const;
export type Block = typeof BLOCKS[number];
export const LABELS = ['locked', 'shared'] as const;
export type BlockLabel = typeof LABELS[number];
/** Where History keeps a holding: the first part of a location id (`aave3:<pool>` belongs to the family `aave3`). */
export const POSITIONS = ['wallet', 'aave3', 'aave4', 'comet', 'ctoken', 'morpho', 'midnight', 'cooler', 'curvance', 'dolomite', 'euler', 'fluid-nft', 'univ3', 'univ4', 'held', 'redeem', 'merkl', 'pending', 'curve-loan', 'fraxlend-loan', 'maker', 'aave1', 'synthetix', 'monad-stake', 'rysk', 'yieldbasis', 'yieldbasis-waiting', 'yieldbasis-vault', 'hypercore', 'exchange', 'rysk-share'] as const;
export type PositionFamily = typeof POSITIONS[number];
type ByNetwork<T> = Partial<Record<NetworkId, T>>;
/** A read that returns the wallet's amount: `take` adds up the named return values out of `values`. */
export interface BalanceRead { read: string; args: ('wallet' | 'token')[]; take: number[]; values: number }
/** `event`: its signature. `owner` and `shares` name its fields; `shares` is left out where the event only says how much was paid. */
export interface QueueEvent { event: string; owner: string; shares?: string }
export interface Instrument {
  id: string; block: Block; labels?: BlockLabel[];
  /** What it is in plain words, as shown to people. */
  name: string;
  position: PositionFamily;
  /** Only these contracts of the family (Lido Lend and Lista use Morpho's code at their own address). */
  core?: ByNetwork<string[]>;
  /** What is owned or what is owed. Left out: both. */
  side?: 'supplied' | 'borrowed';
  /** Only positions of this kind (Fluid vaults that hold pool shares). */
  kind?: 'smart-vault';
  /** Wallet coins that are this instrument: by address, by symbol, by the category in token-matches.json, or any coin with an exchange rate. */
  tokens?: ByNetwork<string[]>;
  symbol?: string;
  category?: string[];
  share?: true;
  /** Contracts that keep the wallet's tokens without giving a receipt token (farms, stakes, locks), the tokens they keep, and the read of the wallet's amount. */
  heldIn?: ByNetwork<string[]>;
  holds?: ByNetwork<string[]>;
  balance?: BalanceRead;
  /** For contracts in `heldIn` that cannot say how much is the wallet's: the addresses that pay the coins back. */
  payer?: ByNetwork<string[]>;
  /** For `tokens` with no market price: what one share is worth, in the underlying token (`at`: the contract to ask, when it is not the share itself). */
  shareOf?: { underlying: ByNetwork<string>; perShare: string; at?: ByNetwork<string> };
  /** An exit queue (`core`) that keeps the coin in `holds` until it pays: the events with which a wallet asks and is paid, one for each version of the contract. */
  queue?: { asked: QueueEvent[]; paid: QueueEvent[] };
  /** Where the addresses and reads above were checked. */
  evidence: string;
}
/** Three facts for the person whose money is there, in plain words. `loanPrice` is null where nothing can be borrowed. */
export interface ProtocolRisk {
  /** Who can lose or block the money. */
  behind: string;
  /** Whose price decides when a loan is closed by force. */
  loanPrice: string | null;
  wayOut: string;
  /** Other names the app shows for it. */
  alsoNamed?: string[];
  checked: string; evidence: string[];
}
/** The shape of a rate curve. `adaptive`: two lines that move with time. `sampled`: read from the contract point by point. */
export const RATE_FAMILIES = ['fixed', 'lines', 'steep', 'exponential', 'adaptive', 'sampled'] as const;
/** How a loan's rate follows the share of the pool that is borrowed (docs/lending/interest-rate-models.md). A protocol can have several. */
export interface LoanRateDescription {
  id: string; name: string; family: typeof RATE_FAMILIES[number];
  /** In plain words, as shown to people. */
  how: string;
  /** How the protocol counts the share that is borrowed. */
  use: string;
  /** The numbers that are the same in every market, as shares (0.9 is 90%) and rates a year (0.001 is 0.1%). The others are read on chain. */
  parameters?: Partial<Record<typeof RATE_PARAMETERS[number], number>>;
  /** The contracts these numbers were checked on. A market with another one is not calculated with them. */
  contracts?: ByNetwork<string[]>;
  /** The functions that give what differs between markets. */
  reads?: string[];
  /** False where DeFiMon doesn't suggest loans, so the rate after a loan isn't calculated. */
  suggested?: false;
  checked: string; evidence: string[];
}
/** What the lender counts as one account, and what starts a forced sale (docs/lending/lending-specification.md). */
export const LENDER_FAMILIES = ['shared-pool', 'separate-market', 'linked-vaults', 'position-nft', 'sale-in-steps', 'fixed-term', 'treasury-loan', 'margin-account'] as const;
export const SALE_TRIGGERS = ['price', 'date', 'interest'] as const;
export const RATE_FORMS = ['per second', 'per second, simple', 'per block', 'per year, simple', 'per year, compounding', 'amount due'] as const;
/** How loans and deposits of one lender are counted (Manifest rules 87 to 101): the same questions for every lender. */
export interface LendingDescription {
  family: typeof LENDER_FAMILIES[number];
  /** The unit that the lender closes as a whole. */
  account: string;
  forcedSale: { by: (typeof SALE_TRIGGERS[number])[]; /** How much of a loan is closed at once. */ closes: string; /** What it takes on top, and where that is read. */ penalty: string };
  /** `own`: what the lender itself answers, null when it gives no figure. */
  health: { own: string | null; how: string };
  /** `counter`: what grows with the interest, for the rate of the last 30 days. Null when nothing can be read back. */
  rate: { given: typeof RATE_FORMS[number]; yearDays: number; counter: string | null };
  /** What happens to lenders when borrowers don't pay. `read`: where that can be read, null when DeFiMon doesn't. */
  losses: { read: string | null; how: string };
  /** The lender's own coin, paid outside Merkl. Null means: checked, there is none. */
  ownRewards: string | null;
  /** True when the lender can ask for more than the collateral. */
  recourse: boolean;
  checked: string; evidence: string[];
}
/** A lender that DeFiMon only knows from old transactions. No risk is shown for it, so only its kind is named, and why. */
export interface OldLenderDescription { family: typeof LENDER_FAMILIES[number]; onlyHistory: string }
/** The formula of a pool (docs/amms/liquidity-pools.md). */
export const POOL_FAMILIES = ['equal-worth', 'price-range', 'bins', 'stable-coins', 'moving-price', 'lending-pool', 'option-vault', 'traders-pool'] as const;
/** One kind of liquidity pool of an exchange, and how a position in it is read (Manifest rules 40 to 47). */
export interface PoolDescription {
  id: string;
  /** As shown to people. Kinds with the same name are read and shown together. */
  name: string; family: typeof POOL_FAMILIES[number];
  networks: NetworkId[];
  /** In plain words: where positions are found, and what gives the coins behind one unit, the fees, and the rewards. */
  found: string; coins: string; fees: string; rewards?: string;
  /** How a position leaves the pool. */
  exit: string;
  /** The contracts the code reads, by the part they play. */
  contracts?: Record<string, ByNetwork<string>>;
  checked: string; evidence: string[];
}
export const RATE_PARAMETERS = ['target', 'steepness', 'speedPerYear', 'lowestAtTarget', 'highestAtTarget', 'cap', 'defaultCap'] as const;
export interface ProtocolDescription {
  protocol: string; name: string; version: number;
  risk: ProtocolRisk;
  loanRates?: LoanRateDescription[];
  lending?: LendingDescription | OldLenderDescription;
  pools?: PoolDescription[];
  /** The ids this protocol has in Wallet overview. */
  overview?: string[];
  instruments: Instrument[];
  /** The functions people call to collect this protocol's rewards. */
  claims?: RewardClaim[];
}
/** `call`: the function, or its four-byte id where the contract's code is not public. `paidBy`: only these contracts; left out when no other contract uses such a function. */
export interface RewardClaim { call: string; paidBy?: ByNetwork<string[]>; evidence: string }
const NETWORKS = new Set<string>(['ethereum', 'plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad', 'avalanche', 'hyperevm', 'robinhood', 'polygon', 'optimism']);
const ADDRESS = /^0x[0-9a-f]{40}$/, SIGNATURE = /^[a-zA-Z_]\w*\([a-z0-9,]*\)$/, CALL = /^[a-zA-Z_]\w*\([a-z0-9,[\]]*\)$/, SELECTOR = /^0x[0-9a-f]{8}$/;
/** One amount in, one amount out: the reads a description may name. `getSharePrice()` answers with the worth of one share. */
export const SHARE_READS = ['convertToAssets(uint256)', 'previewRedeem(uint256)', 'toAssetAmount(uint256,bool)', 'getSharePrice()'] as const;
const FIELDS = new Set(['id', 'name', 'block', 'labels', 'position', 'core', 'side', 'kind', 'tokens', 'symbol', 'category', 'share', 'heldIn', 'holds', 'balance', 'payer', 'shareOf', 'queue', 'evidence']);
const RISK_FIELDS = new Set(['behind', 'loanPrice', 'wayOut', 'alsoNamed', 'checked', 'evidence']), MAX_FACT = 260;
function riskProblems(d: ProtocolDescription): string[] {
  const r = d.risk, problems: string[] = [], fact = (x: unknown) => typeof x === 'string' && x.trim() === x && x.length > 10 && x.length <= MAX_FACT && x.endsWith('.');
  if (!r || typeof r !== 'object') return ['risk is missing'];
  for (const field of Object.keys(r)) if (!RISK_FIELDS.has(field)) problems.push(`risk: unknown field ${field}`);
  if (!fact(r.behind)) problems.push('risk: behind must say in short sentences who stands behind the money');
  if (!fact(r.wayOut)) problems.push('risk: wayOut must say in short sentences how the money gets out');
  if (r.loanPrice !== null && !fact(r.loanPrice)) problems.push('risk: loanPrice must say whose price decides, or be null');
  if (r.loanPrice === null && d.instruments?.some(i => i.block === 'debt')) problems.push('risk: a protocol with loans must say whose price decides');
  if (r.alsoNamed && (!Array.isArray(r.alsoNamed) || !r.alsoNamed.length || r.alsoNamed.some(n => typeof n !== 'string' || !n))) problems.push('risk: alsoNamed must list names');
  if (typeof r.checked !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.checked) || Number.isNaN(Date.parse(r.checked))) problems.push('risk: checked must be a date');
  if (!Array.isArray(r.evidence) || !r.evidence.length || r.evidence.some(e => typeof e !== 'string' || !e.startsWith('https://'))) problems.push('risk: evidence must list links');
  return problems;
}
const RATE_FIELDS = new Set(['id', 'name', 'family', 'how', 'use', 'parameters', 'contracts', 'reads', 'suggested', 'checked', 'evidence']);
const isDate = (x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x)), areLinks = (x: unknown) => Array.isArray(x) && x.length > 0 && x.every(e => typeof e === 'string' && e.startsWith('https://'));
function loanRateProblems(d: ProtocolDescription): string[] {
  const list = d.loanRates, lends = Array.isArray(d.instruments) && d.instruments.some(i => i.block === 'debt');
  if (list === undefined) return lends ? ['loanRates: a protocol with loans must say how their rate is set'] : [];
  if (!Array.isArray(list) || !list.length) return ['loanRates must list rate models'];
  const problems: string[] = [], ids = new Set<string>();
  for (const r of list) {
    const say = (text: string) => problems.push(`loanRates ${String(r?.id ?? '?')}: ${text}`);
    if (!r || typeof r !== 'object') { say('not an object'); continue; }
    for (const field of Object.keys(r)) if (!RATE_FIELDS.has(field)) say(`unknown field ${field}`);
    if (typeof r.id !== 'string' || !/^[a-z-]+$/.test(r.id) || ids.has(r.id)) say('id is missing or repeated');
    ids.add(r.id);
    if (typeof r.name !== 'string' || !r.name) say('name is missing');
    if (!RATE_FAMILIES.includes(r.family)) say(`unknown family ${String(r.family)}`);
    if (typeof r.how !== 'string' || r.how.length < 10 || r.how.length > MAX_FACT || !r.how.endsWith('.')) say('how must say in short sentences how the rate is set');
    if (typeof r.use !== 'string' || !r.use) say('use must say how the share borrowed is counted');
    const numbers = r.parameters ?? {};
    for (const [key, n] of Object.entries(numbers)) {
      if (!(RATE_PARAMETERS as readonly string[]).includes(key)) say(`unknown parameter ${key}`);
      if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) say(`parameter ${key} must be above zero`);
    }
    if (numbers.target !== undefined && numbers.target >= 1 || numbers.steepness !== undefined && numbers.steepness < 1 || (numbers.lowestAtTarget ?? 0) > (numbers.highestAtTarget ?? Infinity)) say('parameters contradict each other');
    for (const [n, addresses] of Object.entries(r.contracts ?? {})) if (!NETWORKS.has(n) || !Array.isArray(addresses) || !addresses.length || addresses.some(a => !ADDRESS.test(a))) say('contracts needs lower-case addresses by network');
    // Numbers from a file are only right for the contracts they were read from.
    if (r.parameters && !r.contracts) say('parameters need the contracts they were checked on');
    if (r.reads && (!Array.isArray(r.reads) || !r.reads.length || r.reads.some(x => typeof x !== 'string' || !/^[a-zA-Z_]\w*\([a-z0-9,()]*\)$/.test(x)))) say('reads must name functions');
    if (r.suggested !== undefined && r.suggested !== false) say('suggested can only be false');
    if (!isDate(r.checked)) say('checked must be a date');
    if (!areLinks(r.evidence)) say('evidence must list links');
  }
  return problems;
}
const LENDING_FIELDS = ['family', 'account', 'forcedSale', 'health', 'rate', 'losses', 'ownRewards', 'recourse', 'checked', 'evidence'];
/** A new lender can't be added without an answer to each question, so no figure is a guess that nobody noticed. */
function lendingProblems(d: ProtocolDescription): string[] {
  const lends = Array.isArray(d.instruments) && d.instruments.some(i => i.block === 'debt'), l = d.lending as (Partial<LendingDescription> & Partial<OldLenderDescription>) | undefined;
  if (l === undefined) return lends ? ['lending: a protocol with loans must say how they are counted'] : [];
  if (!lends) return ['lending is for protocols with loans'];
  if (!l || typeof l !== 'object') return ['lending: not an object'];
  const problems: string[] = [], say = (text: string) => problems.push(`lending: ${text}`), fact = (x: unknown) => typeof x === 'string' && x.trim() === x && x.length > 5 && x.length <= MAX_FACT && x.endsWith('.'), read = (x: unknown) => x === null || typeof x === 'string' && /^[a-zA-Z_]\w*(\([a-z0-9,]*\))?$/.test(x);
  if (!(LENDER_FAMILIES as readonly unknown[]).includes(l.family)) say(`unknown family ${String(l.family)}`);
  if (l.onlyHistory !== undefined) {
    if (!fact(l.onlyHistory)) say('onlyHistory must say why in a short sentence');
    if (d.overview) say('onlyHistory is not for a lender that a wallet check reads');
    for (const field of Object.keys(l)) if (field !== 'family' && field !== 'onlyHistory') say(`${field} does not go with onlyHistory`);
    return problems;
  }
  for (const field of LENDING_FIELDS) if (!(field in l)) say(`${field} is missing. Write null only for something that was checked`);
  for (const field of Object.keys(l)) if (!LENDING_FIELDS.includes(field)) say(`unknown field ${field}`);
  if (problems.length) return problems;
  if (!fact(l.account)) say('account must say what is closed as one');
  if (!Array.isArray(l.forcedSale?.by) || !l.forcedSale.by.length || l.forcedSale.by.some(x => !(SALE_TRIGGERS as readonly unknown[]).includes(x))) say('forcedSale.by must name what starts it');
  if (!fact(l.forcedSale?.closes) || !fact(l.forcedSale?.penalty)) say('forcedSale must say how much is closed and what it costs');
  if (!read(l.health?.own) || !fact(l.health?.how)) say('health must name the lender’s own answer, or null, and say how it is used');
  if (!(RATE_FORMS as readonly unknown[]).includes(l.rate?.given) || typeof l.rate?.yearDays !== 'number' || l.rate.yearDays < 360 || l.rate.yearDays > 366 || !read(l.rate.counter)) say('rate must say in which form it is given, the days of its year and the counter');
  if (!read(l.losses?.read) || !fact(l.losses?.how)) say('losses must say who pays when borrowers don’t');
  if (l.ownRewards !== null && !fact(l.ownRewards)) say('ownRewards must be a short sentence, or null when there are none');
  if (typeof l.recourse !== 'boolean') say('recourse must be true or false');
  if (!isDate(l.checked)) say('checked must be a date');
  if (!areLinks(l.evidence)) say('evidence must list links');
  return problems;
}
const POOL_FIELDS = new Set(['id', 'name', 'family', 'networks', 'found', 'coins', 'fees', 'rewards', 'exit', 'contracts', 'checked', 'evidence']);
function poolProblems(d: ProtocolDescription): string[] {
  const problems: string[] = [], ids = new Set<string>(); if (d.pools === undefined) return problems;
  if (!Array.isArray(d.pools) || !d.pools.length) return ['pools must list kinds of pools'];
  for (const p of d.pools) {
    const say = (text: string) => problems.push(`pools ${String(p?.id ?? '?')}: ${text}`), fact = (x: unknown) => typeof x === 'string' && x.trim() === x && x.length > 10 && x.length <= MAX_FACT && x.endsWith('.');
    if (!p || typeof p !== 'object') { say('not an object'); continue; }
    if (typeof p.id !== 'string' || !p.id || ids.has(p.id)) say('id is missing or repeated');
    ids.add(p.id);
    for (const field of Object.keys(p)) if (!POOL_FIELDS.has(field)) say(`unknown field ${field}`);
    if (typeof p.name !== 'string' || !p.name) say('name is missing');
    if (!POOL_FAMILIES.includes(p.family)) say(`unknown family ${String(p.family)}`);
    if (!Array.isArray(p.networks) || !p.networks.length || p.networks.some(n => !NETWORKS.has(n)) || new Set(p.networks).size !== p.networks.length) say('networks must list known networks once');
    for (const field of ['found', 'coins', 'fees', 'exit'] as const) if (!fact(p[field])) say(`${field} must be a short sentence`);
    if (p.rewards !== undefined && !fact(p.rewards)) say('rewards must be a short sentence');
    for (const [part, by] of Object.entries(p.contracts ?? {})) for (const [n, a] of Object.entries(by)) if (!NETWORKS.has(n) || !ADDRESS.test(a)) say(`contracts.${part} needs a lower-case address by network`);
    if (!isDate(p.checked)) say('checked must be a date');
    if (!areLinks(p.evidence)) say('evidence must list links');
  }
  return problems;
}
/** A contract of an exchange from its description: `poolContract('aero', 'basic', 'reward', 'base')`. */
export const poolContract = (exchange: string, kind: string, part: string, network: NetworkId) => protocolDescriptions.find(d => d.protocol === exchange)?.pools?.find(p => p.id === kind)?.contracts?.[part]?.[network];
/** Every problem in a description, in words (empty when it is valid). */
export function descriptionProblems(value: unknown): string[] {
  const d = value as ProtocolDescription, problems: string[] = [];
  if (!d || typeof d !== 'object') return ['not an object'];
  if (typeof d.protocol !== 'string' || !/^[a-z0-9-]+$/.test(d.protocol)) problems.push('protocol must be a lower-case id');
  if (typeof d.name !== 'string' || !d.name) problems.push('name is missing');
  if (!Number.isInteger(d.version) || d.version < 1) problems.push('version must be a whole number from 1');
  if (d.overview && (!Array.isArray(d.overview) || d.overview.some(o => typeof o !== 'string' || !o))) problems.push('overview must list ids');
  problems.push(...riskProblems(d), ...loanRateProblems(d), ...lendingProblems(d), ...poolProblems(d));
  if (!Array.isArray(d.instruments) || !(d.instruments.length || d.claims?.length || d.pools?.length)) return [...problems, 'instruments are missing'];
  for (const c of d.claims ?? []) {
    if (typeof c.call !== 'string' || !(CALL.test(c.call) || SELECTOR.test(c.call))) problems.push(`claim ${String(c.call)}: call must be a function`);
    if (SELECTOR.test(c.call) && !c.paidBy) problems.push(`claim ${c.call}: a function without a name needs paidBy`);
    for (const [n, list] of Object.entries(c.paidBy ?? {})) if (!NETWORKS.has(n) || !Array.isArray(list) || !list.length || list.some(a => !ADDRESS.test(a))) problems.push(`claim ${c.call}: paidBy needs lower-case addresses by network`);
    if (typeof c.evidence !== 'string' || !c.evidence.startsWith('https://')) problems.push(`claim ${c.call}: evidence must be a link`);
  }
  const ids = new Set<string>();
  for (const i of d.instruments) {
    const at = `instrument ${i.id ?? '?'}`, say = (text: string) => problems.push(`${at}: ${text}`);
    if (typeof i.id !== 'string' || !i.id || ids.has(i.id)) say('id is missing or repeated');
    ids.add(i.id);
    for (const field of Object.keys(i)) if (!FIELDS.has(field)) say(`unknown field ${field}`);
    if (typeof i.name !== 'string' || !i.name) say('name is missing');
    if (!BLOCKS.includes(i.block)) say(`unknown block ${String(i.block)}`);
    if (!POSITIONS.includes(i.position)) say(`unknown position ${String(i.position)}`);
    if (i.labels?.some(l => !LABELS.includes(l))) say('unknown label');
    if (i.side !== undefined && i.side !== 'supplied' && i.side !== 'borrowed') say('side must be supplied or borrowed');
    if (i.kind !== undefined && i.kind !== 'smart-vault') say('unknown kind');
    for (const field of ['core', 'tokens', 'heldIn', 'holds', 'payer'] as const) for (const [n, list] of Object.entries(i[field] ?? {})) {
      if (!NETWORKS.has(n)) say(`unknown network ${n}`);
      if (!Array.isArray(list) || !list.length || list.some(a => !ADDRESS.test(a))) say(`${field} needs lower-case addresses`);
    }
    if (i.position !== 'wallet' && (i.tokens || i.symbol || i.category || i.share)) say('tokens, symbol, category and share are for wallet coins');
    if (i.symbol !== undefined) try { new RegExp(i.symbol); } catch { say('symbol is not a valid pattern'); }
    if ((i.position === 'held') !== !!i.heldIn) say('heldIn goes with position held');
    if (i.heldIn && (!i.holds || Object.keys(i.heldIn).some(n => !i.holds?.[n as NetworkId]))) say('heldIn needs holds on the same networks');
    if (i.heldIn && !i.balance && !i.payer) say('heldIn needs a balance read or a payer');
    if (i.payer && (!i.heldIn || Object.keys(i.payer).some(n => !i.heldIn?.[n as NetworkId]))) say('payer goes with heldIn on the same networks');
    if (i.queue) {
      if (i.position !== 'redeem' || !i.core || Object.keys(i.core).some(n => i.holds?.[n as NetworkId]?.length !== 1)) say('queue goes with position redeem, core, and one coin in holds on each network');
      for (const [part, list] of Object.entries(i.queue) as [string, QueueEvent[]][]) for (const q of Array.isArray(list) ? list : []) try {
        const fields = (parseAbiItem(`event ${q.event}`) as AbiEvent).inputs, typed = (name: string | undefined, type: string) => fields.some(f => f.name === name && f.type === type);
        if (!typed(q.owner, 'address') || (q.shares !== undefined && !typed(q.shares, 'uint256')) || (part === 'asked' && !q.shares)) say(`queue.${part} must name the owner and the shares`);
      } catch { say(`queue.${part} is not an event`); }
      if (!i.queue.asked?.length || !i.queue.paid?.length) say('queue needs asked and paid');
    }
    if (i.balance) {
      const b = i.balance, inputs = typeof b.read === 'string' && SIGNATURE.test(b.read) ? b.read.slice(b.read.indexOf('(') + 1, -1).split(',').filter(Boolean) : null;
      if (!inputs || inputs.length !== b.args?.length || inputs.some(x => x !== 'address')) say('balance must be a read that takes the wallet and token addresses');
      else if (b.args.some(a => a !== 'wallet' && a !== 'token') || !b.args.includes('wallet')) say('balance must name the wallet');
      if (!Number.isInteger(b.values) || !Array.isArray(b.take) || !b.take.length || b.take.some(x => !Number.isInteger(x) || x < 0 || x >= b.values)) say('balance must take values the read returns');
    }
    if (i.shareOf) {
      if (!(SHARE_READS as readonly string[]).includes(i.shareOf.perShare)) say('unknown perShare read');
      for (const n of Object.keys(i.tokens ?? {})) if (!ADDRESS.test(i.shareOf.underlying?.[n as NetworkId] ?? '')) say(`shareOf needs an underlying token on ${n}`);
      for (const a of Object.values(i.shareOf.at ?? {})) if (!ADDRESS.test(a)) say('shareOf.at needs lower-case addresses');
    }
    if (typeof i.evidence !== 'string' || !i.evidence.startsWith('https://')) say('evidence must be a link');
  }
  return problems;
}
export function readDescriptions(directory = new URL('../config/protocols/', import.meta.url)): ProtocolDescription[] {
  const files = readdirSync(directory).filter(f => f.endsWith('.json')).sort(), out: ProtocolDescription[] = [], owner = new Map<string, string>();
  for (const file of files) {
    const value = JSON.parse(readFileSync(new URL(file, directory), 'utf8')) as ProtocolDescription, problems = descriptionProblems(value);
    if (problems.length) throw new Error(`config/protocols/${file}: ${problems.join('; ')}`);
    if (file !== `${value.protocol}.json`) throw new Error(`config/protocols/${file}: the file must be named ${value.protocol}.json`);
    // One coin or contract belongs to one protocol.
    for (const i of value.instruments) for (const field of ['tokens', 'heldIn', 'core'] as const) for (const [n, list] of Object.entries(i[field] ?? {})) for (const a of list) {
      const key = `${field}:${n}:${a}`, other = owner.get(key);
      if (other && other !== value.protocol) throw new Error(`config/protocols/${file}: ${a} on ${n} is already described in ${other}.json`);
      owner.set(key, value.protocol);
    }
    out.push(value);
  }
  return out;
}
export const protocolDescriptions = readDescriptions();
/** One rate model of a protocol. The code that calculates it takes its numbers and contracts from here. */
export function loanRateDescription(protocol: string, id: string): LoanRateDescription {
  const found = protocolDescriptions.find(d => d.protocol === protocol)?.loanRates?.find(r => r.id === id);
  if (!found) throw new Error(`config/protocols/${protocol}.json: loanRates has no ${id}`);
  return found;
}
/** The lenders that a wallet check reads, with the way each one is counted. */
export const readLenders = () => protocolDescriptions.flatMap(d => d.lending && !('onlyHistory' in d.lending) && d.overview ? [{ protocol: d.protocol, name: d.name, ids: d.overview, lending: d.lending }] : []);
/** The protocol whose rewards a call collects, or null. */
export function rewardClaim(network: NetworkId, to: string | null | undefined, input: string, descriptions: readonly ProtocolDescription[] = protocolDescriptions): ProtocolDescription | null {
  const call = input.slice(0, 10).toLowerCase(), contract = (to ?? '').toLowerCase(); if (call.length < 10 || !contract) return null;
  return descriptions.find(d => d.claims?.some(c => (SELECTOR.test(c.call) ? c.call : toFunctionSelector(`function ${c.call}`)) === call && (!c.paidBy || c.paidBy[network]?.includes(contract)))) ?? null;
}

export interface Holding { network: HistoryPlace; location: string; token: string; symbol?: string; amount: number; kind?: string; category?: string | null; hasRate?: boolean }
export interface Described { protocol: string; name: string; instrument: Instrument }
/**
 * Which building block a holding is. The most exact match wins: a named contract, then the kind of position, then the
 * family; for wallet coins a named token, then the symbol, the category, an exchange rate, and else a plain coin.
 * Null for a holding no description covers: it is shown as such, never guessed.
 */
export function describeHolding(h: Holding, descriptions: readonly ProtocolDescription[] = protocolDescriptions): Described | null {
  const cut = h.location.indexOf(':'), family = /^fluid-nft-/.test(h.location) ? 'fluid-nft' : cut < 0 ? h.location : h.location.slice(0, cut), contract = cut < 0 ? '' : h.location.slice(cut + 1).split(':')[0]!.toLowerCase();
  const side = h.amount < 0 ? 'borrowed' : 'supplied', token = h.token.toLowerCase();
  const here = <T,>(by?: ByNetwork<T>) => isNetworkId(h.network) ? by?.[h.network] : undefined;
  let best: { score: number; found: Described } | null = null;
  for (const d of descriptions) for (const i of d.instruments) {
    // One name for the accounts of every exchange: the place says whose it is.
    if (family === 'exchange' && !d.overview?.includes(h.network)) continue;
    if (i.position !== family || (i.side && i.side !== side) || (i.kind && i.kind !== h.kind)) continue;
    let score = i.kind ? 2 : 1;
    if (i.core) { if (!here(i.core)?.includes(contract)) continue; score = 4; }
    if (i.heldIn) { if (!here(i.heldIn)?.includes(contract)) continue; score = 4; }
    if (family === 'wallet') {
      const matches = [!!here(i.tokens)?.includes(token) && 6, !!i.symbol && !!h.symbol && new RegExp(i.symbol, 'i').test(h.symbol) && 5, !!h.category && !!i.category?.includes(h.category) && 4, !!i.share && !!h.hasRate && 3].filter((x): x is number => !!x);
      if (i.tokens || i.symbol || i.category || i.share) { if (!matches.length) continue; score = Math.max(...matches); }
    }
    if (!best || score > best.score) best = { score, found: { protocol: d.protocol, name: d.name, instrument: i } };
  }
  return best?.found ?? null;
}
