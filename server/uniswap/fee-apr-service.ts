import { isAddress } from 'viem';
import type { FeeAprRequest, FeeAprResponse } from '../../src/uniswap-fee-apr.js';
import { isNetworkId } from '../../src/networks.js';
import { supportsUniswap } from './deployments.js';
import { calculateUniswapFeeApr } from './fee-apr.js';
import { FeeHistory, HistoryUnavailable } from './fee-history-data.js';
const histories = new Map<string, { at: number; value: FeeHistory }>();
function calculate(request: FeeAprRequest, progress: (s: string) => void) {
  const key = `${request.network}:${request.block}`;
  let history = histories.get(key);
  if (!history || Date.now() - history.at > 300000) {
    if (histories.size >= 16) histories.delete(histories.keys().next().value!);
    history = { at: Date.now(), value: new FeeHistory(request.network) }; histories.set(key, history);
  }
  return calculateUniswapFeeApr(request, progress, history.value);
}
export function parseFeeAprRequest(input: unknown): FeeAprRequest | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const q = { ...input } as Record<string, unknown>;
  if (q.retry !== undefined && q.retry !== '1') return null;
  delete q.retry;
  if (Object.keys(q).sort().join(',') !== 'block,id,network,pool,version,wallet' || !isNetworkId(q.network) || (typeof q.version !== 'string' || !['2', '3', '4'].includes(q.version)) || typeof q.wallet !== 'string' || !isAddress(q.wallet, { strict: false }) || /^0x0{40}$/i.test(q.wallet) || typeof q.pool !== 'string' || typeof q.id !== 'string' || typeof q.block !== 'string' || !/^[1-9]\d{0,15}$/.test(q.block)) return null;
  const version = Number(q.version) as 2 | 3 | 4;
  if (!supportsUniswap(q.network, version)) return null;
  if (version === 4 ? !/^0x[\da-f]{64}$/i.test(q.pool) : !isAddress(q.pool, { strict: false }) || /^0x0{40}$/i.test(q.pool)) return null;
  if (version === 2 ? !isAddress(q.id, { strict: false }) || q.id.toLowerCase() !== q.pool.toLowerCase() : !/^(?:0|[1-9]\d{0,77})$/.test(q.id) || BigInt(q.id) >= 1n << 256n) return null;
  return { network: q.network, wallet: q.wallet.toLowerCase() as `0x${string}`, pool: q.pool.toLowerCase() as `0x${string}`, version, id: q.id.toLowerCase(), block: q.block };
}
export function createFeeAprService(load = calculate, now = Date.now) {
  type Job = { request: FeeAprRequest; response: FeeAprResponse; at: number };
  const jobs = new Map<string, Job>(), queue: Job[] = []; let active = 0;
  const run = () => {
    while (active < 2 && queue.length) {
      const job = queue.shift()!; active++; job.response = { status: 'running', progress: 'Loading historical position data' };
      Promise.resolve().then(() => load(job.request, progress => { job.response.progress = progress; })).then(quote => {
        job.response = { status: 'complete', quote };
      }, error => {
        job.response = { status: 'complete', quote: { apr: null, estimated: true, note: error instanceof HistoryUnavailable ? error.message : 'Historical fee income and deployed capital could not both be verified. Check this chain’s archive/log RPC and historical price coverage, then retry.' } };
      }).finally(() => { job.at = now(); active--; run(); });
    }
  };
  return {
    read(request: FeeAprRequest, retry = false): FeeAprResponse {
      for (const [key, job] of jobs) if (job.response.status === 'complete' && now() - job.at > (job.response.quote?.apr === null ? 60000 : 600000)) jobs.delete(key);
      const key = `${request.network}:${request.wallet}:${request.version}:${request.pool}:${request.id}`;
      let job = jobs.get(key);
      if (job && (BigInt(job.request.block) > BigInt(request.block) || (retry && job.response.status === 'complete' && job.response.quote?.apr === null))) job = undefined;
      if (!job) {
        if (jobs.size >= 64 || queue.length >= 12) throw new HistoryUnavailable('Historical Fee APR calculations are busy. Retry shortly.');
        job = { request, at: now(), response: { status: 'queued', progress: 'Waiting for a historical calculation slot' } };
        jobs.set(key, job); queue.push(job); run();
      }
      return job.response;
    },
  };
}
export const uniswapFeeAprService = createFeeAprService();
