import {
  aaveV4SpokeAbi as spoke,
  aaveV4TokenAbi as token,
} from './abis/aave-v4.js';
import { aaveV4Deployment } from './deployments/aave-v4.js';
import { v4Liquidity } from './market-liquidity.js';
import { readV4HubRates } from './aave-v4-rates.js';
import { v4LoanRate } from './loan-rate-models.js';
import { marketTerms } from './deposit-rate.js';
import { asksDeposit, rateFacts } from './rate-facts.js';
import { v4Room, withRoom, type Room } from './supply-room.js';
import {
  matchesSupply,
  matchesBorrow,
  marketPair,
  limited,
  option,
  type Reader,
} from './market-readers.js';
export const readV4Markets: Reader = async (
  client,
  network,
  block,
  targets,
  warn,
) => {
  const deployment = aaveV4Deployment(network);
  const hubs = new Map<string, ReturnType<typeof readV4HubRates>>();
  const liquidities = new Map<string, ReturnType<typeof v4Liquidity>>();
  const models = new Map<string, ReturnType<typeof v4LoanRate>>();
  const rates = (reserve: {
    hub: `0x${string}`;
    assetId: number;
    underlying: `0x${string}`;
  }) => {
    const key = `${reserve.hub}:${reserve.assetId}`;
    if (!hubs.has(key))
      hubs.set(
        key,
        readV4HubRates(
          client,
          reserve.hub,
          BigInt(reserve.assetId),
          reserve.underlying,
          block,
        ),
      );
    return hubs.get(key)!;
  };
  const rooms = new Map<string, Promise<Room>>();
  const roomOf = (hub: `0x${string}`, assetId: number, spokeAddress: `0x${string}`, decimals: number) => {
    const key = `${spokeAddress}:${hub}:${assetId}`;
    if (!rooms.has(key)) rooms.set(key, v4Room(client, hub, BigInt(assetId), spokeAddress, decimals, block));
    return rooms.get(key)!;
  };
  const modelOf = (hub: `0x${string}`, assetId: number, { pool, baseApr }: NonNullable<Awaited<ReturnType<typeof readV4HubRates>>>) => {
    const key = `${hub}:${assetId}`;
    if (!models.has(key)) models.set(key, v4LoanRate(client, network, hub, assetId, pool, baseApr, block));
    return models.get(key)!;
  };
  const markets = await limited(
    [...deployment.spokes],
    async (market) => {
      const count = await client.readContract({
        address: market.address,
        abi: spoke,
        functionName: 'getReserveCount',
        blockNumber: block,
      });
      if (count > 1000n) throw new Error('Unexpected count');
      const reserves = await limited(
        Array.from({ length: Number(count) }, (_, i) => BigInt(i)),
        async (id) => {
          const reserve = await client.readContract({
            address: market.address,
            abi: spoke,
            functionName: 'getReserve',
            args: [id],
            blockNumber: block,
          });
          return { id, ...reserve };
        },
        warn,
      );
      const options = [];
      for (const target of targets) {
        for (const supply of reserves.filter(
          (r) =>
            matchesSupply(target, r.underlying.toLowerCase()) &&
            (r.flags & 3) === 0,
        )) {
          const sr = await rates(supply);
          if (sr?.supplyRate.apr == null) {
            warn('Some Aave v4 rates are unavailable.');
            continue;
          }
          if (!target.borrowed) {
            options.push({
              ...option(
                marketPair(target, supply.underlying),
                'Aave v4',
                network,
                block,
                market.address,
                `${market.label} · reserve ${supply.assetId}@${supply.hub.slice(0, 8)}`,
                sr.supplyRate.apr,
                null,
                null,
              ),
              route: `${supply.hub.toLowerCase()}/${supply.assetId}`,
              ...withRoom(target.discovery ? undefined : await roomOf(supply.hub, supply.assetId, market.address, supply.decimals)),
              ...rateFacts(target, { kind: 'aave-v4-lent', hub: supply.hub, assetId: BigInt(supply.assetId) }, asksDeposit([target], () => true) ? marketTerms(await modelOf(supply.hub, supply.assetId, sr)) : null),
            });
            continue;
          }
          const config = await client.readContract({
            address: market.address,
            abi: spoke,
            functionName: 'getDynamicReserveConfig',
            args: [supply.id, supply.dynamicConfigKey],
            blockNumber: block,
          });
          if (config.collateralFactor === 0) continue;
          for (const borrow of reserves.filter(
            (r) =>
              matchesBorrow(target, r.underlying.toLowerCase()) &&
              (r.flags & 3) === 0 &&
              (r.flags & 4) !== 0,
          )) {
            const br = await rates(borrow);
            if (!br) {
              warn('Some Aave v4 rates are unavailable.');
              continue;
            }
            const liquidityKey = `${market.address}:${borrow.hub}:${borrow.assetId}`;
            if (!liquidities.has(liquidityKey))
              liquidities.set(
                liquidityKey,
                v4Liquidity(
                  client,
                  borrow.hub,
                  BigInt(borrow.assetId),
                  market.address,
                  borrow.underlying,
                  block,
                ),
              );
            const [liquidity, model, room] = await Promise.all([
              liquidities.get(liquidityKey)!,
              modelOf(borrow.hub, borrow.assetId, br),
              target.discovery ? undefined : roomOf(supply.hub, supply.assetId, market.address, supply.decimals),
            ]);
            const factor = 1 + supply.collateralRisk / 10000;
            options.push({
              ...option(
                marketPair(target, supply.underlying, borrow.underlying),
                'Aave v4',
                network,
                block,
                market.address,
                `${market.label} · reserves ${supply.assetId}/${borrow.assetId}`,
                sr.supplyRate.apr,
                br.baseApr * factor,
                config.collateralFactor / 10000,
                'Estimated new-loan APR for this single collateral, including its current risk premium. A multi-collateral loan can have a different premium. Available liquidity is not a transaction quote.',
              ),
              liquidity,
              ...withRoom(room),
              loanRate: model && { ...model, today: br.baseApr * factor, factor },
              route: `${supply.hub.toLowerCase()}/${supply.assetId}:${borrow.hub.toLowerCase()}/${borrow.assetId}`,
              ...rateFacts(target, { kind: 'aave-v4', hub: borrow.hub, assetId: BigInt(borrow.assetId), factor }),
            });
          }
        }
      }
      return options;
    },
    warn,
  );
  const deposits = targets.filter((t) => !t.borrowed);
  const tokenized = deposits.length
    ? await limited(
        [...deployment.tokenizations],
        async (market) => {
          const asset = await client.readContract({
            address: market.address,
            abi: token,
            functionName: 'asset',
            blockNumber: block,
          });
          const relevant = deposits.filter((t) =>
            matchesSupply(t, asset.toLowerCase()),
          );
          if (!relevant.length) return [];
          const [hub, assetId] = await Promise.all([
            client.readContract({
              address: market.address,
              abi: token,
              functionName: 'hub',
              blockNumber: block,
            }),
            client.readContract({
              address: market.address,
              abi: token,
              functionName: 'assetId',
              blockNumber: block,
            }),
          ]);
          const rate = await readV4HubRates(client, hub, assetId, asset, block);
          if (rate?.supplyRate.apr == null) {
            warn('Some tokenized deposit rates are unavailable.');
            return [];
          }
          const room = relevant.some((t) => !t.discovery) ? await roomOf(hub, Number(assetId), market.address, rate.pool.decimals) : undefined;
          const terms = asksDeposit(relevant, () => true) ? marketTerms(await modelOf(hub, Number(assetId), rate)) : null;
          return relevant.map((t) => ({
            ...option(
              marketPair(t, asset),
              'Aave v4',
              network,
              block,
              market.address,
              `${market.label} tokenized deposit`,
              rate.supplyRate.apr!,
              null,
              null,
            ),
            ...withRoom(t.discovery ? undefined : room),
            ...rateFacts(t, { kind: 'shares', vault: market.address }, terms),
          }));
        },
        warn,
      )
    : [];
  return [...markets.flat(), ...tokenized.flat()];
};
