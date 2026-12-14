import { formatUnits, parseAbi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../src/types.js';
import type { WithdrawableAsset, WithdrawableRequest, WithdrawableResult } from '../src/withdrawable.js';
import { makeClient, type ChainClient } from './rpc.js';
import { networks } from './networks.js';
import { accruedMorphoMarket } from './morpho-rates.js';
import { tokenMetadata, minimum } from './market-liquidity.js';
import { listaDeployments } from './deployments/lista.js';
import { AAVE_HORIZON } from './deployments/aave-horizon.js';
import { SPARK_LEND } from './deployments/spark.js';
import { aaveV4Deployment } from './deployments/aave-v4.js';
import { readCompound } from './adapters/compound.js';
import { readEuler } from './adapters/euler.js';
import { readAaveV4 } from './adapters/aave-v4.js';
import { createEulerReader } from './euler.js';
import { createCurveReader } from './curve-llamalend.js';

const abi = parseAbi([
  'function getPool() view returns(address)', 'function getPoolDataProvider() view returns(address)',
  'function getReserveTokensAddresses(address) view returns(address,address,address)',
  'function getConfiguration(address) view returns((uint256 data))',
  'function getVirtualUnderlyingBalance(address) view returns(uint128)',
  'function balanceOf(address) view returns(uint256)', 'function asset() view returns(address)',
  'function maxWithdraw(address) view returns(uint256)', 'function withdrawQueueLength() view returns(uint256)',
  'function baseToken() view returns(address)', 'function isWithdrawPaused() view returns(bool)',
  'function getAssetLiquidity(uint256) view returns(uint256)',
]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const NOT_LENT = 'Collateral in this market is not lent to borrowers, so market liquidity does not limit withdrawal.';
const HF_NOTE = 'With open debt, withdrawing collateral is also limited by the health factor; this figure does not include that limit.';

/**
 * Reads how much of each supplied asset could leave the market right now.
 * - liquidity: cash the market holds for withdrawals; the wallet can take min(its balance, this amount).
 * - wallet: exact amount the protocol reports this wallet can withdraw (ERC-4626 maxWithdraw or per-reserve minimum).
 * - not-lent: collateral that is never lent out; the whole balance is withdrawable apart from health-factor limits.
 * - unavailable: not verified; never treated as zero.
 */
export function createWithdrawableReader(clientFor: (n: NetworkId) => ChainClient = n => makeClient(n), now = Date.now) {
  return async function read(request: WithdrawableRequest): Promise<WithdrawableResult> {
    const { network, protocol, positionId } = request, wallet = request.address as Address;
    const tokens = request.tokens.map(t => t.toLowerCase());
    const checkedAt = new Date(now()).toISOString();
    const unavailable = (note: string): WithdrawableAsset[] => tokens.map(token => ({ token, status: 'unavailable', amount: null, note }));
    const done = (assets: WithdrawableAsset[], blockNumber: bigint | null): WithdrawableResult => ({ network, protocol, positionId, checkedAt, blockNumber: blockNumber === null ? null : String(blockNumber), assets });
    if (!networks[network].protocolIds.includes(protocol)) return done(unavailable('This protocol has no supported deployment on this network.'), null);
    let block: bigint | null = null;
    try {
      const client = clientFor(network);
      if (await client.getChainId() !== networks[network].id) throw Error('Wrong network');
      block = await client.getBlockNumber();
      const at = block;
      const amount = async (token: Address, raw: bigint) => { const m = await tokenMetadata(client, token, at); return Number(formatUnits(raw, m.decimals)); };
      const each = (fn: (token: Address) => Promise<WithdrawableAsset>) => Promise.all(tokens.map(t => fn(t as Address).catch((): WithdrawableAsset => ({ token: t, status: 'unavailable', amount: null, note: 'Withdrawal liquidity could not be verified for this asset.' }))));

      // Aave v3, Aave Horizon and SparkLend pools: supplied assets (collateral included) are lent out.
      if (protocol === 'aave-v3' && ['aave-main', 'aave-horizon-main'].includes(positionId) || protocol === 'spark' && positionId === 'spark-main') {
        const spark = protocol === 'spark', horizon = positionId === 'aave-horizon-main';
        if ((spark || horizon) && network !== 'ethereum') throw Error('Wrong deployment');
        const provider = horizon ? AAVE_HORIZON.provider : spark ? SPARK_LEND.provider : networks[network].aaveProvider;
        const [data, pool] = await Promise.all(['getPoolDataProvider', 'getPool'].map(functionName => client.readContract({ address: provider, abi, functionName: functionName as 'getPool', blockNumber: at })));
        return done(await each(async token => {
          const [reserve, config] = await Promise.all([
            client.readContract({ address: data, abi, functionName: 'getReserveTokensAddresses', args: [token], blockNumber: at }),
            client.readContract({ address: pool, abi, functionName: 'getConfiguration', args: [token], blockNumber: at }),
          ]);
          if ((config.data & (1n << 60n)) !== 0n) return { token, status: 'liquidity', amount: 0, note: 'This reserve is paused; withdrawals are blocked until it is unpaused.' };
          let cash = await client.readContract({ address: token, abi, functionName: 'balanceOf', args: [reserve[0]], blockNumber: at });
          if (!spark) cash = minimum(cash, await client.readContract({ address: pool, abi, functionName: 'getVirtualUnderlyingBalance', args: [token], blockNumber: at }));
          return { token, status: 'liquidity', amount: await amount(token, cash), note: 'Unborrowed cash held by this reserve. Suppliers can withdraw up to this amount in total right now.' };
        }), block);
      }

      // Morpho Blue, Spark isolated and Lista Moolah direct markets.
      const direct = positionId.match(/^(?:morpho|lista)-market-(0x[\da-f]{64})$/i);
      if (direct && ['morpho', 'spark', 'lista'].includes(protocol)) {
        const core = protocol === 'lista' ? listaDeployments[network]?.core : networks[network].morphoBlue;
        if (!core) throw Error('Unsupported core');
        const { params, state } = await accruedMorphoMarket(client, core, direct[1] as Hex, at);
        const free = state.totalSupplyAssets > state.totalBorrowAssets ? state.totalSupplyAssets - state.totalBorrowAssets : 0n;
        return done(await each(async token => same(token, params.loanToken)
          ? { token, status: 'liquidity', amount: await amount(token, free), note: 'Supplied loan assets minus borrowed loan assets in this isolated market.' }
          : same(token, params.collateralToken) ? { token, status: 'not-lent', amount: null, note: NOT_LENT } : { token, status: 'unavailable', amount: null, note: 'This asset is not part of the market.' }), block);
      }

      // ERC-4626 deposits whose contract reports the wallet's own withdrawable amount.
      const vault = positionId.match(/^(?:morpho|lista)-vault-(0x[\da-f]{40})$/i) ?? (protocol === 'spark' ? positionId.match(/^spark-vault-(0x[\da-f]{40})$/i) : null) ?? (protocol === 'fluid' ? positionId.match(/^fluid-lending-(0x[\da-f]{40})$/i) : null) ?? (protocol === 'sky' ? positionId.match(/^sky-(0x[\da-f]{40})$/i) : null);
      const curveVault = protocol === 'curve-llamalend' ? positionId.match(/^curve-vault-(0x[\da-f]{40})$/i) : null;
      if (vault || curveVault) {
        let address = (vault?.[1] ?? '') as Address;
        if (curveVault) {
          const catalog = await createCurveReader(client, network, at).catalog(), market = catalog.markets.find(m => same(m.controller, curveVault[1]));
          if (!market) throw Error('Unknown Curve market'); address = market.vault;
        }
        if (/^(?:morpho|lista)-vault-/.test(positionId)) {
          const v1 = await client.readContract({ address, abi, functionName: 'withdrawQueueLength', blockNumber: at }).then(() => true, () => false);
          if (!v1) return done(unavailable('Morpho Vault V2 does not report a withdrawable amount on-chain, so it is not shown.'), block);
        }
        const asset = await client.readContract({ address, abi, functionName: 'asset', blockNumber: at });
        const raw = await client.readContract({ address, abi, functionName: 'maxWithdraw', args: [wallet], blockNumber: at });
        const value = await amount(asset, raw);
        return done(tokens.map(token => same(token, asset) ? { token, status: 'wallet', amount: value, note: 'Amount this vault reports you can withdraw now, limited by its idle cash and the liquidity of the markets it lends to.' } : { token, status: 'unavailable', amount: null, note: 'This asset is not the vault asset.' }), block);
      }

      if (protocol === 'curve-llamalend' && /^curve-loan-0x[\da-f]{40}$/i.test(positionId))
        return done(tokens.map(token => ({ token, status: 'not-lent', amount: null, note: `Loan collateral sits in Curve's LLAMMA bands and is not lent out. ${HF_NOTE}` })), block);

      if (protocol === 'compound') {
        const result = await readCompound(client, wallet, at, network), p = result.positions.find(p => same(p.id, positionId));
        if (!p) throw Error('Position not found');
        const market = (p.marketAddress ?? p.id) as Address;
        const [base, paused] = await Promise.all([client.readContract({ address: market, abi, functionName: 'baseToken', blockNumber: at }), client.readContract({ address: market, abi, functionName: 'isWithdrawPaused', blockNumber: at })]);
        return done(await each(async token => {
          if (paused) return { token, status: 'liquidity', amount: 0, note: 'Withdrawals are paused in this Comet market.' };
          if (!same(token, base)) return { token, status: 'not-lent', amount: null, note: NOT_LENT };
          const cash = await client.readContract({ address: base, abi, functionName: 'balanceOf', args: [market], blockNumber: at });
          return { token, status: 'liquidity', amount: await amount(base, cash), note: 'Base-asset cash held by this Comet market.' };
        }), block);
      }

      if (protocol === 'euler') {
        const result = await readEuler(client, wallet, at, network), p = result.positions.find(p => same(p.id, positionId));
        if (!p?.receiptTokens?.length) throw Error('Position not found');
        const reader = createEulerReader(client, network, at);
        const vaults = await Promise.all(p.receiptTokens.map(async v => ({ address: v as Address, info: await reader.vault(v as Address), rates: await reader.interest(v as Address) })));
        return done(await each(async token => {
          const v = vaults.find(v => same(v.info.asset, token));
          if (!v || v.rates.cash === null) return { token, status: 'unavailable', amount: null, note: 'Vault cash could not be verified.' };
          return { token, status: 'liquidity', amount: Number(formatUnits(v.rates.cash, v.info.decimals)), note: 'Cash held by this Euler vault and available for withdrawals.' };
        }), block);
      }

      if (protocol === 'aave-v4' && networks[network].protocolIds.includes('aave-v4')) {
        const deployment = aaveV4Deployment(network), market = positionId.replace(/^aave-v4-/, '');
        const p = (await readAaveV4(client, wallet, at, { spokes: deployment.spokes.filter(s => same(s.address, market)), tokenizations: deployment.tokenizations.filter(s => same(s.address, market)) })).positions.find(p => same(p.id, positionId));
        if (!p) throw Error('Position not found');
        return done(await each(async token => {
          const a = p.assets.find(a => same(a.address, token));
          const reserves = (a?.v4Reserves ?? []).filter(r => r.supplied > 0);
          if (!a || !reserves.length) return { token, status: 'unavailable', amount: null, note: 'No supplied Hub reserve was found for this asset.' };
          const decimals = (await tokenMetadata(client, token, at)).decimals;
          let total = 0;
          for (const r of reserves) {
            const cash = await client.readContract({ address: r.hub as Address, abi, functionName: 'getAssetLiquidity', args: [BigInt(r.assetId)], blockNumber: at });
            total += Math.min(r.supplied, Number(formatUnits(cash, decimals)));
          }
          return { token, status: 'wallet', amount: total, note: 'Your supplied amount in each Hub reserve, limited by that Hub’s available liquidity.' };
        }), block);
      }

      return done(unavailable('Withdrawal liquidity is not read for this position type yet.'), block);
    } catch {
      return done(unavailable('Withdrawal liquidity could not be verified right now. Try again shortly.'), block);
    }
  };
}
export const readWithdrawable = createWithdrawableReader();
