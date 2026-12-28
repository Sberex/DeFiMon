import { formatUnits, zeroAddress, type Address } from 'viem';
import config from '../../config/config.json' with { type: 'json' };
import type { RyskNetwork, RyskPosition, RyskResult, RyskToken } from '../../src/rysk.js';
import { makeClient, type ChainClient } from '../rpc.js';
import { walletPrices } from '../wallet-prices.js';
import { abi } from './abis.js';
import { deployments } from './deployments.js';
import { verify, vault } from './discovery.js';
import { receiptReader } from './receipts.js';
import { entryPriceReader } from './entry-prices.js';
import { rememberOpenings, savedOpenings } from './saved-openings.js';
import { premiumReturn, valueShort } from './valuation.js';

export const supportsRysk = (n: string): n is RyskNetwork =>
  (n === 'ethereum' || n === 'hyperevm') && config.rysk[n];
export function unavailableRysk(
  network: RyskNetwork,
  block = '',
  message = 'Rysk deployment or native discovery unavailable. Holdings are unknown.',
): RyskResult {
  return {
    network,
    chain: network === 'ethereum' ? 'Ethereum' : 'HyperEVM',
    block,
    timestamp: 0,
    status: 'error',
    positions: [],
    warnings: [message],
    unknownVaults: [],
  };
}
export async function readRysk(
  client: ChainClient,
  owner: Address,
  blockNumber: bigint,
  network: RyskNetwork,
  selected?: bigint[],
): Promise<RyskResult> {
  const result = unavailableRysk(network, String(blockNumber));
  const controller = new AbortController();
  const signal = controller.signal;
  const timer = setTimeout(() => controller.abort(), config.rysk.deadlineMs);
  const warn = (s: string) => {
    if (!result.warnings.includes(s)) result.warnings.push(s);
    result.status = 'partial';
  };
  const c = deployments[network].contracts;
  async function run() {
    const [block, , count, saved] = await Promise.all([
      client.getBlock({ blockNumber }),
      verify(client, network, blockNumber),
      client.readContract({
        address: c.Controller,
        abi,
        functionName: 'getAccountVaultCounter',
        args: [owner],
        blockNumber,
      }),
      savedOpenings(owner),
    ]);
    // Saved openings for this owner and network, by vault number.
    const savedByVault = new Map(
      [...saved.values()]
        .filter((o) => o.positionId.startsWith(network + ':' + owner.toLowerCase() + ':'))
        .map((o) => [o.positionId.split(':')[2], o]),
    );
    signal.throwIfAborted();
    const now = Number(block.timestamp);
    Object.assign(result, { timestamp: now, counter: String(count), status: 'ok', warnings: [] });
    const ids =
      selected ??
      Array.from({ length: Math.min(Number(count), config.rysk.maxVaults) }, (_, i) => count - BigInt(i));
    if (!selected && count > BigInt(ids.length)) warn('Vault limit reached. Older positions are unchecked.');
    const entryPrices = entryPriceReader(network, client, signal);
    const backup =
      network === 'ethereum'
        ? makeClient('ethereum', process.env.ETHEREUM_LOGS_RPC_URL || 'https://rpc.mevblocker.io', signal, {
            retryCount: 1,
          })
        : undefined;
    const receipts = receiptReader(client, network, owner, blockNumber, now, backup);
    const tokens = new Map<Address, Promise<RyskToken>>();
    function token(address: Address) {
      if (!tokens.has(address))
        tokens.set(
          address,
          Promise.all([
            client.readContract({ address, abi, functionName: 'decimals', blockNumber }),
            client.readContract({ address, abi, functionName: 'symbol', blockNumber }),
          ]).then(([decimals, symbol]) => ({ address, decimals, symbol, priceUsd: null })),
        );
      return tokens.get(address)!;
    }
    const rows = await Promise.allSettled(ids.map((id) => vault(client, c.Controller, owner, id, blockNumber)));
    signal.throwIfAborted();
    const historyLimit = config.rysk.receiptVaults;
    // A live vault already identifies its series. Only cleared vaults need a
    // historical receipt before their series can be verified.
    const history: Promise<void>[] = [];
    async function discover(row: (typeof rows)[number], i: number) {
      try {
        if (row.status === 'rejected') throw Error();
        const [v, kind, updated] = row.value,
          id = ids[i];
        const cleared = !v.shorts.length && !v.collateral.length && !v.quantities.length && !v.balances.length;
        if (
          kind !== 2n ||
          v.longs.length ||
          v.longAmounts.length ||
          (!cleared && [v.shorts, v.quantities, v.balances, v.collateral].some((a) => a.length !== 1))
        )
          throw Error();
        const known = savedByVault.get(String(id));
        const lookup = async () =>
          (known
            ? await receipts.openingFromTx(known.tx as `0x${string}`, id).catch(() => undefined)
            : undefined) ??
          (i < historyLimit ? await receipts.opening(id, Number(updated)).catch(() => undefined) : undefined);
        const opening = cleared ? await lookup() : undefined;
        signal.throwIfAborted();
        const series = v.shorts[0] ?? opening?.series;
        if (!series || series === zeroAddress) throw Error();
        const [details, decimals] = await Promise.all([
          client.readContract({ address: series, abi, functionName: 'getOtokenDetails', blockNumber }),
          client.readContract({ address: series, abi, functionName: 'decimals', blockNumber }),
        ]);
        const [asset, base, quote, k, end, put, physical] = details;
        if (
          !physical ||
          decimals !== 8 ||
          !k ||
          !end ||
          (!cleared && (asset !== v.collateral[0] || !v.quantities[0] || !v.balances[0]))
        )
          throw Error();
        const [canonical, collateral, underlying, strikeAsset] = await Promise.all([
          client.readContract({
            address: c.OtokenFactory,
            abi,
            functionName: 'getOtoken',
            args: [base, quote, asset, k, end, put, true],
            blockNumber,
          }),
          token(asset),
          token(base),
          token(quote),
        ]);
        if (canonical !== series) throw Error();
        const expiry = Number(end),
          qty = v.quantities[0] ?? 0n,
          locked = v.balances[0] ?? 0n;
        // An empty vault after expiry is settled: the contract holds nothing for it any more. The receipt only adds what
        // was paid out, so a slow or failed receipt search never turns a settled option back into an open one.
        const settled = cleared && now >= expiry;
        const p: RyskPosition = {
          id: [network, owner.toLowerCase(), id, series.toLowerCase()].join(':'),
          owner,
          vault: String(id),
          series,
          put,
          expiry,
          underlying,
          collateral,
          strikeAsset,
          strike: Number(formatUnits(k, 8)),
          strikeRaw: String(k),
          quantity: Number(formatUnits(qty, decimals)),
          quantityRaw: String(qty),
          locked: Number(formatUnits(locked, collateral.decimals)),
          lockedRaw: String(locked),
          state: settled ? 'settled' : cleared ? 'unknown' : now >= expiry ? 'pending' : 'active',
          strikeUsd: null,
          finalUsd: null,
          intrinsicUsd: null,
          grossUsd: settled ? 0 : null,
          liabilityUsd: settled ? 0 : null,
          netUsd: settled ? 0 : null,
          proceeds: [],
        };
        signal.throwIfAborted();
        result.positions.push(p);
        history.push(
          (async () => {
            const open = cleared ? opening : await lookup();
            signal.throwIfAborted();
            if (open?.series === series && open.amount >= qty && open.deposit.asset === asset) {
              p.originalRaw = String(open.amount);
              p.opened = Number(updated);
              if (open.payment?.address.toLowerCase() === quote.toLowerCase()) {
                const amount = open.payment.args.value;
                p.premium = {
                  token: strikeAsset,
                  raw: String(amount),
                  amount: Number(formatUnits(amount, strikeAsset.decimals)),
                  tx: open.tx,
                  block: open.block,
                };
                const at = p.opened;
                const entry = known?.positionId === p.id && known.tx === open.tx.toLowerCase() ? known.entry : undefined;
                const prices = entry
                  ? { usd: entry.premiumUsd / p.premium.amount, capital: entry.capitalUsd / Number(formatUnits(open.deposit.amount, collateral.decimals)), block: entry.block }
                  : await entryPrices(asset, quote, at, BigInt(open.block)).catch(() => undefined);
                const deposit = Number(formatUnits(open.deposit.amount, collateral.decimals));
                // Premium and collateral in the same token need no historical price.
                if (!(prices?.usd && prices.capital) && quote.toLowerCase() === asset.toLowerCase()) {
                  const rates = premiumReturn([{ netUsd: p.premium.amount, capitalUsd: deposit, seconds: expiry - at }]);
                  if (rates) Object.assign(p, { premiumApr: rates.apr, premiumYield: rates.yield });
                }
                if (prices?.usd && prices.capital) {
                  const { usd, capital } = prices;
                  const capitalUsd = deposit * capital,
                    netUsd = p.premium.amount * usd;
                  const rates = premiumReturn([{ netUsd, capitalUsd, seconds: expiry - at }]);
                  if (rates)
                    Object.assign(p, {
                      entryBlock: prices.block,
                      capitalUsd,
                      premiumUsd: netUsd,
                      premiumApr: rates.apr,
                      premiumYield: rates.yield,
                    });
                }
              }
            }
            if (!p.premium) warn('Some opening receipts or premiums could not be verified.');
            if (now >= expiry) {
              const fixing = await client
                .readContract({
                  address: c.Oracle,
                  abi,
                  functionName: 'getExpiryPrice',
                  args: [base, end],
                  blockNumber,
                })
                .catch(() => null);
              if (!fixing) warn('Expiry oracle unavailable.');
              else if (fixing[1] && fixing[0] > 0n) p.finalUsd = Number(formatUnits(fixing[0], 8));
              if (cleared) {
                const evidence =
                  (known?.positionId === p.id && known.settlementTx
                    ? await receipts.settlementFromTx(known.settlementTx as `0x${string}`, p).catch(() => undefined)
                    : undefined) ?? (await receipts.settlement(p).catch(() => undefined));
                if (evidence) Object.assign(p, evidence);
                else warn('The payout of a settled option could not be verified this time.');
              }
            }
            if (p.state === 'unknown')
              warn('A vault was emptied before its option expired. Its outcome is unresolved.');
          })().catch(() => warn('Rysk payment history is incomplete.')),
        );
      } catch {
        result.unknownVaults.push(String(ids[i]));
      }
    }
    // Owner rule: net value is the intrinsic outcome (see valueShort); time value is excluded.
    function value(p: RyskPosition) {
      const standard = p.collateral.address === (p.put ? p.strikeAsset : p.underlying).address;
      const v = valueShort(
        p.put,
        p.quantity,
        p.locked,
        p.collateral.priceUsd,
        p.underlying.priceUsd,
        p.strikeUsd,
        p.strikeAsset.priceUsd,
        p.state === 'pending' && p.finalUsd !== null ? p.finalUsd : p.underlying.priceUsd,
      );
      Object.assign(p, v, standard ? {} : { intrinsicUsd: null, liabilityUsd: null, netUsd: null, exercised: null });
      if (!standard) warn('Some options use non-standard collateral and have no net value.');
      else if (p.netUsd === null) warn('Some option prices are unavailable, so their net value is unknown.');
    }
    const closed: number[] = [];
    await Promise.all(
      rows.map((row, i) => {
        if (row.status === 'fulfilled' && !row.value[0].shorts.length) {
          closed.push(i);
          return;
        }
        return discover(row, i);
      }),
    );
    signal.throwIfAborted();
    const closedReads = closed.map((i) => discover(rows[i], i));
    const live = result.positions.filter((p) => p.state === 'active' || p.state === 'pending');
    if (live.length) {
      const assets = [...new Set(live.flatMap((p) => [p.underlying, p.collateral, p.strikeAsset]))];
      const prices = await walletPrices(
        client,
        network,
        blockNumber,
        assets.map((t) => ({ address: t.address as Address, decimals: t.decimals })),
      ).catch(() => new Map<string, number>());
      signal.throwIfAborted();
      for (const t of assets) t.priceUsd = prices.get(t.address.toLowerCase()) ?? null;
      if (assets.some((t) => t.priceUsd === null))
        warn('Some underlying, collateral or strike prices are unavailable.');
      for (const p of live) {
        p.strikeUsd = p.strikeAsset.priceUsd === null ? null : p.strike * p.strikeAsset.priceUsd;
        value(p);
      }
    }
    await Promise.all(closedReads);
    await Promise.all(history);
    rememberOpenings(
      owner,
      result.positions.flatMap((p) =>
        p.premium && p.opened
          ? [
              {
                positionId: p.id,
                tx: p.premium.tx.toLowerCase(),
                block: p.premium.block,
                opened: p.opened,
                ...(p.settlementTx ? { settlementTx: p.settlementTx.toLowerCase() } : {}),
                ...(p.entryBlock && p.capitalUsd && p.premiumUsd
                  ? { entry: { block: p.entryBlock, capitalUsd: p.capitalUsd, premiumUsd: p.premiumUsd } }
                  : {}),
              },
            ]
          : [],
      ),
    );
    // Expired positions with a posted final price are re-valued against that price.
    for (const p of live) if (p.state === 'pending' && p.finalUsd !== null && p.strikeUsd !== null) value(p);
    result.positions.sort((a, b) => a.expiry - b.expiry || a.id.localeCompare(b.id));
    if (result.unknownVaults.length)
      warn('Some vaults could not be verified. Complex or older positions may be missing.');
    return result;
  }
  const timeout = new Promise<RyskResult>((resolve) =>
    signal.addEventListener(
      'abort',
      () => {
        warn(
          result.positions.length
            ? 'Rysk check timed out. Verified positions are shown. Some prices, payments or vaults may be missing.'
            : 'Rysk check timed out. Holdings are unknown.',
        );
        resolve(structuredClone(result));
      },
      { once: true },
    ),
  );
  return Promise.race([run().catch(() => unavailableRysk(network, String(blockNumber))), timeout]).finally(() =>
    clearTimeout(timer),
  );
}
