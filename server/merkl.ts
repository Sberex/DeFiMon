import { applyMerklUsdPrices } from './usd-valuation.js';
import { formatUnits, getAddress, isAddress, type Address } from 'viem';
import type { MerklNetworkRewards, MerklRewards, MerklTokenReward } from '../src/types.js';
import { networkOrder } from '../src/networks.js';
import { readOwnList } from './merkl-own.js';
import { networks } from './networks.js';
// Public @merkl/api@1.20.21: UserController rewards.summary GET and UserRewardsSummaryResourceDto.
export const MERKL_API = 'https://api.merkl.xyz/v4';
const MAX_UINT = (1n << 256n) - 1n;
type Obj = Record<string, unknown>;
function object(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Merkl object');
  return value as Obj;
}
function amount(value: unknown): bigint {
  if (typeof value !== 'string' || !/^\d{1,78}$/.test(value)) throw new Error('Invalid reward amount');
  const result = BigInt(value); if (result > MAX_UINT) throw new Error('Invalid reward amount'); return result;
}
function total(values: (number | null)[]) { const sum = values.some(v => v === null) ? null : values.reduce<number>((a, b) => a + b!, 0); return sum !== null && Number.isFinite(sum) ? sum : null; }
function timestamp(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value > 1e12 ? value / 1000 : value;
}
function tokenReward(value: unknown, chainId: number, now: number): MerklTokenReward | null {
  const row = object(value), token = object(row.token);
  if (token.isTest === true || token.type === 'POINT' || token.type === 'PRETGE') return null;
  if (token.type !== 'TOKEN' || token.chainId !== chainId || typeof token.address !== 'string' || !isAddress(token.address, { strict: false }) || /^0x0{40}$/i.test(token.address) || typeof token.symbol !== 'string' || !token.symbol.trim() || token.symbol.length > 64 || !Number.isInteger(token.decimals) || Number(token.decimals) < 0 || Number(token.decimals) > 36) throw new Error('Invalid reward token');
  const published = amount(row.amount), claimed = amount(row.claimed), pendingRaw = amount(row.pending);
  // Merkl amounts are cumulative; claimed tokens already belong in the wallet, not unclaimed rewards.
  const unclaimedRaw = published > claimed ? published - claimed : 0n;
  if (unclaimedRaw === 0n && pendingRaw === 0n) return null;
  const decimals = Number(token.decimals);
  const unclaimed = Number(formatUnits(unclaimedRaw, decimals)), pending = Number(formatUnits(pendingRaw, decimals));
  const updated = timestamp(token.updatedAt);
  const priceUsd = token.verified === true && typeof token.price === 'number' && Number.isFinite(token.price) && token.price > 0 && updated !== null && now - updated <= 3600 && updated <= now + 300 ? token.price : null;
  const usd = (quantity: number) => quantity === 0 ? 0 : priceUsd === null || !Number.isFinite(quantity * priceUsd) ? null : quantity * priceUsd;
  return { address: getAddress(token.address.toLowerCase()), symbol: token.symbol, decimals, unclaimed, pending, unclaimedRaw: String(unclaimedRaw), pendingRaw: String(pendingRaw), priceUsd, unclaimedUsd: usd(unclaimed), pendingUsd: usd(pending) };
}
export function unavailableMerkl(address: string, message = 'Merkl rewards are unavailable. Check access to api.merkl.xyz and refresh. Reward balances are unknown.'): MerklRewards {
  return { address, updatedAt: new Date().toISOString(), status: 'error', message, aprStatus: 'error', opportunities: [], aprMessage: 'Merkl’s own list for this wallet could not be read. Rewards that only certain wallets get are left out of the rates.', networks: networkOrder.map(id => ({ chain: networks[id].name, status: 'error', rewards: [], unclaimedUsd: null, pendingUsd: null, message })) };
}
export function parseMerklRewards(address: Address, value: unknown, now = Date.now() / 1000): MerklRewards {
  if (!Array.isArray(value) || value.length > 1000) throw new Error('Invalid Merkl response');
  const result: MerklNetworkRewards[] = networkOrder.map(id => ({ chain: networks[id].name, status: 'ok', rewards: [], unclaimedUsd: 0, pendingUsd: 0 }));
  const seenChains = new Set<number>();
  const invalid = new Set<number>();
  for (const valueRow of value) {
    const row = object(valueRow), chain = object(row.chain);
    if (!Number.isSafeInteger(chain.id) || Number(chain.id) <= 0) throw new Error('Invalid Merkl chain');
    const index = networkOrder.findIndex(id => networks[id].id === chain.id);
    if (index < 0) continue;
    const entry = result[index];
    if (seenChains.has(index)) { invalid.add(index); continue; }
    seenChains.add(index);
    if (!Array.isArray(row.rewards) || row.rewards.length > 5000) { invalid.add(index); continue; }
    const dispute = timestamp(chain.endOfDisputePeriod);
    if (dispute !== null && dispute > now) entry.disputeUntil = dispute;
    const seenTokens = new Set<string>();
    for (const reward of row.rewards) {
      try {
        const token = tokenReward(reward, Number(chain.id), now);
        if (!token) continue;
        const key = token.address.toLowerCase();
        if (seenTokens.has(key)) { invalid.add(index); continue; }
        seenTokens.add(key); entry.rewards.push(token);
      } catch { invalid.add(index); }
    }
    entry.unclaimedUsd = total(entry.rewards.map(t => t.unclaimedUsd));
    entry.pendingUsd = total(entry.rewards.map(t => t.pendingUsd));
  }
  result.forEach((entry, index) => {
    if (invalid.has(index)) {
      entry.status = 'partial'; entry.unclaimedUsd = null; entry.pendingUsd = null;
      entry.message = 'Some Merkl reward records could not be verified. Readable token balances are shown; complete totals are unknown.';
    } else if (entry.rewards.some(r => r.priceUsd === null) || entry.unclaimedUsd === null || entry.pendingUsd === null) {
      entry.status = 'partial'; entry.message = 'Some rewards have no fresh, verified Merkl USD quote. Token balances are shown; dollar values are incomplete.';
    }
  });
  return { address: getAddress(address), updatedAt: new Date(now * 1000).toISOString(), status: result.some(n => n.status !== 'ok') ? 'partial' : 'ok', networks: result };
}
export interface MerklBalanceReadOptions {
  now?: () => number; wait?: (ms: number) => Promise<void>; budgetMs?: number; timeoutMs?: number;
}
class MerklBalanceError extends Error {
  constructor(readonly kind: 'network' | 'rate-limit' | 'http' | 'response', readonly status?: number) { super('Merkl balance request unavailable'); }
}
/** Current observations only: retries never substitute previously cached reward balances. */
export async function readMerklBalances(address: Address, fetcher: typeof fetch = fetch, options: MerklBalanceReadOptions = {}): Promise<MerklRewards> {
  const now = options.now ?? Date.now, wait = options.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const deadline = now() + (options.budgetMs ?? 25000), timeout = options.timeoutMs ?? 10000;
  const wallet = getAddress(address);
  async function summary(chainId?: number): Promise<unknown> {
    const url = `${MERKL_API}/users/${wallet}/rewards/summary${chainId === undefined ? '' : `?chainId=${chainId}`}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - now(); if (remaining <= 0) throw new MerklBalanceError('network');
      let error: MerklBalanceError, delay = 350 * 2 ** attempt;
      try {
        const response = await fetcher(url, { signal: AbortSignal.timeout(Math.max(1,Math.floor(Math.min(timeout,remaining)))), cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' } });
        if (response.ok) {
          const text = await response.text(); if (text.length > 2000000) throw new MerklBalanceError('response');
          try { return JSON.parse(text); } catch { throw new MerklBalanceError('response'); }
        }
        const retryAfter=response.headers.get('Retry-After');
        if(retryAfter!==null) {const seconds=Number(retryAfter),ms=Number.isFinite(seconds)?seconds*1000:Date.parse(retryAfter)-now();if(Number.isFinite(ms))delay=Math.max(delay,ms);}
        await response.body?.cancel();
        error = new MerklBalanceError(response.status === 429 ? 'rate-limit' : 'http',response.status);
      } catch (caught) { error = caught instanceof MerklBalanceError ? caught : new MerklBalanceError('network'); }
      const retryable=error.kind==='network'||error.kind==='rate-limit'||error.kind==='http'&&(error.status===408||error.status!>=500);
      if(!retryable||attempt===1||delay>2000||now()+delay>=deadline)throw error;
      await wait(delay);
    }
    throw new MerklBalanceError('network');
  }
  let failure: unknown;
  try { return parseMerklRewards(wallet, await summary(), now()/1000); }
  catch(error) { failure=error; }
  // Do not fan out when the API explicitly limits or denies access.
  if(failure instanceof MerklBalanceError && (failure.kind==='rate-limit'||failure.kind==='http'&&failure.status!>=400&&failure.status!<500&&failure.status!==408)) {
    return unavailableMerkl(wallet,failure.kind==='rate-limit'?'Merkl rate limit reached. Refresh later; reward balances are unknown.':'Merkl did not allow the reward request. Reward balances are unknown; refresh to retry.');
  }
  const result=unavailableMerkl(wallet,'Merkl reward checks could not complete. Reward balances are unknown; refresh to retry.');
  let next=0;
  await Promise.all(Array.from({length:3},async()=>{while(next<networkOrder.length){
    const index=next++,id=networkOrder[index],chainId=networks[id].id;
    if(now()>=deadline)continue;
    try {
      const rows=await summary(chainId);
      // A filtered response must prove its scope; never treat another chain's data as empty.
      if(!Array.isArray(rows)||rows.some(row=>object(object(row).chain).id!==chainId))throw new Error('Wrong Merkl chain scope');
      result.networks[index]=parseMerklRewards(wallet,rows,now()/1000).networks[index];
    }catch{/* Preserve independently verified chains; failed balances remain unknown. */}
  }}));
  result.updatedAt=new Date(now()).toISOString();
  result.status=result.networks.every(n=>n.status==='ok')?'ok':result.networks.some(n=>n.status!=='error')?'partial':'error';
  result.message=result.status==='ok'?undefined:result.status==='partial'?'Some Merkl networks could not be fully checked. Verified reward balances are shown; other balances remain unknown.':result.message;
  return result;
}

export async function readMerklRewards(address: Address, fetcher: typeof fetch = fetch, options: MerklBalanceReadOptions = {}): Promise<MerklRewards> {
  const [balances, apr] = await Promise.all([readMerklBalances(address, fetcher,options), readOwnList(address, fetcher)]);
  return { ...await applyMerklUsdPrices(balances), ...apr };
}
