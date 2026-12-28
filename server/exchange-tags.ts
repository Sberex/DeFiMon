import parameters from '../config/config.json' with { type: 'json' };
import config from '../config/exchanges.json' with { type: 'json' };
/**
 * Which exchange an address belongs to, by its public name tag. The tags come from Blockscout's open tag service (the names
 * explorers show); a few wallets it doesn't know are listed in config/exchanges.json. A tag says which exchange it is, and
 * never whose account at that exchange (docs/history/address-questions.md, rule 1).
 */
const SERVICE = 'https://metadata.services.blockscout.com/api/v1/metadata', AT_ONCE = 50, DAY = 86_400_000;
/** A tag that was not there is looked for again after this many days. */
const LOOK_AGAIN = parameters.manifest.questions.lookAgainDays;
/** Kinds of tag that only a company's own or its customers' deposit wallets have. A decentralized exchange has another one. */
const HOUSE = new Set(['exchange', 'hot-wallet', 'cold-wallet', 'fiat-gateway']), COMPANY = new Set([...HOUSE, 'deposit-address']);
const exchanges = Object.entries(config.exchanges as Record<string, { tags: string[]; wallets?: string[] }>);
const listed = new Map(exchanges.flatMap(([name, e]) => (e.wallets ?? []).map(a => [a.toLowerCase(), name] as const)));
export interface PublicTag { name: string; slug: string; tagType: string; meta?: string }
/** The exchange a tag's name begins with: "Binance 14", "OKX: Hot Wallet" or "ByBit". */
const named = (text: string) => { const t = text.trim().toLowerCase(); return exchanges.find(([, e]) => e.tags.some(x => t === x || (t.startsWith(x) && !/^[a-z]/.test(t.slice(x.length)))))?.[0] ?? null; };
export function exchangeOfTags(tags: PublicTag[]): string | null {
  if (!tags.some(t => t.tagType === 'generic' && COMPANY.has(t.slug))) return null;
  const owner = tags.flatMap(t => { try { const e = (JSON.parse(t.meta || '{}') as { main_entity?: string }).main_entity; return e ? [e] : []; } catch { return []; } });
  const of = (type: string) => tags.filter(t => t.tagType === type).map(t => t.name);
  for (const text of [...owner, ...of('protocol'), ...of('name'), ...of('generic')]) { const name = named(text); if (name) return name; }
  return null;
}
/** The bridge whose own wallet pays people out on the other network, such as Relay. It is nobody the owner knows. */
export const bridgeOfTags = (tags: PublicTag[]): string | null => tags.some(t => t.tagType === 'generic' && t.slug === 'bridge') ? (tags.find(t => t.tagType === 'protocol') ?? tags.find(t => t.tagType === 'name'))?.name ?? null : null;
/** Address → the exchange (null: looked up and none), kept between rebuilds so that an address is looked up once. */
export type TagCache = Record<string, { exchange: string | null; at: string; /** A bridge's own wallet. */ bridge?: string; /** A customer's deposit address, not a wallet of the exchange itself. */ deposit?: true }>;
export interface TagStore { read(): Promise<TagCache | null>; write(cache: TagCache): Promise<void> }
export interface ExchangeTags {
  /** Looks up what is not known yet. An address the service did not answer for has no entry. */ find(addresses: Iterable<string>): Promise<void>;
  /** The exchange, or null when there is no tag or it could not be read. */ of(address: string): string | null;
  /** The bridge this wallet belongs to, or null. */ bridgeOf(address: string): string | null;
  /** The same, for the exchange's own wallets only. */ houseOf(address: string): string | null;
  /** Remembers a customer's deposit address, recognized by where its money goes. */ learn(address: string, exchange: string): void;
  save(): Promise<void>;
}
export function createExchangeTags({ fetcher = fetch, store, now = Date.now() }: { fetcher?: typeof fetch; store?: TagStore; now?: number } = {}): ExchangeTags {
  let cache: Promise<TagCache> | null = null, loaded: TagCache = {}, changed = false;
  const load = async () => { loaded = await (cache ??= (store?.read() ?? Promise.resolve(null)).then(c => c ?? {}, () => ({}))); return loaded; };
  const put = (address: string, exchange: string | null, deposit = false, bridge: string | null = null) => { loaded[address] = { exchange, at: new Date(now).toISOString(), ...(exchange && deposit ? { deposit: true } : {}), ...(bridge && !exchange ? { bridge } : {}) }; changed = true; };
  const fresh = (a: string) => listed.has(a) || (!!loaded[a] && (loaded[a].exchange !== null || !!loaded[a].bridge || now - Date.parse(loaded[a].at) < LOOK_AGAIN * DAY));
  return {
    async find(addresses) {
      await load();
      const missing = [...new Set([...addresses].map(a => a.toLowerCase()))].filter(a => /^0x[0-9a-f]{40}$/.test(a) && !fresh(a));
      for (let i = 0; i < missing.length; i += AT_ONCE) try {
        const part = missing.slice(i, i + AT_ONCE), r = await fetcher(`${SERVICE}?addresses=${part.join(',')}&chainId=1&tagsLimit=20`, { signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/json' } });
        if (!r.ok) continue;
        const found = new Map(Object.entries((await r.json() as { addresses?: Record<string, { tags?: PublicTag[] }> }).addresses ?? {}).map(([a, v]) => [a.toLowerCase(), v.tags ?? []]));
        for (const a of part) { const tags = found.get(a) ?? []; put(a, exchangeOfTags(tags), !tags.some(t => HOUSE.has(t.slug)), bridgeOfTags(tags)); }
      } catch { /* The service did not answer: these addresses are looked up again next time. */ }
    },
    of: address => listed.get(address.toLowerCase()) ?? loaded[address.toLowerCase()]?.exchange ?? null,
    bridgeOf: address => loaded[address.toLowerCase()]?.bridge ?? null,
    houseOf: address => { const a = address.toLowerCase(); return listed.get(a) ?? (loaded[a]?.deposit ? null : loaded[a]?.exchange ?? null); },
    learn: (address, exchange) => put(address.toLowerCase(), exchange, true),
    async save() { if (changed && store) { await store.write(loaded); changed = false; } },
  };
}
