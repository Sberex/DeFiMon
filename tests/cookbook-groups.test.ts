import { expect, it } from 'vitest';
import { cookbookPositionGroups, cookbookPositions, emptyCookbook, updateCookbook } from '../src/cookbook';
import { snapshot } from './fixtures/cookbook';
import type { ChainName } from '../src/types';
function entry(apr: number, id: string, chain: ChainName = 'Ethereum') {
  const portfolio = snapshot(apr);
  portfolio.chain = chain;
  portfolio.protocols[0].positions[0].id = id;
  const result = cookbookPositions(updateCookbook(emptyCookbook(), portfolio))[0];
  result.position.assets[0].symbol = 'PT-USD3-17DEC2026';
  return result;
}
it('groups supply/borrow pairs across protocols and wallets and sorts groups and entries by APR without mutating input', () => {
  const low = entry(.2, 'low'), high = entry(.4, 'high'), other = entry(.3, 'other');
  high.protocolId = 'aave-v4'; high.address = '0x4444444444444444444444444444444444444444';
  other.position.assets[0].address = '0x5555555555555555555555555555555555555555';
  other.position.assets[0].symbol = 'PT-USD3-24DEC2026';
  const input = [low, other, high], before = structuredClone(input), groups = cookbookPositionGroups(input);
  expect(groups.map(g => g.label)).toEqual(['PT-USD3-17DEC2026 / USDC', 'PT-USD3-24DEC2026 / USDC']);
  expect(groups[0].entries.map(e => e.position.id)).toEqual(['high', 'low']);
  expect(groups[0].supplies).toMatchObject([{symbol:'PT-USD3-17DEC2026',address:low.position.assets[0].address,chain:'Ethereum'}]);
  expect(groups[0].borrows).toMatchObject([{symbol:'USDC',address:low.position.assets[1].address,chain:'Ethereum'}]);
  expect(groups.flatMap(g => g.entries)).toHaveLength(input.length);
  expect(input).toEqual(before);
});
it('matches configured cross-chain identities and keeps unconfigured same-ticker contracts separate', () => {
  const eth = entry(.2, 'eth'), base = entry(.3, 'base', 'Base');
  eth.position.assets[0].address = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'; eth.position.assets[0].symbol = 'USDC';
  base.position.assets[0].address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'; base.position.assets[0].symbol = 'USDC';
  eth.position.assets[1].address = '0xdac17f958d2ee523a2206206994597c13d831ec7'; eth.position.assets[1].symbol = 'USDT';
  base.position.assets[1].address = '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2'; base.position.assets[1].symbol = 'USDT';
  expect(cookbookPositionGroups([eth, base])).toMatchObject([{label:'USDC / USDT',entries:[base,eth]}]);
  const unknown = entry(.2, 'unknown'), unknownBase = entry(.2, 'unknown-base', 'Base');
  expect(cookbookPositionGroups([unknown, unknownBase])).toHaveLength(2);
});
it('groups complete multi-asset sets independently of row order, ignores zero balances and distinguishes the borrow asset', () => {
  const a = entry(.3, 'a'), b = entry(.2, 'b'), c = entry(.25, 'c');
  const extra = {...a.position.assets[0], address:'0x7777777777777777777777777777777777777777',symbol:'sUSD'};
  a.position.assets.push(extra,{...extra,address:'0x8888888888888888888888888888888888888888',symbol:'unused',supplied:0,borrowed:0});
  b.position.assets.unshift(extra); b.position.assets.reverse();
  c.position.assets[1].address = '0x9999999999999999999999999999999999999999';c.position.assets[1].symbol='DAI';
  const groups = cookbookPositionGroups([a,b,c]);
  expect(groups).toHaveLength(2);expect(groups[0].entries.map(x=>x.position.id)).toEqual(['a','b']);
  expect(groups[0].label).toBe('PT-USD3-17DEC2026 + sUSD / USDC');
  expect(groups[1].label).toBe('PT-USD3-17DEC2026 / DAI');
  expect(cookbookPositionGroups([])).toEqual([]);
});

it('keeps the same collateral/debt strategy together when one position also has an ordinary deposit',()=>{
 const plain=entry(.2,'plain'),deposit=entry(.3,'deposit');
 deposit.position.assets.push({...deposit.position.assets[1],supplied:25,borrowed:0,collateral:false});
 expect(cookbookPositionGroups([plain,deposit])).toMatchObject([{label:'PT-USD3-17DEC2026 / USDC',entries:[deposit,plain]}]);
 plain.position.assets[0].collateral=false;
 expect(cookbookPositionGroups([plain])[0].label).toBe('PT-USD3-17DEC2026 / USDC');
});
