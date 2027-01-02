import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWalletHistoryStore } from '../server/wallet-history-store.js';
import { expect, test, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { WalletNameError } from '../server/ens.js';
import { emptyCookbook, type CookbookFile, type CookbookPosition } from '../src/cookbook.js';
import { networkNames, networkOrder } from '../src/networks.js';
import { applyPeggedRisk, riskLevel } from '../server/risk.js';
import { riskLevelBands } from '../src/app-config.js';
import { counted, limits, overview } from '../server/chatgpt/plugin.js';
import { bestPositions, positionDetails } from '../server/chatgpt/positions.js';
import { PRIVATE_HISTORY, simpleView } from '../server/chatgpt/simple-view.js';
import { dangers, past, places, whatIfs } from '../src/simple-view.js';
import { lossSummary } from '../src/losses.js';
import { WALLET_MONTHS_VERSION } from '../src/wallet-months.js';
import { statementTotals } from '../src/manifest.js';
import { exitCoins, exitSummary, readExit, type ExitReading } from '../src/exits.js';
import { checkSource } from '../server/chatgpt/check-source.js';
import { testScriptHeaders } from '../scripts/test-script-headers.js';
import type { NetworkId, Portfolio, Position, MerklRewards } from '../src/types.js';

const address = '0x5cA1ab1e0000000000000000000000000000beef';
const updatedAt = '2026-01-01T00:00:00Z';

function pair(healthFactor: number, mixed = false): Position {
  const base = { priceUsd: 1, liquidationThreshold: null, liquidationPriceUsd: null };
  return {
    id:'test', label: mixed ? 'WETH / USDC' : 'sUSDe / USDC', suppliedUsd:120, debtUsd:80,
    healthFactor, risk:riskLevel(80, healthFactor), notes:[],
    assets: [
      { ...base, supplied:120, borrowed:0, collateral:true, symbol:mixed ? 'WETH' : 'sUSDe',
        address:mixed ? '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' : '0x9d39a5de30e57443bff2a8307a4256c8797a3497' },
      { ...base, supplied:0, borrowed:80, collateral:false, symbol:'USDC', address:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
    ],
  };
}

test('MCP preserves the dashboard classification at full precision across the risk bands', () => {
  const { pegged, ether } = riskLevelBands;
  function check(position: Position) {
    return overview({ address, updatedAt, chain:'Ethereum', blockNumber:'1',
      protocols:[{id:'morpho',name:'Morpho',coverage:'',status:'ok',positions:[applyPeggedRisk(position,'ethereum')]}]
    }, {address,updatedAt,status:'ok',networks:[]}).positions[0];
  }
  expect(check(pair(1.05))).toMatchObject({
    riskLabel:'Lower risk',risk:'lower',pegFamily:'USD',riskBands:'pegged',
    riskThresholds:{liquidatableAtOrBelow:1, ...riskLevelBands.pegged},
    suppliedAssets:[{symbol:'sUSDe',collateral:true}],borrowedAssets:[{symbol:'USDC'}],
  });
  expect(check(pair(1.05,true))).toMatchObject({
    riskLabel:'High risk',pegFamily:null,riskBands:'ether',riskThresholds:riskLevelBands.ether,
  });
  // Interest or past prices can make a label stricter. The thresholds then are those of this loan, with the reason beside them.
  expect(check({ ...pair(1.35,true), risk:'high', riskOutlook:{ raisedFrom:'lower', interestDays:900.7, limits:{highBelow:1.4,watchBelow:1.7}, past:{share:0.163,weeks:724,limits:{highBelow:1.4,watchBelow:1.7}} } })).toMatchObject({
    riskLabel:'High risk', riskThresholds:{highBelow:1.4,watchBelow:1.7}, interestAloneClosesInDays:900, pastWeeksThatWouldHaveClosedItPercent:16.3,
    whyRiskLabelIsStricter:'In 16% of the weeks of the last two years, prices moved so far that this loan would have been closed.',
  });
  expect(check(pair(1.05,true))).not.toHaveProperty('whyRiskLabelIsStricter');
  expect([1,pegged.highBelow-1e-5,pegged.highBelow,pegged.watchBelow-1e-5,pegged.watchBelow].map(hf=>check(pair(hf)).risk))
    .toEqual(['liquidatable','high','watch','watch','lower']);
  expect([ether.highBelow-1e-5,ether.highBelow,ether.watchBelow-1e-5,ether.watchBelow].map(hf=>check(pair(hf,true)).risk))
    .toEqual(['high','watch','watch','lower']);
  expect(check({...pair(1.05),healthFactor:null,risk:'unknown'})).toMatchObject({
    riskLabel:'Risk unavailable',riskBands:null,riskThresholds:null,pegFamily:null,
  });
});

test('each position carries its own rates, monthly income and distance to liquidation', () => {
  const [position] = bigWallet().protocols[0].positions;
  const [usd3Asset, usdc] = position.assets;
  const full: Position = { ...position, liquidationQuote:{ current:1, threshold:2/3, unit:'USDC per USD3' }, assets:[
    { ...usd3Asset, liquidationPriceUsd:2/3, intrinsicSupplyRate:{apr:0.02,note:'',source:{chain:'Ethereum',oracle:address}} }, usdc ] };
  const seen = overview({ ...bigWallet(), protocols:[{ ...bigWallet().protocols[0], positions:[full] }] }, rewardsOk).positions[0];
  // 100,000 × 12% ÷ 12 − 60,000 × 5% ÷ 12 = 750 a month on 40,000.
  expect(seen).toMatchObject({ netValueUsd:40_000, monthlyEarnedUsd:1_000, monthlyPaidUsd:250, monthlyNplUsd:750, aprPercent:22.5,
    healthFactor:1.5, fallToLiquidationPercent:33.333333, liquidationRatio:{ current:1, liquidatesAt:0.66666667, unit:'USDC per USD3' },
    suppliedAssets:[{ symbol:'USD3', valueUsd:100_000, supplyAprPercent:12, priceUsd:1, liquidationPriceUsd:0.66666667 }],
    borrowedAssets:[{ symbol:'USDC', valueUsd:60_000, borrowAprPercent:5, priceUsd:1 }] });
  // A missing rate, price or value stays unknown and never becomes zero.
  const { supplyRate:_, ...noRate } = usd3Asset;
  expect(positionDetails({ ...position, assets:[noRate, usdc] })).toMatchObject({ aprPercent:null, monthlyEarnedUsd:null, monthlyPaidUsd:250, monthlyNplUsd:null,
    suppliedAssets:[{ supplyAprPercent:null, liquidationPriceUsd:null }] });
  expect(positionDetails({ ...position, suppliedUsd:null, assets:[{ ...usd3Asset, priceUsd:null }, usdc] })).toMatchObject({ netValueUsd:null, aprPercent:null, monthlyNplUsd:null,
    suppliedAssets:[{ valueUsd:null, priceUsd:null, supplyAprPercent:10 }] });
  // A deposit that the borrowers can't pay back says what is owed on paper, and counts only what comes back.
  const failed = positionDetails({ ...position, suppliedUsd:200, debtUsd:0, healthFactor:null, risk:'no-debt', covered:{ part:0.02, claim:10_000, symbol:'USDC', paperApr:8 }, assets:[{ ...usd3Asset, supplied:200, uncovered:9_800 }] });
  expect(failed).toMatchObject({ netValueUsd:200, depositNotPaidBackInFull:{ coinsOwedOnPaper:10_000, coin:'USDC', partPaidBackPercent:2 } });
  expect(positionDetails({ ...position, covered:{ part:1, claim:1, symbol:'USDC', paperApr:0 } })).not.toHaveProperty('depositNotPaidBackInFull');
  // Without a loan there is nothing to liquidate.
  const deposit = positionDetails({ ...position, debtUsd:0, healthFactor:null, risk:'no-debt', assets:[usd3Asset] });
  expect(deposit).toMatchObject({ aprPercent:10, monthlyPaidUsd:0, fallToLiquidationPercent:null });
  expect(deposit).not.toHaveProperty('liquidationRatio');
});

test('best positions show one row per market, without matured ones, and can be filtered', () => {
  const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', usdt = '0xdac17f958d2ee523a2206206994597c13d831ec7', weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', now = Date.parse('2026-12-23T12:00:00Z');
  const saved = (id: string, label: string, apr: number, coins: { symbol: string; address: string; expiry?: string; seconds?: number }[], more: Partial<Position> = {}, netValueUsd = 1_000): CookbookPosition => ({
    snapshotAt:updatedAt, apr, netValueUsd, monthlyNplUsd:apr * netValueUsd / 12, verification:'verified',
    position:{ id, label, suppliedUsd:netValueUsd * 5, debtUsd:netValueUsd * 4, healthFactor:1.05, risk:'high', notes:[], ...more, assets:coins.map(({ symbol, address: contract, expiry, seconds }, i) => ({
      symbol, address:contract, supplied:i ? 0 : netValueUsd * 5, borrowed:i ? netValueUsd * 4 : 0, priceUsd:1, collateral:!i, liquidationThreshold:null, liquidationPriceUsd:null,
      ...(expiry ? { pendleReference:{ kind:'PT' as const, chainId:1, ptAddress:contract, ytAddress:null, syAddress:contract, marketAddresses:[], expiry, relatedPairs:[] } } : {}),
      ...(seconds ? { supplyRate:{ apr:0.1, note:'', pendlePt:{ network:'ethereum' as const, marketAddress:null, expiry:seconds, updatedAt:null } } } : {}) })) } });
  const sUsde = { symbol:'sUSDe', address:'0x9d39a5de30e57443bff2a8307a4256c8797a3497' }, usdcCoin = { symbol:'USDC', address:usdc }, usdtCoin = { symbol:'USD₮0', address:usdt };
  const pt = (n: number, expiry?: string, seconds?: number) => ({ symbol:'PT-reUSD-1JAN2027', address:`0x${String(n).repeat(40)}`, expiry, seconds });
  const scope = (chain: 'Ethereum' | 'Base', protocolId: string, positions: CookbookPosition[]) => ({ chain, protocolId, protocolName:protocolId, checkedAt:updatedAt, blockNumber:'1', complete:true, positions });
  const main = { marketAddress:'0xAAAA' };
  const file: CookbookFile = { ...emptyCookbook(), updatedAt, wallets:[
    { address, scopes:[
      scope('Ethereum', 'morpho', [saved('m-1', 'Morpho · sUSDe / USDC', 0.9, [sUsde, usdcCoin], {}, 0.3), saved('m-2', 'Old', 0.8, [pt(1, '2026-12-17T00:00:00Z'), usdcCoin]), saved('m-3', 'Old without a reference', 0.7, [pt(2, undefined, 1797465600), usdcCoin])]),
      scope('Ethereum', 'fluid', [saved('fluid-nft-1', 'Vault 9 · sUSDe / USDT · NFT 1', 0.4, [sUsde, usdtCoin], { marketAddress:'0xBBBB' })]),
      scope('Ethereum', 'aave-v3', [saved('aave-main', 'Main', 0.35, [{ symbol:'WETH', address:weth }, usdcCoin], main)]) ] },
    { address:`0x${'1'.repeat(40)}`, scopes:[
      scope('Ethereum', 'morpho', [saved('m-1', 'Morpho · sUSDe / USDC', 0.5, [sUsde, usdcCoin])]),
      scope('Ethereum', 'fluid', [saved('fluid-nft-2', 'Vault 9 · sUSDe / USDT · NFT 2', 0.45, [sUsde, usdtCoin], { marketAddress:'0xBBBB', healthFactor:riskLevelBands.pegged.highBelow })]),
      scope('Ethereum', 'aave-v3', [saved('aave-main', 'Main', 0.36, [pt(3, '2027-01-01T00:00:00Z'), usdcCoin], main)]),
      scope('Base', 'morpho', [saved('m-9', 'Morpho · USDC on Base', 0.2, [{ symbol:'WETH', address:'0x4200000000000000000000000000000000000006' }, { symbol:'USDC', address:'0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }])]) ] } ] };
  const rows = (query: Parameters<typeof bestPositions>[1]) => bestPositions(file, query, now).positions.map(p => [p.market, Math.round(p.aprPercent)]);
  const all = bestPositions(file, {}, now);
  // The leftover of 30 cents has the highest APR and is not shown. The two Aave accounts hold different coins.
  expect(all.positions.map(p => [p.market, Math.round(p.aprPercent), p.savedPositions])).toEqual([
    ['Morpho · sUSDe / USDC', 50, 1], ['Vault 9 · sUSDe / USDT', 45, 2], ['Main', 36, 1], ['Main', 35, 1], ['Morpho · USDC on Base', 20, 1]]);
  expect(all).toMatchObject({ matches:5, expiredMarketsLeftOut:2 });
  expect(all.positions[0]).toMatchObject({ network:'Ethereum', netValueUsd:1_000, riskLabel:'Lower risk', riskBands:'pegged' });
  expect(all.positions[2].expiresAt).toBe('2027-01-01T00:00:00.000Z');
  expect(all.positions[0]).not.toHaveProperty('expiresAt');
  expect(rows({ network:'base' })).toEqual([['Morpho · USDC on Base', 20]]);
  expect(rows({ network:'polygon' })).toEqual([]);
  // A coin is found by symbol, by its name in the token list, by its Pendle name, by ETH for WETH, or by contract.
  expect(rows({ coin:'usdt' })).toEqual([['Vault 9 · sUSDe / USDT', 45]]);
  expect(rows({ coin:'reUSD' })).toEqual([['Main', 36]]);
  expect(rows({ coin:'ETH' })).toEqual([['Main', 35], ['Morpho · USDC on Base', 20]]);
  expect(rows({ coin:usdt.toUpperCase().replace('0X', '0x') })).toEqual([['Vault 9 · sUSDe / USDT', 45]]);
  expect(rows({ coin:'USD' })).toEqual([]);
  // The risk filter reads each position, so a market shows its best position at that level.
  expect(rows({ risk:['lower'], coin:'USDT' })).toEqual([['Vault 9 · sUSDe / USDT', 40]]);
  expect(rows({ risk:['watch'] })).toEqual([['Vault 9 · sUSDe / USDT', 45]]);
  expect(rows({ minimumAprPercent:40, limit:1 })).toEqual([['Morpho · sUSDe / USDC', 50]]);
  expect(JSON.stringify(all)).not.toMatch(/NFT|5ca1ab1e/i);
});

test('MCP explains why a wallet result is partial', () => {
  const rewards = {address,updatedAt,status:'ok' as const,aprStatus:'ok' as const,networks:[]};
  const base = { address, updatedAt, chain:'Ethereum' as const, blockNumber:'1',
    protocols:[{id:'morpho',name:'Morpho',coverage:'',status:'ok' as const,positions:[]}] };
  const clean = overview(base, rewards);
  expect(clean).toMatchObject({ partial:false, partialReasons:[] });
  expect(overview(base, { ...rewards, aprStatus:'error' }).partialReasons).toEqual(['Merkl’s own list for this wallet could not be read, so rewards for certain wallets only are left out']);
  const merkl = (status:'ok'|'missing') => ({ networks:[{ chain:'Ethereum' as const, status, readAt:null }], programmes:[] });
  expect(overview({ ...base, merkl:merkl('missing') }, rewards)).toMatchObject({ partial:true, partialReasons:['Merkl rewards not known on Ethereum'] });
  const reward = { id:'1', chainId:1, protocol:'x', type:'X', action:'LEND' as const, name:'Elsewhere', identifier:'', tokens:[], apr:.04, status:'ready' as const };
  expect(overview({ ...base, merkl:merkl('ok') }, { ...rewards, opportunities:[reward] })).toMatchObject({ partial:true, partialReasons:['Merkl pays 1 reward(s) at places that DeFiMon does not read'] });
  const wallet = { chain:'Base' as const, status:'partial' as const, tokens:[], pricedValueUsd:3, unpricedCount:0, coverage:'' };
  expect(overview({ ...base, wallets:[wallet] }, rewards)).toMatchObject({
    partial:true, partialReasons:['Wallet tokens · Base: not fully checked'],
  });
  const v2 = { network:'ethereum', chain:'Ethereum', version:2, status:'error', positions:[], coverage:'', message:'' };
  expect(overview({ ...base, uniswap:[v2] } as never, rewards)).toMatchObject({
    partial:true, partialReasons:['Uniswap v2 liquidity · Ethereum: not fully checked'],
  });
});

test('Wallet overview names the largest liquidity pools and says how many there are', () => {
  const pool = (id: string, netValueUsd: number | null) => ({ id, tokenId:id, pool:'0x1', liquidity:'1', tokens:[{ symbol:'WETH' }, { symbol:'USDC' }], liquidityUsd:netValueUsd, feesUsd:0, netValueUsd, feeTier:500, inRange:true, stakedIn:'gauge', url:'', notes:[] });
  const aero = { network:'base', chain:'Base', exchange:'aero', name:'Aero Slipstream', status:'ok', blockNumber:'1', coverage:'', receiptTokens:[], positions:[pool('0', null), ...Array.from({ length:24 }, (_, i) => pool(`${i + 1}`, i + 1))] };
  const answer = overview({ ...bigWallet(), liquidity:[aero] } as never, rewardsOk);
  expect(answer).toMatchObject({ liquidityPoolCount:25 }); expect(answer.liquidityPools).toHaveLength(20);
  expect(answer.liquidityPools![0]).toEqual({ network:'Base', protocol:'Aero Slipstream', coins:'WETH/USDC', positionNumber:'24', valueUsd:24, state:'Staked · In range' });
  expect(overview(bigWallet(), rewardsOk)).not.toHaveProperty('liquidityPools');
});

const usd3 = '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc';
const rewardsOk: MerklRewards = { address, updatedAt, status:'ok', aprStatus:'ok', networks:[] };
function bigWallet(): Portfolio {
  const base = { priceUsd:1, liquidationPriceUsd:null };
  return { address, updatedAt, chain:'Ethereum', blockNumber:'1', protocols:[{ id:'morpho', name:'Morpho', chain:'Ethereum', coverage:'', status:'ok', positions:[{
    id:'usd3', label:'USD3 / USDC', suppliedUsd:100_000, debtUsd:60_000, healthFactor:1.5, risk:'lower', notes:['private note'], assets:[
      { ...base, symbol:'USD3', address:usd3, supplied:100_000, borrowed:0, collateral:true, liquidationThreshold:0.9, supplyRate:{apr:0.1,note:''} },
      { ...base, symbol:'USDC', address:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', supplied:0, borrowed:60_000, collateral:false, liquidationThreshold:null, borrowRate:{apr:0.05,note:''} },
    ] }] }] };
}
const closedExit = async (coins: { network: NetworkId; token: string }[]): Promise<ExitReading[]> => coins.map(c => ({ network:c.network, token:c.token, checkedAt:updatedAt, redemption:{state:'closed',amount:0}, sale:{state:'quoted',usd:30_000} }));

test('simpleView gives the figures and sentences of the page', async () => {
  const { portfolio, totals } = counted(bigWallet(), rewardsOk), s = lossSummary(portfolio, 40_000), coins = exitCoins(portfolio), readings = await closedExit(coins);
  const found = dangers(s, exitSummary(coins.map((c, i) => readExit(c, readings[i]!))));
  const view = await simpleView(portfolio, totals, { checkExits: closedExit, monthsFor: async () => null });
  expect(view.youHave.usd).toBe(40_000);
  expect(view.whatCouldGoWrong.dangers.map(d => [d.title, d.possibleLossUsd, d.why, d.whatWouldHelp])).toEqual(found.map(d => [d.title, d.usd, d.text, d.help]));
  expect(view.whatCouldGoWrong.dangers.map(d => d.title)).toContain('Hard to sell in a hurry');
  expect(view.whatCouldGoWrong.notCovered).toEqual([]);
  expect(view.whatIf?.cases.map(c => [c.name, c.lossUsd, c.leftUsd])).toEqual(whatIfs(s).cases.map(c => [c.name, c.loss, 40_000 - c.loss]));
  expect(view.whereIsTheMoney.map(p => [p.name, p.yoursUsd, p.roomBeforeForcedSale])).toEqual(places(portfolio, s).map(p => [p.name, p.own, p.room]));
  expect(view.earningAtTodaysRates.youKeepAMonthUsd).toBeCloseTo((100_000 * 0.1 - 60_000 * 0.05) / 12, 6);
  expect(JSON.stringify(view)).not.toContain('private note');
});

test('simpleView tells the saved history, and never takes a missing one or a failure for zero', async () => {
  const { portfolio, totals } = counted(bigWallet(), rewardsOk);
  const lines = { 'deposit-interest':900, 'loan-interest':-200, 'money-in':5_000 }, t = statementTotals(lines);
  const report = { version:WALLET_MONTHS_VERSION, address, months:[], columns:['2025-11-01T00:00:00.000Z','2025-12-01T00:00:00.000Z'], statement:[{ month:'2025-11', opening:30_000, closing:35_700, lines, evidence:{}, totals:t, unclassifiedIn:0, unclassifiedOut:0, flowDays:0 }] };
  const exact = past(report as never)!;
  const view = await simpleView(portfolio, totals, { checkExits: closedExit, monthsFor: async () => report });
  expect(view.whyItChanged).toMatchObject({ status:'ready', valueAtStartUsd:30_000, valueAtEndUsd:35_700, lines:exact.why.map(l => ({ name:l.name, usd:l.usd })) });
  expect(view.whyItChanged.summary).toContain('Up $5,700');
  expect(view.whyItChanged.summary).toContain('At the last history update it was $35,700.');
  expect(view.earnedSoFar).toMatchObject({ earnedUsd:900, paidInCostsUsd:200, youKeepUsd:700 });

  const fail = async () => { throw Error('private provider error'); };
  const none = await simpleView(portfolio, totals, { checkExits: fail, monthsFor: async () => null });
  expect(none.whyItChanged.status).toBe('none');
  expect(none.earnedSoFar).toBeNull();
  // The owner chose "Only me" on the website.
  const closed = await simpleView(portfolio, totals, { checkExits: fail, monthsFor: async () => PRIVATE_HISTORY });
  expect(closed.whyItChanged).toEqual({ status:'private', summary:'The owner of this wallet keeps its history private.' });
  expect(closed.earnedSoFar).toBeNull();
  expect(none.whatCouldGoWrong.notCovered).toEqual(['How fast your coins can be sold could not be tested right now.']);
  // An answer that is already late leaves the slow test only a few seconds, and says that it is not finished.
  vi.useFakeTimers();
  try {
    const late = simpleView(portfolio, totals, { checkExits: () => new Promise(() => {}), monthsFor: async () => null }, Date.now() - 60_000);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await late).whatCouldGoWrong.notCovered).toEqual([expect.stringContaining('Ask again in a minute')]);
  } finally { vi.useRealTimers(); }
  const broken = await simpleView(portfolio, totals, { monthsFor: fail });
  expect(broken.whyItChanged.status).toBe('error');
  expect(JSON.stringify([none, broken])).not.toContain('private');
  const empty = await simpleView({ ...portfolio, protocols:[] }, { netPortfolioValue:null, totalInterest:null }, {});
  expect(empty).toMatchObject({ youHave:{usd:null}, earningAtTodaysRates:{youKeepAMonthUsd:null}, whatIf:null, whereIsTheMoney:[] });
});

test('public plugin records wallet checks once per address, with test cases and Cookbook positions', async ({ onTestFinished }) => {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-history-'));
  onTestFinished(() => rm(dir, { recursive:true, force:true }));
  const path = join(dir, 'wallet-history.json');
  const history = createWalletHistoryStore({ path, token:()=>undefined, fetcher:async()=>new Response(null,{status:404}) });
  const record = vi.spyOn(history, 'recordCheck');
  const wallets = async () => JSON.parse(await readFile(path,'utf8')).wallets;
  const write = vi.fn(async () => {}), keep = vi.fn(async () => {});
  const load = vi.fn(async (_owner: string, network: NetworkId): Promise<Portfolio> => {
    if (network === 'base') throw Error('private provider error');
    return { address, chain: networkNames[network], blockNumber:'1',updatedAt,
      protocols: [{name:'Morpho', id:'morpho',status:'ok',coverage:'',positions:network==='ethereum' ? [
        {id:'1',label:'WETH / USDC',suppliedUsd:120,debtUsd:80,risk:'high',healthFactor:1.05,assets:[],notes:['private note']},
        {id:'2',label:'Excluded',suppliedUsd:10,debtUsd:20,collateralValueUsd:10,risk:'high',healthFactor:0.5,assets:[],notes:[]},
      ]:[]}] };
  });
  const rewards = vi.fn(async ():Promise<MerklRewards> => ({address, updatedAt, status:'ok',aprStatus:'ok',
    networks:[{chain:'Ethereum',status:'ok',unclaimedUsd:2,pendingUsd:1,rewards:[]}]}));
  const data = emptyCookbook();
  data.wallets.push({address, scopes:[{chain:'Ethereum',protocolId:'morpho',protocolName:'Morpho',
    checkedAt:updatedAt,blockNumber:'1',complete:true,positions:[{position:{...pair(1.05),suppliedUsd:1200,debtUsd:800},apr:0.4,netValueUsd:400,
      monthlyNplUsd:10,verification:'verified',snapshotAt:updatedAt}]}]});
  const cookbook = { read:async()=>({data,persistence:{mode:'local' as const,synced:true}}),record:write };
  const resolveName = vi.fn(async (name:string) => {
    if (name === 'free.eth') throw new WalletNameError('unknown','No wallet is linked to the name free.eth.');
    return { name:'alice.eth', address } as const;
  });
  vi.stubEnv('DEFIMON_MCP_ENABLED','true');
  const http = createApp(load,rewards,undefined,cookbook,{record:keep},history,undefined,async () => ({
    schemaVersion:1, asOfSec:1767225600, publicationStatus:'current', methodologyVersion:'test',
    grades:[{id:'usdc-circle', grade:'A+', score:91, ratingStatus:'rated'}],
  }),undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,resolveName).listen(0,'127.0.0.1');
  vi.unstubAllEnvs();
  const client = new Client({name:'test',version:'1'});
  try {
    await once(http,'listening');
    const bound = http.address();
    if (!bound || typeof bound === 'string') throw Error();
    const url = new URL('http://127.0.0.1:'+bound.port+'/mcp');
    expect((await fetch(url,{method:'POST',headers:{Origin:'https://example.org'}})).status).toBe(403);
    expect((await fetch(url)).status).toBe(405);
    await client.connect(new StreamableHTTPClientTransport(url));
    const { tools } = await client.listTools();
    expect(tools.find(t=>t.name === 'get_best_positions')?.title).toBe('Best positions');
    expect(tools.map(t=>t.name).sort()).toEqual(['find_markets','get_best_positions','get_better_rates','get_portfolio','get_rewards','get_safety_score','try_step']);
    const manifest = JSON.parse(await readFile(new URL('../plugin/.codex-plugin/plugin.json', import.meta.url), 'utf8'));
    const review = manifest.extensions['com.openai'].review;
    const cases: { tools_triggered: string }[] = review.test_cases.positive;
    const covered = new Set(cases.flatMap(c => c.tools_triggered.split(',').map(name => name.trim())));
    expect([...covered].sort()).toEqual(tools.map(tool => tool.name).sort());
    expect(manifest.interface.longDescription).toContain(`${networkOrder.length} supported networks`);
    expect(manifest.interface.longDescription).toContain('public Cookbook');
    const guide = await readFile(new URL('../public/plugin/index.html', import.meta.url), 'utf8');
    expect(guide).toContain(`href="DeFiMon-${manifest.version}.zip"`);
    expect((await client.listPrompts()).prompts.map(p=>p.name)).toEqual(['morning-check','monthly-review','before-you-borrow']);
    const prompt = await client.getPrompt({name:'morning-check',arguments:{wallet:'alice.eth'}});
    expect(prompt.messages[0].content).toMatchObject({type:'text',text:expect.stringMatching(/The wallet is alice\.eth\.[\s\S]*# Morning check/)});
    for (const name of ['get_portfolio','try_step','get_better_rates']) expect(tools.find(t=>t.name === name)!.description, name).toContain('public Cookbook');
    for (const tool of tools) expect(tool.description!.length, tool.name).toBeLessThanOrEqual(1024);
    for (const tool of tools) if (!['get_rewards','get_safety_score'].includes(tool.name)) expect(tool.description, tool.name).toMatch(/^Not financial advice\./);
    expect(client.getInstructions()).toContain('Not financial advice.');
    const widget = await client.readResource({uri:'ui://defimon/portfolio-v2.html'});
    expect(widget.contents[0]._meta).toMatchObject({ui:{domain:'https://app.sberex.com'}});
    const challenge = new URL('/.well-known/openai-apps-challenge',url);
    try {
      vi.stubEnv('OPENAI_APPS_CHALLENGE','');
      expect((await fetch(challenge)).status).toBe(404);
      const origin = { headers: { 'X-Forwarded-Host': 'mcp.sberex.com' } };
      const proof = await fetch(challenge, origin);
      expect(proof.status).toBe(200);
      expect(proof.headers.get('content-type')).toMatch(/^text\/plain/);
      expect(proof.headers.get('cache-control')).toBe('no-store');
      expect(await proof.text()).toBe('3Azssh_wTCUr7wtke7sdE4E3buD0t2S2TlCMOaQ8fmA');
      vi.stubEnv('OPENAI_APPS_CHALLENGE','test-verification');
      expect(await (await fetch(challenge, origin)).text()).toBe('test-verification');
      expect(await (await fetch(challenge)).text()).toBe('test-verification');
    } finally { vi.unstubAllEnvs(); }
    expect(widget.contents[0].mimeType).toContain('mcp-app');
    const call = (name:string,args:Record<string,unknown>)=>client.callTool({name,arguments:args});
    expect((await call('get_portfolio',{address:'invalid'})).isError).toBe(true);
    expect((await call('get_rewards',{address:'0x'+'0'.repeat(40)})).isError).toBe(true);
    expect(record).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    const result = await call('get_portfolio',{address});
    expect(result.structuredContent).toMatchObject({partial:true,failedNetworks:['Base'],netValueUsd:43,borrowedUsd:80,
      suppliedUsd:120,excludedBadDebtCount:1,positions:[{market:'WETH / USDC',healthFactor:1.05}],
      simpleView:{youHave:{usd:43},whyItChanged:{status:'error'}}});
    expect(JSON.stringify(result)).not.toContain('private');
    expect(load).toHaveBeenCalledTimes(networkOrder.length);
    // A wallet asked about through a plugin can become a test case too.
    expect(keep).toHaveBeenCalledWith(expect.objectContaining({ address }));
    // And its positions reach the Cookbook, as after a check on the website.
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ address }));
    // Every network read can be stopped, so one huge wallet can't hold a place for ever.
    expect(load.mock.calls.every(c => (c as unknown[])[3] && ((c as unknown[])[3] as { signal?: unknown }).signal instanceof AbortSignal)).toBe(true);
    const first = await wallets();
    expect(first).toEqual([{address:address.toLowerCase(),lastCheckedAt:expect.any(String),firstSeen:{at:expect.any(String),from:'other',came:{app:'node',tool:'get_portfolio'}},checkedFrom:{other:expect.any(String)},ways:[{from:'other',came:{app:'node',tool:'get_portfolio'},first:expect.any(String),last:expect.any(String),days:1}],manualLiquidationPrices:[]}]);
    expect((await call('get_rewards',{address:address.toLowerCase()})).structuredContent).toMatchObject({pendingUsd:1,unclaimedUsd:2});
    expect((await call('get_best_positions',{})).structuredContent).toMatchObject({
      matches:1,positions:[{riskLabel:'Lower risk',pegFamily:'USD',riskBands:'pegged'}],
    });
    expect((await call('get_best_positions',{network:'base',coin:'USDC',risk:['lower','watch']})).structuredContent).toMatchObject({ matches:0,positions:[] });
    expect((await call('get_best_positions',{risk:['none']})).isError).toBe(true);
    expect(client.getInstructions()).toMatch(/liquidationRatio.*riskLabel/s);
    for (const path of ['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server','/authorize','/token','/register']) expect((await fetch(new URL(path,url))).status).toBe(404);
    expect(client.getServerVersion()?.icons?.[0]?.src).toMatch(/^data:image\/png;base64,/);
    const contract='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
    expect((await call('get_safety_score',{network:'ethereum',contract})).structuredContent)
      .toMatchObject({supported:true,grade:'A+',score:91});
    expect((await call('get_safety_score',{network:'base',contract})).structuredContent)
      .toMatchObject({supported:false,score:null});
    expect(record).toHaveBeenCalledTimes(2);
    const saved = await wallets();
    expect(saved).toHaveLength(1);
    expect(Date.parse(saved[0].lastCheckedAt)).toBeGreaterThan(Date.parse(first[0].lastCheckedAt));
    const other = '0x'+'1'.repeat(40);
    await Promise.all([call('get_rewards',{address:other}),call('get_portfolio',{address:other})]);
    expect(record).toHaveBeenCalledTimes(4);
    expect((await wallets()).map((w:{address:string})=>w.address).sort()).toEqual([other,address.toLowerCase()]);
    // A name is read as the wallet it points at, and the answer shows both.
    const named = await call('get_rewards',{address:'Alice.eth'});
    expect(named.structuredContent).toMatchObject({ensName:'alice.eth',address,pendingUsd:1});
    expect(JSON.parse((named.content as {text:string}[])[0].text)).toEqual(named.structuredContent);
    expect((await call('get_portfolio',{address:'alice.eth'})).structuredContent).toMatchObject({ensName:'alice.eth',address,netValueUsd:43});
    expect(record).toHaveBeenCalledTimes(6);
    expect(await call('get_rewards',{address:'free.eth'})).toMatchObject({isError:true,content:[{text:'No wallet is linked to the name free.eth.'}]});
    expect(record).toHaveBeenCalledTimes(6);
    expect(await wallets()).toHaveLength(2);
    // Rewards lookups read no positions, so they add nothing to the Cookbook.
    expect(write).toHaveBeenCalledTimes(keep.mock.calls.length);
  } finally {
    await client.close();
    http.close();
    http.closeAllConnections();
  }
});

test('a wallet that takes too long gets an honest answer, and never blocks the other questions', async () => {
  vi.useFakeTimers();
  try {
    const shared = limits(), slow = () => new Promise<Record<string, unknown>>(done => { setTimeout(() => done({ netValueUsd:5 }), 70_000); });
    const read = vi.fn(slow), other = `0x${'2'.repeat(40)}` as const, third = `0x${'3'.repeat(40)}` as const;
    const first = shared.portfolios(address, read), same = shared.portfolios(address, read), second = shared.portfolios(other, slow);
    expect(await shared.portfolios(third, slow)).toMatchObject({ isError:true, content:[{ text:expect.stringContaining('busy') }] });
    expect(await shared.saved(async () => ({ grade:'A+' }))).toMatchObject({ structuredContent:{ grade:'A+' } });
    expect(await shared.rewards(async () => ({ pendingUsd:1 }))).toMatchObject({ structuredContent:{ pendingUsd:1 } });
    await vi.advanceTimersByTimeAsync(55_000);
    for (const answer of [first, same, second]) expect(await answer).toMatchObject({ isError:true, content:[{ text:expect.stringContaining('still reading') }] });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await shared.portfolios(address, read)).toMatchObject({ structuredContent:{ netValueUsd:5 } });
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(180_000);
    const fresh = shared.portfolios(address, async () => ({ netValueUsd:6 }));
    expect(await fresh).toMatchObject({ structuredContent:{ netValueUsd:6 } });
    expect(await shared.portfolios(address, async () => ({ netValueUsd:7 }))).toMatchObject({ structuredContent:{ netValueUsd:7 } });
  } finally { vi.useRealTimers(); }
});

test('a wallet without whole networks says so first and is never called safe', async () => {
  const raw = { address, updatedAt, chain:'Ethereum' as const, blockNumber:'1',
    networks:[{chain:'Ethereum',status:'error'},{chain:'Base',status:'ok',updatedAt,blockNumber:'1'}],
    protocols:[{id:'morpho',name:'Morpho',chain:'Ethereum',coverage:'',status:'error',positions:[]},{id:'fluid',name:'Fluid',chain:'Base',coverage:'',status:'error',positions:[]}],
    wallets:[{chain:'Base',status:'ok',tokens:[],pricedValueUsd:3,unpricedCount:0,coverage:''}] } as unknown as Portfolio;
  const seen = overview(raw, rewardsOk);
  expect(seen.warning).toContain('1 of 2 networks could not be read (Ethereum)');
  expect(seen.partialReasons).toEqual(['Ethereum: network not checked','Fluid · Base: not fully checked']);
  const { portfolio } = counted(raw, rewardsOk), view = await simpleView(portfolio, { netPortfolioValue:3, totalInterest:null }, { monthsFor: async () => null });
  expect(view.whatCouldGoWrong.note).toContain('doesn’t mean it is safe');
  expect(view.whatCouldGoWrong.notCovered[0]).toContain('could not be read');
  // One unread protocol can hide the largest loan, so it is said too.
  const readable = raw.networks!.map(n => ({ ...n, status:'ok' as const }));
  expect(overview({ ...raw, networks:readable }, rewardsOk).warning).toContain('Morpho on Ethereum and Fluid on Base could not be read');
  expect(overview({ ...raw, networks:readable, protocols:[] }, rewardsOk)).not.toHaveProperty('warning');
});

test('each MCP request is marked with the assistant it came from', () => {
  const body = (_meta?: Record<string, unknown>) => ({ method:'tools/call', params:{ name:'get_portfolio', _meta } });
  expect(checkSource({'user-agent':'Claude-User'}, body())).toBe('claude');
  expect(checkSource({'user-agent':'claude-code/2.1.357 (cli)'}, body())).toBe('claude');
  expect(checkSource({'user-agent':'node'}, body({'io.modelcontextprotocol/clientInfo':{name:'claude-ai'}}))).toBe('claude');
  expect(checkSource({'user-agent':'openai-mcp/1.0.0'}, body())).toBe('chatgpt');
  expect(checkSource({}, body({'openai/locale':'en'}))).toBe('chatgpt');
  expect(checkSource({origin:'https://chatgpt.com'}, null)).toBe('chatgpt');
  // Our tests may imitate an assistant's metadata: the script's own name wins.
  expect(checkSource({'user-agent':'Claude-test-script'}, body({'openai/locale':'en'}))).toBe('claude-test-script');
  expect(checkSource({'user-agent':'ChatGPT-test-script/1'}, body())).toBe('chatgpt-test-script');
  expect(testScriptHeaders({CLAUDECODE:'1'})).toEqual({'User-Agent':'Claude-test-script'});
  expect(testScriptHeaders({CODEX_SANDBOX:'seatbelt'})).toEqual({'User-Agent':'ChatGPT-test-script'});
  expect(testScriptHeaders({})).toEqual({});
  expect(checkSource({'user-agent':'curl/8'}, body())).toBe('other');
  expect(checkSource({}, {params:'x'})).toBe('other');
});
