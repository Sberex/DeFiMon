import { formatUnits, parseAbi, type Address } from 'viem';
import type { Position, ProtocolResult } from '../../src/types.js';
import { stableVaults, vaults as v } from '../deployments/stable-vaults.js';
import type { ChainClient } from '../rpc.js';
import { configuredTokenRegistry } from '../token-registry.js';
import { walletPrices } from '../wallet-prices.js';
import { rate, unavailableRate } from '../rates.js';

const abi = parseAbi([
  'function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)',
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function shareToken() view returns (address)',
  'function asset() view returns (address)',
  'function convertToAssets(uint256) view returns (uint256)',
  'function getAccountState(address) view returns (uint256 shares, uint256 value, uint256 pending, uint256 claimable, bytes32, bytes32, bytes32)',
  'function lpTokenAddress() view returns (address)',
  'function previewRedemption(uint256,bool) view returns (uint256 gross, uint256 net)',
  'function globalLiabilityShares() view returns (uint256)',
  'function getBurnableAmountByReceiver(uint256,uint256,uint256,address) view returns (uint256)',
  'function allVaults() view returns (address[])',
  'function assetConfig() view returns (address margin, address funding, address usd3, address, address, address)',
  'function getAccount(address) view returns (uint256 active, uint256 commitment, uint256 pending, uint256 pendingCommitment, uint256, uint256, uint256 claimable, uint256 exitBucket, uint256, bool, uint256, bool, bool, uint256)',
]);
const units = (x: bigint, decimals: number) => Number(formatUnits(x, decimals));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const intrinsic = rate(0, 'Share appreciation is measured separately by the configured 30-day intrinsic rate.');
const unknown = unavailableRate('No verified rate for this position. Income is unknown.');

