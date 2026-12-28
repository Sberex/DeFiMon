import type { ChainName, Position } from './types';
import { portfolioNetwork, networkExplorers as explorers } from './networks';
const contract = (value: string | undefined): value is string => /^0x[0-9a-f]{40}$/i.test(value ?? '');
/** Lenders with Compound v2's code: where a wallet looks after its account. */
const marketsPage: Record<string, string> = { venus: 'https://app.venus.io/', benqi: 'https://app.benqi.fi/markets', 'compound-v2': 'https://app.compound.finance/?market=v2', flux: 'https://fluxfinance.com/', moonwell: 'https://moonwell.fi/' };
export function positionLinks(protocol: string, chain: ChainName, position: Position) {
  const network = portfolioNetwork(chain);
  if (protocol === 'lido-lend' && chain === 'Ethereum' && contract(position.marketAddress)) return [{label: position.depositOnly ? 'Lido Lend vault' : 'Lido Lend market',address:position.marketAddress,url:'https://lend.lido.fi/markets/eth'}];
  if (protocol === 'aave-v3' && chain === 'Ethereum' && position.id === 'aave-horizon-main' && contract(position.marketAddress)) {
    return [{ label: 'Market contract', address: position.marketAddress, url: 'https://app.aave.com/?marketName=proto_horizon_v3' }];
  }
  if (protocol === 'midnight' && contract(position.marketAddress)) return [{ label: 'Midnight contract', address: position.marketAddress, url: 'https://app.morpho.org/portfolio' }];
  if (protocol === 'cooler' && contract(position.marketAddress)) return [{ label: 'Loan contract', address: position.marketAddress, url: 'https://app.olympusdao.finance/#/cooler/borrow' }];
  if (protocol === 'dolomite' && contract(position.marketAddress)) return [{ label: 'Dolomite’s contract', address: position.marketAddress, url: position.debtUsd === 0 ? 'https://app.dolomite.io/balances' : 'https://app.dolomite.io/borrow' }];
  if (protocol === 'curvance' && contract(position.marketAddress)) return [{ label: 'Market contract', address: position.marketAddress, url: 'https://app.curvance.com/portfolio' }];
  if (protocol === 'hyperlend' && contract(position.marketAddress)) {
    const loop = position.id.match(/^hyperlend-loop-(0x[0-9a-f]{40})$/i)?.[1];
    return [loop ? { label: 'HyperLoop contract', address: loop, url: 'https://app.hyperlend.finance/hyperloop' } : { label: 'Market contract', address: position.marketAddress, url: 'https://app.hyperlend.finance/dashboard' }];
  }
  const markets = marketsPage[protocol];
  if (markets && contract(position.marketAddress)) return [{ label: 'Controller contract', address: position.marketAddress, url: markets }];
  if (protocol === 'curve-llamalend') {
    const controller = position.id.match(/^curve-(?:loan|vault)-(0x[0-9a-f]{40})$/i)?.[1];
    if (!controller || !contract(position.marketAddress)) return [];
    const url = `https://www.curve.finance/lend/${network}/markets/${controller}`;
    return position.depositOnly ? [{ label: 'Vault contract', address: position.marketAddress, url: `${url}/vault` }, { label: 'Market controller', address: controller, url }] : [{ label: 'Market controller', address: controller, url }];
  }
  if (protocol === 'ethena' && chain === 'Ethereum' && contract(position.marketAddress)) return [{ label: 'Manage / withdraw on Ethena', address: position.marketAddress, url: 'https://app.ethena.fi/overview' }];
  if (protocol === 'sky' && contract(position.marketAddress)) return [{ label: 'Sky earn contract', address: position.marketAddress, url: 'https://app.sky.money/earn' }];
  if (protocol === 'lista') {
    const vault = !!position.vault || position.id.startsWith('lista-vault-');
    const address = position.vault?.address ?? position.id.match(/0x[0-9a-f]{64}|0x[0-9a-f]{40}/i)?.[0];
    return address ? [{ label: vault ? 'Vault contract' : 'Market ID', address, url: `https://lista.org/lending/${vault ? 'vault' : 'market'}/${network}/${address}` }] : [];
  }
  if (['morpho', 'spark'].includes(protocol) && /^morpho-market-0x[0-9a-f]{64}$/i.test(position.id)) {
    const address = position.id.slice('morpho-market-'.length);
    return [{ label: 'Market ID', address, url: protocol === 'spark' ? `https://app.spark.finance/isolated-markets/${network}/${address}` : `https://app.morpho.org/${network}/market/${address}` }];
  }
  const address = position.vault?.address ?? position.marketAddress
    ?? (protocol === 'compound' ? position.id : protocol === 'fluid' && position.id.startsWith('fluid-lending-') ? position.id.slice('fluid-lending-'.length) : undefined);
  if (!contract(address)) return [];
  const url = (value: string) => protocol === 'spark' ? (position.depositOnly ? 'https://app.spark.finance/savings' : 'https://app.spark.finance/borrow') : protocol === 'euler' ? `https://app.euler.finance/vault/${value}?network=${network}`
    : protocol === 'morpho' ? `https://app.morpho.org/${network}/vault/${value}` : `${explorers[chain]}/address/${value}`;
  const result = [{ label: position.vault || position.depositOnly || protocol === 'euler' ? 'Vault contract' : 'Market contract', address, url: url(address) }];
  if (protocol === 'euler') {
    const seen = new Set([address.toLowerCase()]);
    for (const receipt of position.receiptTokens ?? []) {
      if (contract(receipt) && !seen.has(receipt.toLowerCase())) {
        seen.add(receipt.toLowerCase());
        result.push({ label: 'Collateral / deposit vault', address: receipt, url: url(receipt) });
      }
    }
  }
  return result;
}
