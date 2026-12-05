import { formatUnits, parseAbi, zeroAddress, type Address } from 'viem';
import type { InterestRate, NetworkId, Position, ProtocolResult } from '../../src/types.js';
import { SKY_COVERAGE, SKY_REWARDS, SKY_SAVINGS, SKY_USDS } from '../deployments/sky.js';
import { walletPrices } from '../wallet-prices.js';
import { tokenMetadata } from '../market-liquidity.js';
import { rate, unavailableRate, YEAR_SECONDS } from '../rates.js';
import type { ChainClient } from '../rpc.js';
const abi = parseAbi([
  'function balanceOf(address) view returns(uint256)', 'function decimals() view returns(uint8)',
  'function asset() view returns(address)', 'function convertToAssets(uint256) view returns(uint256)',
  'function ssr() view returns(uint256)', 'function str() view returns(uint256)', 'function dsr() view returns(uint256)',
  'function stakingToken() view returns(address)', 'function rewardsToken() view returns(address)',
  'function totalSupply() view returns(uint256)', 'function rewardRate() view returns(uint256)',
  'function periodFinish() view returns(uint256)', 'function earned(address) view returns(uint256)',
]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const units = (n: bigint, decimals: number) => {
  const value = Number(formatUnits(n, decimals));
  if (!Number.isFinite(value) || value < 0) throw Error('Invalid Sky amount');
  return value;
};
export function skySavingsApr(factor: bigint) {
  if (factor < 10n ** 27n) throw Error('Invalid Sky savings factor');
  const apr = Number(factor - 10n ** 27n) / 1e27 * YEAR_SECONDS;
  if (!Number.isFinite(apr)) throw Error('Invalid Sky savings APR');
  return apr;
}
export async function readSky(client: ChainClient, wallet: Address, block: bigint, network: NetworkId = 'ethereum', prices = walletPrices): Promise<ProtocolResult> {
  if (network !== 'ethereum') throw Error('Sky earn deployments are only verified on Ethereum');
  const entries = [...SKY_SAVINGS, ...SKY_REWARDS], warnings = new Set<string>(); let complete = true;
  const contracts = entries.map(v => ({ address: v.address, abi, functionName: 'balanceOf' as const, args: [wallet] as const }));
  let balances;
  try { balances = await client.multicall({ contracts, blockNumber: block, allowFailure: true, batchSize: 4096 }); }
  catch { balances = await client.multicall({ contracts, blockNumber: block, allowFailure: true, batchSize: 1024 }); }
  if (balances.length !== entries.length) throw Error('Incomplete Sky balance results');
  const failed = balances.flatMap((r,i) => r.status === 'success' ? [] : [i]);
  if (failed.length) try {
    const retry = await client.multicall({ contracts: failed.map(i => contracts[i]), blockNumber: block, allowFailure: true, batchSize: 1024 });
    if (retry.length === failed.length) retry.forEach((r,j) => { if (r.status === 'success') balances[failed[j]] = r; });
  } catch { /* Preserve successfully checked products. */ }
  const unknown = (i: number): Position => ({ id: `sky-${entries[i].address}`, label: entries[i].label, marketAddress: entries[i].address, receiptTokens: i < SKY_SAVINGS.length ? [entries[i].address] : [], depositOnly: true, assets: [], suppliedUsd: null, debtUsd: 0, healthFactor: null, risk: 'unknown', notes: ['This Sky balance could not be fully verified; it is unknown, not zero.'] });
  const positions = await Promise.all(entries.map(async (entry, i): Promise<Position | null> => {
    const row = balances[i];
    if (row.status !== 'success') { complete = false; warnings.add('Some Sky product balances could not be checked.'); return unknown(i); }
    if (row.result === 0n) return null;
    try {
      const read = (address: Address, functionName: any, args?: any[]) => client.readContract({ address, abi, functionName, args, blockNumber: block } as any) as Promise<any>;
      const notes = ['Balances, current rates and USD prices are pinned to the displayed Ethereum block. Monthly income assumes unchanged rates and prices; it is not a guaranteed return.'];
      let asset: Address, raw: bigint, quote: InterestRate;
      if (i < SKY_SAVINGS.length) {
        const vault = SKY_SAVINGS[i];
        const [underlying, decimals, converted] = await Promise.all([read(vault.address, 'asset'), read(vault.address, 'decimals'), read(vault.address, 'convertToAssets', [row.result])]);
        if (!same(underlying, vault.asset) || decimals !== 18 || converted < 0n) throw Error('Sky savings identity mismatch');
        asset = underlying; raw = converted;
        try { quote = rate(skySavingsApr(await read(vault.rateAddress, vault.rate)), 'Current Sky per-second ray factor annualized over 365 days without compounding. This is APR, not compounded APY.'); }
        catch { quote = unavailableRate('The current Sky savings factor could not be verified. Income is unknown, not zero.'); }
        notes.push('ERC-4626 shares are converted to their underlying asset amount once. Savings receipt tokens are excluded from wallet totals and wallet income.', 'Conversion is an accounting value, not a guarantee of immediate withdrawal liquidity or an execution quote.');
      } else {
        const pool = SKY_REWARDS[i - SKY_SAVINGS.length];
        const [stake, reward] = await Promise.all([read(pool.address, 'stakingToken'), read(pool.address, 'rewardsToken')]);
        if (!same(stake, SKY_USDS) || !same(reward, pool.reward)) throw Error('Sky rewards identity mismatch');
        asset = stake; raw = row.result; quote = unavailableRate('Sky reward emissions or their USD value could not be verified.');
        try {
          const [total, emission, finish, snapshot] = await Promise.all([read(pool.address,'totalSupply'), read(pool.address,'rewardRate'), read(pool.address,'periodFinish'), client.getBlock({blockNumber:block})]);
          if (total < row.result || emission < 0n || finish < 0n) throw Error('Invalid Sky reward accounting');
          if (same(reward, zeroAddress)) {
            quote = rate(0, 'Chronicle points are non-token incentives. No monetary yield is assigned to points.');
            notes.push('Chronicle points have no verified cash value and are excluded from monetary earnings.');
          } else if (finish <= snapshot.timestamp || emission === 0n) {
            quote = rate(0, 'The verified token reward program is inactive or its reward rate is zero. Previously earned rewards are separate.');
          } else {
            const meta = await tokenMetadata(client, reward, block);
            const p = await prices(client, network, block, [{address:SKY_USDS,decimals:18},{address:reward,decimals:meta.decimals}]);
            const assetPrice = p.get(SKY_USDS.toLowerCase()), rewardPrice = p.get(reward.toLowerCase());
            if (!assetPrice || !rewardPrice || total <= 0n) throw Error('Missing Sky reward prices');
            const apr = units(emission, meta.decimals) * YEAR_SECONDS * rewardPrice / (units(total,18) * assetPrice);
            if (!Number.isFinite(apr)) throw Error('Invalid Sky reward APR');
            quote = rate(apr, `Current ${pool.symbol} reward emission valued in USD relative to deposited USDS. Rewards are paid in ${pool.symbol}; displayed USDS earnings are equivalent amounts, not USDS interest. Assumes unchanged emissions, TVL and prices; the current program ends ${new Date(Number(finish) * 1000).toISOString()}.`, true);
          }
        } catch { /* Principal remains visible when emission or price metadata is unavailable. */ }
        if (!same(reward,zeroAddress)) try {
          const [earned, meta] = await Promise.all([read(pool.address,'earned',[wallet]), tokenMetadata(client,reward,block)]);
          notes.push(`Unclaimed rewards: ${units(earned,meta.decimals).toLocaleString('en-US',{maximumSignificantDigits:8})} ${pool.symbol}. Accrued rewards are excluded from Net value; projected earnings use only the current reward rate.`);
        } catch { notes.push('Unclaimed reward balance is unavailable and excluded from Net value.'); }
        notes.push('Supplied amount is the USDS held in this reward contract. Wallet-held USDS is separate; protocol rewards are included once in estimated monthly income.');
      }
      const meta = await tokenMetadata(client, asset, block);
      if (meta.decimals !== 18) throw Error('Unexpected Sky underlying precision');
      const supplied = units(raw, meta.decimals), p = await prices(client,network,block,[{address:asset,decimals:meta.decimals}]);
      const priceUsd = p.get(asset.toLowerCase()) ?? null;
      if (priceUsd === null || quote.apr === null) warnings.add('Some Sky prices or rates are unavailable. Verified principal balances remain visible.');
      return { id:`sky-${entry.address}`,label:entry.label,marketAddress:entry.address,depositOnly:true,receiptTokens:i<SKY_SAVINGS.length?[entry.address]:[],suppliedUsd:priceUsd === null?null:supplied*priceUsd,debtUsd:0,healthFactor:null,risk:'no-debt',assets:[{address:asset,symbol:meta.symbol,supplied,borrowed:0,priceUsd,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,supplyRate:quote}],notes };
    } catch { complete=false; warnings.add('Some held Sky products could not be fully verified. Those balances remain unknown.'); return unknown(i); }
  }));
  return { id:'sky',name:'Sky',coverage:SKY_COVERAGE,status:warnings.size?'partial':'ok',balanceDiscoveryComplete:complete,message:warnings.size?[...warnings].join(' '):undefined,positions:positions.filter((p):p is Position=>p!==null) };
}