export async function readStableVault(client: ChainClient, wallet: Address, blockNumber: bigint,
  id: keyof typeof stableVaults, prices = walletPrices): Promise<ProtocolResult> {
  const positions: Position[] = [], warnings = new Set<string>();
  const read = <T>(address: Address, functionName: typeof abi[number]['name'], ...args: (Address | bigint | boolean)[]) =>
    client.readContract({ address, abi, functionName, args, blockNumber } as any) as Promise<T>;
  const balance = (token: Address) => read<bigint>(token, 'balanceOf', wallet);
  const asset = (token: Address) => read<Address>(token, 'asset');
  const convert = (token: Address, shares: bigint) => read<bigint>(token, 'convertToAssets', shares);
  async function check(label: string, job: () => Promise<void>) {
    try { await job(); } catch { warnings.add(`Could not verify ${label}. Its balance may be missing.`); }
  }
  const tokens = new Map<string, { address: Address; decimals: number }>();
  function add(label: string, market: Address, token: Address, symbol: string, raw: bigint, decimals: number,
    quote: typeof intrinsic, notes: string[], receipt?: Address) {
    if (raw <= 0n) throw Error('Invalid redemption');
    const supplied = units(raw, decimals);
    tokens.set(token.toLowerCase(), { address: token, decimals });
    positions.push({ id: `${id}-${market}-${label}`, label, marketAddress: market, depositOnly: true,
      receiptTokens: receipt ? [receipt] : [], suppliedUsd: null, debtUsd: 0, healthFactor: null, risk: 'no-debt', notes,
      assets: [{ address: token, symbol, supplied, borrowed: 0, priceUsd: null, collateral: false,
        liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: quote }] });
  }
  async function origin(shares: bigint, queued: boolean) {
    if (!shares) return;
    const [underlying, lp, [, net]] = await Promise.all([asset(v.origin), read<Address>(v.origin, 'lpTokenAddress'),
      read<readonly [bigint, bigint]>(v.origin, 'previewRedemption', shares, false)]);
    if (!same(underlying, v.usdx) || !same(lp, v.ogUSDx)) throw Error('Unexpected Origin deployment');
    add(queued ? 'Axis Origin · requested withdrawals' : 'Axis Origin · ogUSDx', v.origin, v.usdx, 'USDx', net, 18, unknown,
      [`${units(shares, 18)} ogUSDx at the current standard redemption rate after fees. Final proceeds may change.`], queued ? undefined : lp);
  }
  async function datedClaims() {
    if (!await read<bigint>(v.origin, 'globalLiabilityShares')) return;
    const { timestamp } = await client.getBlock({ blockNumber });
    const contracts = Array.from({ length: 61 }, (_, i) => {
      const date = new Date((Number(timestamp) + (i - 30) * 86400) * 1000);
      return { address: v.origin, abi, functionName: 'getBurnableAmountByReceiver' as const,
        args: [BigInt(date.getUTCFullYear()), BigInt(date.getUTCMonth() + 1), BigInt(date.getUTCDate()), wallet] as const };
    });
    const amounts = await client.multicall({ contracts, blockNumber, allowFailure: false });
    await origin(amounts.reduce((sum, x) => sum + x, 0n), true);
  }
  async function margin(market: Address) {
    const account = await read<readonly bigint[]>(market, 'getAccount', wallet);
    // Exit buckets track the same active margin until maturity. Commitments are funding obligations, not deposits.
    const shares = account[0] + account[2] + account[6];
    if (!shares) return;
    const [wrapper] = await read<readonly Address[]>(market, 'assetConfig');
    const underlying = await asset(wrapper);
    if (![v.usdc, v.usdt].some(a => same(a, underlying))) throw Error('Unknown margin asset');
    const decimals = await read<number>(wrapper, 'decimals');
    const symbol = same(underlying, v.usdc) ? 'USDC' : 'USDT';
    add(`LCC margin · ${symbol}`, market, underlying, symbol, await convert(wrapper, shares), 6, unknown,
      [`Static aToken shares · active ${units(account[0], decimals)}, pending ${units(account[2], decimals)}, claimable ${units(account[6], decimals)}. Capital calls can reduce available margin.`]);
  }
  if (id === 're-protocol') {
    await check('reUSD', async () => {
      const shares = await balance(v.reUSD);
      if (!shares) return;
      if (!same(await read<Address>(v.re, 'shareToken'), v.reUSD)) throw Error('Unexpected Re shares');
      add('Insurance Capital Layer · reUSD', v.re, v.reUSD, 'reUSD', shares, 18, intrinsic,
        ['Wallet shares only. Historical deposits and burned shares do not increase this balance.'], v.reUSD);
    });
  } else if (id === 'axis') {
    await Promise.all([
      check('sUSDx', async () => {
        const [shares, , pending, claimable] = await read<readonly bigint[]>(v.susdx, 'getAccountState', wallet);
        if (!shares && !pending && !claimable) return;
        if (!same(await asset(v.susdx), v.usdx)) throw Error('Unexpected Axis asset');
        if (shares) add('Staked USDx · sUSDx', v.susdx, v.susdx, 'sUSDx', shares, 18, intrinsic, ['Active shares only.'], v.susdx);
        for (const [state, amount] of [['Pending', pending], ['Claimable', claimable]] as const) {
          if (amount) add(`${state} USDx withdrawal`, v.susdx, v.usdx, 'USDx', amount, 18,
            rate(0, 'Shares burned on request.'), ['Fixed USDx amount reported by the redemption queue.']);
        }
      }),
      check('ogUSDx', async () => origin(await balance(v.ogUSDx), false)),
      check('Axis Origin withdrawals', datedClaims),
    ]);
  } else {
    await Promise.all([
      check('USD3', async () => {
        const shares = await balance(v.usd3);
        if (!shares) return;
        if (!same(await asset(v.usd3), v.usdc)) throw Error('Unexpected USD3 asset');
        add('USD3 vault', v.usd3, v.usd3, 'USD3', shares, 6, intrinsic, ['Direct USD3 shares only.'], v.usd3);
      }),
      check('sUSD3', async () => {
        const shares = await balance(v.susd3);
        if (!shares) return;
        if (!same(await asset(v.susd3), v.usd3)) throw Error('Unexpected sUSD3 asset');
        add('Staked USD3 · sUSD3', v.susd3, v.usd3, 'USD3', await convert(v.susd3, shares), 6, intrinsic,
          [`${units(shares, 6)} sUSD3 converted to USD3. Only underlying USD3 yield is estimated. Lock and cooldown rules apply.`], v.susd3);
      }),
      check('LCC vault discovery', async () => {
        const markets = await read<readonly Address[]>(v.factory, 'allVaults');
        await Promise.all([...new Set(markets)].map(m => check(`LCC vault ${m}`, () => margin(m))));
      }),
    ]);
  }
  const balanceDiscoveryComplete = warnings.size === 0;
  if (positions.length) {
    // Use the configured redemption assets for a secondary quote when direct prices are absent.
    for (const [share, underlying, decimals] of [[v.usd3, v.usdc, 6], [v.susdx, v.usdx, 18]] as const) {
      if (tokens.has(share)) tokens.set(underlying, { address: underlying, decimals });
    }
    const quotes = await prices(client, 'ethereum', blockNumber, [...tokens.values()]).catch(() => new Map<string, number>());
    try {
      if (tokens.has(v.reUSD) && !quotes.has(v.reUSD)) {
        const feed = configuredTokenRegistry.reUSD.intrinsicOracles?.find(o => o.kind === 'chainlink' && o.network === 'ethereum' && same(o.token, v.reUSD));
        if (feed && feed.decimals !== undefined) {
          const [[round, answer, , updated, answered], snapshot] = await Promise.all([
            read<readonly bigint[]>(feed.address, 'latestRoundData'), client.getBlock({ blockNumber }),
          ]);
          if (answer > 0n && updated > 0n && answered >= round && updated <= snapshot.timestamp && snapshot.timestamp - updated <= 86400n)
            quotes.set(v.reUSD, units(answer, feed.decimals));
        }
      }
      for (const [share, underlying] of [[v.usd3, v.usdc], [v.susdx, v.usdx]] as const) {
        const price = quotes.get(underlying);
        if (tokens.has(share) && !quotes.has(share) && price) {
          const decimals = tokens.get(share)!.decimals;
          quotes.set(share, price * units(await convert(share, 10n ** BigInt(decimals)), decimals));
        }
      }
    } catch { /* Missing quotes are reported below without losing raw balances. */ }
    for (const p of positions) {
      const a = p.assets[0], price = quotes.get(a.address.toLowerCase());
      if (price && Number.isFinite(price) && price > 0) { a.priceUsd = price; p.suppliedUsd = a.supplied * price; }
      else warnings.add(`No USD price for ${a.symbol}. Its value is excluded.`);
    }
  }
  positions.sort((a,b) => (b.suppliedUsd ?? -1) - (a.suppliedUsd ?? -1) || a.id.localeCompare(b.id));
  return { id, ...stableVaults[id], positions, balanceDiscoveryComplete, status: warnings.size ? 'partial' : 'ok',
    message: [...warnings].join(' ') || undefined };
}
