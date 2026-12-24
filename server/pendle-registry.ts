import parameters from '../config/config.json' with { type: 'json' };
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAddress, type Address } from 'viem';
import { networks } from './networks.js';
import type { NetworkId, PendleContractReference } from '../src/types.js';
import type { PendleMarket } from './pendle.js';
export const PENDLE_REGISTRY_PATH = 'analysis/pendle-assets.json';
export const PENDLE_REGISTRY_REFRESH_MS = parameters.dataRefresh.pendleHours * 3600_000;
export type RegistryToken = { address: Address; chainId: number; symbol: string; decimals: number; proName?: string };
export interface PendlePairIdentity {
  chainId: number; pt: RegistryToken; yt: RegistryToken; sy: RegistryToken; accountingAsset: RegistryToken;
  underlyingAsset?: RegistryToken; expiry: string; redemptionAssets?: Address[]; redemptionVerifiedBlock?: string; yieldToken?: Address;
}
export interface PendleMarketIdentity extends PendlePairIdentity { address: Address; factory?: Address; lpDecimals?: number; lpSymbol?: string }
/** A bridged claim is not a locally issued PY pair. Keep its canonical identity explicit. */
export interface PendleBridgedPt extends RegistryToken {
  kind: 'PT'; canonicalChainId: number; canonicalAddress: Address;
  bridge: { kind: 'layerzero-oft'; localEndpointId: number; canonicalEndpointId: number; canonicalAdapter: Address; verifiedLocalBlock: string; verifiedCanonicalBlock: string };
}
export interface PendleRegistryFile {
  schemaVersion: 1; lastRefreshAttemptAt: string | null; lastRefreshCompletedAt: string | null;
  catalogs: { chainId: number; checkedAt: string }[]; markets: PendleMarketIdentity[]; pairs: PendlePairIdentity[];
  bridgedTokens?: PendleBridgedPt[];
}
const addr = (v: unknown): v is Address => typeof v === 'string' && isAddress(v, { strict: false }) && !/^0x0{40}$/i.test(v);
const chain = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const date = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const precision = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 36;
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 160;
const keys = (v: any, allowed: string[]) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every(k => allowed.includes(k));
const fail = (): never => { throw Error('Invalid Pendle identity registry; existing records retained.'); };
export const emptyPendleRegistry = (): PendleRegistryFile => ({ schemaVersion: 1, lastRefreshAttemptAt: null, lastRefreshCompletedAt: null, catalogs: [], markets: [], pairs: [] });
function token(value: any, localChain?: number, native = false): RegistryToken {
  if (!keys(value, ['address', 'chainId', 'symbol', 'decimals', 'proName']) || !(addr(value.address) || native && /^0x0{40}$/i.test(value.address)) || !chain(value.chainId) || localChain !== undefined && value.chainId !== localChain || !text(value.symbol) || !precision(value.decimals) || value.proName !== undefined && !text(value.proName)) return fail();
  return { address: value.address.toLowerCase(), chainId: value.chainId, symbol: value.symbol, decimals: value.decimals, ...(value.proName ? { proName: value.proName } : {}) };
}
function pair(value: any, market = false): PendlePairIdentity | PendleMarketIdentity {
  if (!keys(value, ['chainId', 'pt', 'yt', 'sy', 'accountingAsset', 'underlyingAsset', 'expiry', 'redemptionAssets', 'redemptionVerifiedBlock', 'yieldToken', ...(market ? ['address', 'factory', 'lpDecimals', 'lpSymbol'] : [])]) || !chain(value.chainId) || !date(value.expiry) || Date.parse(value.expiry) <= 0 || Date.parse(value.expiry) / 1000 !== Math.floor(Date.parse(value.expiry) / 1000)) return fail();
  const pt = token(value.pt, value.chainId), yt = token(value.yt, value.chainId), sy = token(value.sy, value.chainId);
  if (new Set([pt.address, yt.address, sy.address]).size !== 3) return fail();
  const result: PendlePairIdentity = { chainId: value.chainId, pt, yt, sy, accountingAsset: token(value.accountingAsset, undefined, true), ...(value.underlyingAsset ? { underlyingAsset: token(value.underlyingAsset, undefined, true) } : {}), expiry: value.expiry };
  if (value.redemptionAssets !== undefined) {
    if (!Array.isArray(value.redemptionAssets) || value.redemptionAssets.length > 64 || value.redemptionAssets.some((a: unknown) => !addr(a) && a !== '0x0000000000000000000000000000000000000000')) return fail();
    result.redemptionAssets = [...new Set<Address>(value.redemptionAssets.map((a: string) => a.toLowerCase() as Address))].sort();
  }
  if (value.redemptionVerifiedBlock !== undefined) { if(typeof value.redemptionVerifiedBlock !== 'string' || !/^\d+$/.test(value.redemptionVerifiedBlock) || result.redemptionAssets === undefined)return fail();result.redemptionVerifiedBlock=value.redemptionVerifiedBlock; }
  if (value.yieldToken !== undefined) { if (!addr(value.yieldToken)) return fail(); result.yieldToken = value.yieldToken.toLowerCase(); }
  if (!market) return result;
  if (!addr(value.address) || [pt.address, yt.address, sy.address].includes(value.address.toLowerCase()) || value.factory !== undefined && !addr(value.factory) || value.lpDecimals !== undefined && !precision(value.lpDecimals) || value.lpSymbol !== undefined && !text(value.lpSymbol)) return fail();
  return { ...result, address: value.address.toLowerCase(), ...(value.factory ? { factory: value.factory.toLowerCase() } : {}), ...(value.lpDecimals !== undefined ? { lpDecimals: value.lpDecimals } : {}), ...(value.lpSymbol ? { lpSymbol: value.lpSymbol } : {}) };
}
/** Explicit projection is the only API -> disk boundary. No live metrics survive it. */
export function pendleMarketIdentity(m: PendleMarket): PendleMarketIdentity {
  const staticToken = (t: PendleMarket['pt']) => ({ address: t.address, chainId: t.chainId, symbol: t.symbol, decimals: t.decimals, ...(t.proName ? { proName: t.proName } : {}) });
  return pair({ address: m.address, chainId: m.chainId, pt: staticToken(m.pt), yt: staticToken(m.yt), sy: staticToken(m.sy), accountingAsset: staticToken(m.accountingAsset), ...(m.underlyingAsset ? { underlyingAsset: staticToken(m.underlyingAsset) } : {}), expiry: new Date(m.expiry).toISOString() }, true) as PendleMarketIdentity;
}
const marketKey = (m: PendleMarketIdentity) => `${m.chainId}:${m.address}`;
const pairKey = (p: PendlePairIdentity) => `${p.chainId}:${p.pt.address}`;
function consistent(a: PendlePairIdentity, b: PendlePairIdentity) {
  return a.chainId === b.chainId && a.expiry === b.expiry && ['pt', 'yt', 'sy', 'accountingAsset'].every(k => {
    const x = a[k as 'pt'], y = b[k as 'pt']; return x.address === y.address && x.chainId === y.chainId && x.decimals === y.decimals;
  });
}
export function parsePendleRegistry(value: any): PendleRegistryFile {
  if (!keys(value, ['schemaVersion', 'lastRefreshAttemptAt', 'lastRefreshCompletedAt', 'catalogs', 'markets', 'pairs', 'bridgedTokens']) || value.schemaVersion !== 1 || ![value.lastRefreshAttemptAt, value.lastRefreshCompletedAt].every(t => t === null || date(t)) || !Array.isArray(value.catalogs) || !Array.isArray(value.markets) || !Array.isArray(value.pairs) || value.bridgedTokens !== undefined && !Array.isArray(value.bridgedTokens)) return fail();
  const catalogs = value.catalogs.map((c: any) => { if (!keys(c, ['chainId', 'checkedAt']) || !chain(c.chainId) || !date(c.checkedAt)) return fail(); return { chainId: c.chainId as number, checkedAt: c.checkedAt as string }; });
  const markets = value.markets.map((m: any) => pair(m, true) as PendleMarketIdentity), pairs = value.pairs.map((p: any) => pair(p) as PendlePairIdentity);
  if (new Set(catalogs.map((c: any) => c.chainId)).size !== catalogs.length || new Set(markets.map(marketKey)).size !== markets.length || new Set(pairs.map(pairKey)).size !== pairs.length) return fail();
  const seen = new Map<string, PendlePairIdentity>(), inverse = new Map<string,PendlePairIdentity>(), contracts = new Map<string,{kind:string;decimals?:number}>();
  for (const p of [...markets, ...pairs]) { const k = pairKey(p), old = seen.get(k); if (old && !consistent(old, p)) return fail(); seen.set(k, p); const yk=`${p.chainId}:${p.yt.address}`, py=inverse.get(yk); if(py&&!consistent(py,p))return fail();inverse.set(yk,p);
    for(const kind of ['pt','yt','sy'] as const){const t=p[kind],key=`${p.chainId}:${t.address}`,oldToken=contracts.get(key);if(oldToken&&(oldToken.kind!==kind||oldToken.decimals!==t.decimals))return fail();contracts.set(key,{kind,decimals:t.decimals});}
  }
  for(const m of markets){const key=marketKey(m),oldToken=contracts.get(key);if(oldToken&&oldToken.kind!=='lp')return fail();contracts.set(key,{kind:'lp',decimals:m.lpDecimals});}
  const bridgedTokens: PendleBridgedPt[] | undefined = value.bridgedTokens?.map((v: any) => {
    if (!keys(v, ['address', 'chainId', 'symbol', 'decimals', 'kind', 'canonicalChainId', 'canonicalAddress', 'bridge']) || v.kind !== 'PT' || !chain(v.canonicalChainId) || v.canonicalChainId === v.chainId || !addr(v.canonicalAddress)) return fail();
    const local = token({ address: v.address, chainId: v.chainId, symbol: v.symbol, decimals: v.decimals });
    const canonical = [...markets, ...pairs].find(p => p.chainId === v.canonicalChainId && p.pt.address === v.canonicalAddress.toLowerCase());
    const b = v.bridge;
    if (!canonical || canonical.pt.decimals !== local.decimals || contracts.has(`${local.chainId}:${local.address}`) || !keys(b, ['kind', 'localEndpointId', 'canonicalEndpointId', 'canonicalAdapter', 'verifiedLocalBlock', 'verifiedCanonicalBlock']) || b.kind !== 'layerzero-oft' || !chain(b.localEndpointId) || !chain(b.canonicalEndpointId) || b.localEndpointId === b.canonicalEndpointId || !addr(b.canonicalAdapter) || ![b.verifiedLocalBlock, b.verifiedCanonicalBlock].every(x => typeof x === 'string' && /^[1-9]\d*$/.test(x))) return fail();
    contracts.set(`${local.chainId}:${local.address}`, { kind: 'bridged-pt', decimals: local.decimals });
    return { ...local, kind: 'PT', canonicalChainId: canonical.chainId, canonicalAddress: canonical.pt.address, bridge: { ...b, canonicalAdapter: b.canonicalAdapter.toLowerCase() } };
  });
  return { schemaVersion: 1, lastRefreshAttemptAt: value.lastRefreshAttemptAt, lastRefreshCompletedAt: value.lastRefreshCompletedAt, catalogs, markets, pairs, ...(bridgedTokens !== undefined ? { bridgedTokens } : {}) };
}
export function mergePendleRegistries(a: PendleRegistryFile, b: PendleRegistryFile): PendleRegistryFile {
  const out = parsePendleRegistry(a), incoming = parsePendleRegistry(b);
  for (const key of ['lastRefreshAttemptAt', 'lastRefreshCompletedAt'] as const) out[key] = [out[key], incoming[key]].filter((v): v is string => v !== null).sort().at(-1) ?? null;
  for (const c of incoming.catalogs) { const old = out.catalogs.find(x => x.chainId === c.chainId); if (!old) out.catalogs.push(c); else if (c.checkedAt > old.checkedAt) old.checkedAt = c.checkedAt; }
  for (const field of ['markets', 'pairs'] as const) for (const p of incoming[field]) {
    const list = out[field] as PendlePairIdentity[], old = list.find(x => field === 'markets' ? marketKey(x as PendleMarketIdentity) === marketKey(p as PendleMarketIdentity) : pairKey(x) === pairKey(p));
    if (old && !consistent(old, p)) throw Error('Conflicting Pendle contract relationship; saved identity retained.');
    if (!old) list.push(p); else {
      const routes = old.redemptionAssets, routeBlock = old.redemptionVerifiedBlock;
      Object.assign(old,p);
      if(routes !== undefined && (p.redemptionAssets === undefined || routeBlock !== undefined && (p.redemptionVerifiedBlock === undefined || BigInt(routeBlock)>BigInt(p.redemptionVerifiedBlock)))) {
        old.redemptionAssets=routes;if(routeBlock!==undefined)old.redemptionVerifiedBlock=routeBlock;
      }
    }
  }
  for (const bridge of incoming.bridgedTokens ?? []) {
    const list = out.bridgedTokens ?? (out.bridgedTokens = []);
    const old = list.find(t => t.chainId === bridge.chainId && t.address === bridge.address);
    if (old && (old.canonicalChainId !== bridge.canonicalChainId || old.canonicalAddress !== bridge.canonicalAddress || old.decimals !== bridge.decimals || old.bridge.localEndpointId !== bridge.bridge.localEndpointId || old.bridge.canonicalEndpointId !== bridge.bridge.canonicalEndpointId || old.bridge.canonicalAdapter !== bridge.bridge.canonicalAdapter)) throw Error('Conflicting Pendle bridge relationship; saved identity retained.');
    if (!old) list.push(bridge);
    // Repeated catalog refreshes cannot roll back a more recent bridge verification.
    else if (BigInt(bridge.bridge.verifiedLocalBlock) >= BigInt(old.bridge.verifiedLocalBlock) && BigInt(bridge.bridge.verifiedCanonicalBlock) >= BigInt(old.bridge.verifiedCanonicalBlock)) Object.assign(old, bridge);
  }
  out.bridgedTokens?.sort((a,b) => a.chainId-b.chainId || a.address.localeCompare(b.address));
  out.catalogs.sort((a,b) => a.chainId-b.chainId); out.markets.sort((a,b) => marketKey(a).localeCompare(marketKey(b))); out.pairs.sort((a,b) => pairKey(a).localeCompare(pairKey(b)));
  return parsePendleRegistry(out);
}
export function registryTokenReferences(file: PendleRegistryFile, chainId: number) {
  const refs = new Map<string, { token: Omit<RegistryToken, 'decimals'> & { decimals?: number }; kind: 'PT'|'YT'|'SY'|'LP'; pair: PendlePairIdentity }>();
  for (const p of [...file.markets, ...file.pairs].filter(p => p.chainId === chainId)) {
    for (const kind of ['PT','YT','SY'] as const) { const t = p[kind.toLowerCase() as 'pt'|'yt'|'sy']; refs.set(t.address, { token: t, kind, pair: p }); }
    if ('address' in p) { const m = p as PendleMarketIdentity; refs.set(m.address, { token: { address:m.address,chainId,symbol:m.lpSymbol ?? 'Pendle LP',...(m.lpDecimals !== undefined ? { decimals:m.lpDecimals } : {}) }, kind:'LP',pair:p }); }
  }
  return refs;
}
/** Identity lookup only: never synthesize local SY/YT contracts or imply a local redemption route. */
export function registryBridgedPtReferences(file: PendleRegistryFile, chainId: number) {
  const refs = new Map<string, { token: PendleBridgedPt; canonicalPair: PendlePairIdentity }>();
  for (const token of file.bridgedTokens ?? []) if (token.chainId === chainId) {
    const canonicalPair = [...file.markets, ...file.pairs].find(p => p.chainId === token.canonicalChainId && p.pt.address === token.canonicalAddress);
    if (canonicalPair) refs.set(token.address, { token, canonicalPair });
  }
  return refs;
}
export function createPendleRegistry(options: { path?: string; token?: () => string | undefined; fetcher?: typeof fetch; now?: () => number; repository?: string; branch?: string } = {}) {
  const path = options.path ?? fileURLToPath(new URL('../analysis/pendle-assets.json', import.meta.url)), token = options.token ?? (() => process.env.COOKBOOK_GITHUB_TOKEN), fetcher = options.fetcher ?? fetch, now = options.now ?? Date.now;
  const repository = options.repository ?? 'Sberex/DeFiMon', branch = options.branch ?? 'main';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw Error('Invalid registry repository');
  const endpoint = `https://api.github.com/repos/${repository}/contents/${PENDLE_REGISTRY_PATH}`;
  const headers = () => ({ Accept:'application/vnd.github+json', ...(token() ? {Authorization:`Bearer ${token()}`} : {}) });
  let current: PendleRegistryFile | undefined, queue = Promise.resolve(), synced = false;
  async function remote() {
    const r = await fetcher(`${endpoint}?ref=${encodeURIComponent(branch)}`, {headers:headers(),signal:AbortSignal.timeout(10000),cache:'no-store'});
    if (r.status === 404) return { file:emptyPendleRegistry(),sha:undefined as string|undefined };
    if (!r.ok) throw Error('Registry sync unavailable');
    let b = await r.json(); const sha = b.sha;
    if (typeof sha !== 'string') throw Error('Invalid registry revision');
    if (b.encoding === 'none') { const blob = await fetcher(`https://api.github.com/repos/${repository}/git/blobs/${encodeURIComponent(sha)}`,{headers:headers(),signal:AbortSignal.timeout(10000)}); if (!blob.ok) throw Error('Registry blob unavailable'); b=await blob.json(); }
    if (b.encoding !== 'base64' || typeof b.content !== 'string') throw Error('Invalid registry content');
    return {file:parsePendleRegistry(JSON.parse(Buffer.from(b.content,'base64').toString('utf8'))),sha};
  }
  async function load() { if (!current) { try {current=parsePendleRegistry(JSON.parse(await readFile(path,'utf8')));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;current=emptyPendleRegistry();} if(token())try{current=mergePendleRegistries(current,(await remote()).file);synced=true;}catch{synced=false;} } }
  async function save(file: PendleRegistryFile) { await mkdir(dirname(path),{recursive:true});const temp=`${path}.${process.pid}.tmp`;await writeFile(temp,JSON.stringify(file,null,2)+'\n');await rename(temp,path);current=file; }
  function serial<T>(job:()=>Promise<T>):Promise<T> { const next=queue.then(job);queue=next.then(()=>{},()=>{});return next; }
  async function mutate(change:(file:PendleRegistryFile)=>boolean, requireClaim=false) {
    await load();
    for(let attempt=0;attempt<3;attempt++) {
      let base:Awaited<ReturnType<typeof remote>>|undefined;
      if(token())try {base=await remote();}catch {synced=false; if(requireClaim)return false;}
      const merged=base?mergePendleRegistries(base.file,current!):structuredClone(current!);
      const changed=change(merged);
      if(!changed && (!base || JSON.stringify(base.file)===JSON.stringify(merged))){await save(merged);return false;}
      if(base) {
        const response=await fetcher(endpoint,{method:'PUT',headers:{...headers(),'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),body:JSON.stringify({branch,message:'Update Pendle asset identities [skip ci] [skip render]',sha:base.sha,content:Buffer.from(JSON.stringify(merged,null,2)+'\n').toString('base64')})}).catch(()=>null);
        if(response&&[409,422].includes(response.status))continue;
        if(!response?.ok){synced=false;if(requireClaim)return false;await save(merged);return changed;}
        synced=true;
      }
      await save(merged);return changed;
    }
    if(requireClaim)return false;
    // Preserve new discoveries locally if all optimistic writes conflict; retry on the next mutation.
    const pending=structuredClone(current!);change(pending);await save(pending);synced=false;return true;
  }
  return {
    read:()=>current ? Promise.resolve(structuredClone(current)) : serial(async()=>{await load();return structuredClone(current!);}),
    isSynced:()=>synced,
    beginRefresh:()=>serial(()=>mutate(file=>{
      if(file.lastRefreshAttemptAt&&now()-Date.parse(file.lastRefreshAttemptAt)<PENDLE_REGISTRY_REFRESH_MS)return false;
      file.lastRefreshAttemptAt=new Date(now()).toISOString();return true;
    },true)),
    recordCatalog:(network:NetworkId,markets:PendleMarket[])=>serial(()=>mutate(file=>{
      if(markets.some(m=>m.chainId!==networks[network].id))throw Error('Wrong-chain Pendle registry catalog');
      const patch=emptyPendleRegistry();patch.markets=markets.map(pendleMarketIdentity);patch.catalogs=[{chainId:networks[network].id,checkedAt:new Date(now()).toISOString()}];Object.assign(file,mergePendleRegistries(file,patch));return true;
    })),
    discover:(markets:PendleMarketIdentity[],pairs:PendlePairIdentity[]=[])=>serial(()=>mutate(file=>{
      const patch=emptyPendleRegistry();patch.markets=markets;patch.pairs=pairs;const merged=mergePendleRegistries(file,patch);if(JSON.stringify(merged)===JSON.stringify(file))return false;Object.assign(file,merged);return true;
    })),
    finishRefresh:()=>serial(()=>mutate(file=>{file.lastRefreshCompletedAt=new Date(now()).toISOString();return true;})),
  };
}
export type PendleRegistry = ReturnType<typeof createPendleRegistry>;
export const pendleRegistry = createPendleRegistry();

export function identifyPendleContract(file:PendleRegistryFile,chainId:number,address:string):PendleContractReference|undefined {
  const ref=registryTokenReferences(file,chainId).get(address.toLowerCase());if(!ref)return;
  const matches=(p:PendlePairIdentity)=>p.chainId===chainId&&(ref.kind==='SY'?p.sy.address===ref.pair.sy.address:p.pt.address===ref.pair.pt.address);
  // A shared SY carries an underlying only when every related pair names the same one.
  const underlyings=new Map([...file.markets,...file.pairs].filter(matches).map(p=>p.underlyingAsset).filter((u):u is RegistryToken=>!!u&&!/^0x0{40}$/i.test(u.address)).map(u=>[`${u.chainId}:${u.address.toLowerCase()}`,{chainId:u.chainId,address:u.address.toLowerCase(),symbol:u.symbol}]));
  const underlying=underlyings.size===1&&[...file.markets,...file.pairs].filter(matches).every(p=>p.underlyingAsset)?[...underlyings.values()][0]:undefined;
  const relatedPairs=[...new Map([...file.markets,...file.pairs].filter(matches).map(p=>[p.pt.address,{ptAddress:p.pt.address,ytAddress:p.yt.address,expiry:p.expiry}])).values()];
  return {kind:ref.kind,chainId,ptAddress:ref.kind==='SY'?null:ref.pair.pt.address,ytAddress:ref.kind==='SY'?null:ref.pair.yt.address,syAddress:ref.pair.sy.address,marketAddresses:file.markets.filter(matches).map(m=>m.address),expiry:ref.kind==='SY'?null:ref.pair.expiry,relatedPairs,...(ref.pair.redemptionAssets!==undefined?{redemptionAssets:ref.pair.redemptionAssets}:{}),...(underlying?{underlyingAsset:underlying}:{})};
}
