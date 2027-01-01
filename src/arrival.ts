import parameters from '../config/config.json' with { type: 'json' };
/**
 * How somebody reached DeFiMon before they gave a wallet address (docs/website/where-people-come-from.md). Kept with the address in the
 * private wallet history, and never returned by a public route. It says where a person came from and nothing about who they are: no IP
 * address, country, device or search words.
 */
export const hows = ['link', 'typed', 'name', 'wallet'] as const;
/** `link`: a link with the address in it. `typed`: typed or pasted. `name`: an ENS name. `wallet`: connected, or signed in with. */
export type How = typeof hows[number];
export const howNames: Record<How, string> = { link: 'Opened a link with the address in it', typed: 'Typed or pasted the address', name: 'Typed an ENS name', wallet: 'Connected or signed in with the wallet' };
export interface Arrival {
  /** The website that led here, without its page: `reddit.com`. */ site?: string;
  /** The words in the link that was followed: utm_source (or `ref`), utm_medium, utm_campaign, utm_content, utm_term. */
  source?: string; medium?: string; campaign?: string; content?: string; term?: string;
  /** The app whose own browser opened DeFiMon, or the program that asked: `Telegram`, `claude-code`. */ app?: string;
  /** The first page that was opened, and the page on which the address was given. */ landing?: string; page?: string;
  how?: How;
  /** The plugin's tool that was asked. */ tool?: string;
}
/** One way a wallet's visitors came: first and last time, and on how many different days (GMT). */
export interface Way { from: string; came: Arrival; first: string; last: string; days: number }
const keys = ['site', 'source', 'medium', 'campaign', 'content', 'term', 'app', 'landing', 'page', 'how', 'tool'] as const satisfies readonly (keyof Arrival)[];
/** Words of a link that are kept, by the name they have in it. */
export const tagKeys = { utm_source: 'source', utm_medium: 'medium', utm_campaign: 'campaign', utm_content: 'content', utm_term: 'term', ref: 'source' } as const;
const MOST = 60, host = /^(?=.{4,60}$)([a-z\d-]+\.)+[a-z]{2,24}$/, plain = /^[\p{L}\p{N}][\p{L}\p{N} ._+:/|-]*$/u;
/** A website's name without "www.", or null for anything that is not one. */
export const siteName = (value: unknown): string | null => { const name = typeof value === 'string' ? value.toLowerCase().replace(/^www\./, '') : ''; return host.test(name) ? name : null; };
/** A word somebody put into a link. Longer ones are cut. An address, an e-mail address or a long number could name a person and is dropped. */
const word = (value: unknown): string | null => { const text = typeof value === 'string' ? value.trim().slice(0, MOST).trim() : ''; return plain.test(text) && !/0x[\da-f]{8}|\d{9}|[\da-f]{24}/i.test(text) ? text : null; };
/** What a visitor's page or a program said about itself, cleaned. Anybody can send anything here, so nothing unknown is kept. Null when nothing is left. */
export function arrivalFrom(said: Record<string, unknown>, isPage: (name: string) => boolean): Arrival | null {
  const page = (v: unknown) => typeof v === 'string' && isPage(v) ? v : undefined, tag = (v: unknown) => word(v)?.toLowerCase(), came: Arrival = {
    site: siteName(said.site) ?? undefined, source: tag(said.source), medium: tag(said.medium), campaign: tag(said.campaign), content: tag(said.content), term: tag(said.term),
    app: word(said.app) ?? undefined, landing: page(said.landing), page: page(said.page), how: hows.find(h => h === said.how), tool: word(said.tool) ?? undefined,
  };
  return tidy(came);
}
/** Always the same order of fields, and no empty ones, so that two equal records are equal as text. */
function tidy(came: Arrival): Arrival | null { const kept = keys.filter(k => came[k] !== undefined).map(k => [k, came[k]]); return kept.length ? Object.fromEntries(kept) as Arrival : null; }
/** Reads a saved record. Refuses what it does not understand, like the rest of the wallet history. */
export function parseArrival(value: unknown): Arrival {
  const v = value as Record<string, unknown> | null, came = v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([k, x]) => (keys as readonly string[]).includes(k) && typeof x === 'string' && x.length > 0 && x.length <= MOST) && (v.how === undefined || (hows as readonly unknown[]).includes(v.how)) ? tidy(v as Arrival) : null;
  if (!came) throw new Error('Invalid way of arrival.'); return came;
}
/** Two visits came the same way when the website, the words of the link and the app are the same. The rest is kept from the first time. */
const wayKey = (w: Way) => JSON.stringify([w.from, w.came.site, w.came.source, w.came.medium, w.came.campaign, w.came.content, w.came.term, w.came.app]);
export function mergeWays(a: readonly Way[] = [], b: readonly Way[] = []): Way[] {
  const all = new Map<string, Way>();
  for (const w of [...a, ...b]) { const key = wayKey(w), old = all.get(key); all.set(key, old ? { ...(w.first < old.first ? w : old), first: w.first < old.first ? w.first : old.first, last: w.last > old.last ? w.last : old.last, days: Math.max(w.days, old.days) } : w); }
  return [...all.values()].sort((x, y) => y.last.localeCompare(x.last) || wayKey(x).localeCompare(wayKey(y))).slice(0, parameters.admin.waysPerWallet);
}
/** Notes one more visit at `at`. */
export function addWay(ways: readonly Way[] | undefined, from: string, came: Arrival, at: string): Way[] {
  const next: Way = { from, came, first: at, last: at, days: 1 }, old = ways?.find(w => wayKey(w) === wayKey(next));
  return mergeWays(ways, [old ? { ...old, last: at, days: old.days + (old.last.slice(0, 10) === at.slice(0, 10) ? 0 : 1) } : next]);
}

/** Names of places for people. Websites, the same places as apps, and the words that are used for them in links. */
const places: readonly (readonly [name: string, rule: RegExp])[] = [
  ['Another page of DeFiMon', /^app\.sberex\.com$/], ['sberex.com', /^sberex\.com$/],
  ['X', /^(t\.co|x|(.+\.)?(x|twitter)\.com|twitter|com\.twitter\.android)$/], ['Reddit', /^(reddit|(.+\.)?reddit\.com|com\.reddit\.frontpage)$/],
  ['Telegram', /^(telegram|t\.me|(.+\.)?telegram\.org|org\.telegram\.(messenger|plus)(\.web)?)$/], ['Discord', /^(discord|(.+\.)?discord\.com|com\.discord)$/],
  ['LinkedIn', /^(linkedin|lnkd\.in|(.+\.)?linkedin\.com|com\.linkedin\.android)$/], ['YouTube', /^(youtube|youtu\.be|(.+\.)?youtube\.com|com\.google\.android\.youtube)$/],
  ['Facebook', /^(facebook|(.+\.)?facebook\.com|com\.facebook\.(katana|orca))$/], ['Instagram', /^(instagram|(.+\.)?instagram\.com|com\.instagram\.android)$/],
  ['Farcaster', /^(farcaster|warpcast\.com|(.+\.)?farcaster\.xyz)$/], ['GitHub', /^(github|(.+\.)?github\.com)$/], ['Hacker News', /^(hackernews|news\.ycombinator\.com)$/],
  ['Gemini', /^gemini\.google\.com$/], ['Gmail', /^(mail\.google\.com|com\.google\.android\.gm)$/], ['Google', /^(google|(.+\.)?google(\.com?)?\.[a-z]{2,3}|com\.google\.android\.googlequicksearchbox)$/], ['Bing', /^(bing|(.+\.)?bing\.com)$/], ['DuckDuckGo', /^(duckduckgo|(.+\.)?duckduckgo\.com)$/],
  ['ChatGPT website', /^(chatgpt\.com|chat\.openai\.com)$/], ['Claude website', /^claude\.ai$/], ['Perplexity', /^(perplexity|(.+\.)?perplexity\.ai)$/],
];
export const placeName = (said: string): string => { const text = said.toLowerCase(); return places.find(([, rule]) => rule.test(text))?.[0] ?? said; };
export const NOT_SAID = 'Typed in, or not said';
/** The one name a visit gets in lists: the words of the link say most, then the website, then the app. */
export function wayName(came: Arrival): string {
  const { source, campaign, site, app } = came, place = source ?? site ?? app;
  return place ? `${placeName(place)}${campaign ? ` · ${campaign}` : ''}` : campaign ?? NOT_SAID;
}
/** Apps that open links in a browser of their own and say so in every request. They often hide the website that led here. */
const apps: readonly (readonly [RegExp, string])[] = [
  [/MetaMaskMobile/i, 'MetaMask app'], [/CoinbaseWallet|CBWallet/i, 'Coinbase Wallet app'], [/TrustWallet|\bTrust\/\d/i, 'Trust Wallet app'], [/Phantom/i, 'Phantom app'], [/Rainbow/i, 'Rainbow app'], [/Rabby/i, 'Rabby app'], [/TokenPocket/i, 'TokenPocket app'], [/imToken/i, 'imToken app'], [/\bOKApp\b|\bOKEx\b/i, 'OKX app'], [/BinanceApp|\bBNC\//i, 'Binance app'],
  [/Telegram/i, 'Telegram'], [/Twitter/i, 'X'], [/\bReddit\//i, 'Reddit'], [/LinkedInApp/i, 'LinkedIn'], [/Discord/i, 'Discord'], [/Instagram/i, 'Instagram'], [/\bFBA[NV]\b/i, 'Facebook'], [/Warpcast|Farcaster/i, 'Farcaster'], [/\bGSA\//i, 'Google'],
];
/** Only the app's name is taken, never the kind of phone or its version. */
export const appName = (userAgent: string | undefined): string | undefined => apps.find(([rule]) => rule.test(userAgent ?? ''))?.[1];
