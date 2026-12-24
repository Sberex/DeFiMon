import { decodeEventLog, toEventSelector, keccak256, toHex, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { eventsByTopic, historyAbi } from './abi.js';
import type { ChainReads } from './chain-reads.js';
import { FLUID_VAULT_FACTORY, contractLabel, protocolOf } from './labels.js';
import { v3Deployments } from '../uniswap/deployments.js';
import { bridgeMessage, HYPERLIQUID_BRIDGE } from './bridge-messages.js';
import { heldInstrument, paysBackFor } from './held.js';
import { DAI, vaultChange, vaultLocation } from './maker-vaults.js';
import { exitQueues } from './queues.js';
import { rewardClaim } from '../protocol-descriptions.js';
import { stakingMoves } from './monad-staking.js';
import { optionMoves } from './rysk-options.js';
import { loanLocation, synthetixLoans } from './synthetix.js';
import type { YieldbasisBook } from './yieldbasis.js';
import { V3_POSITION_EVENTS, V3_SWAP, V4_MODIFY_LIQUIDITY, V4_SWAP, uniswapV4Contracts } from './uniswap-v4.js';
/** Reward claims seen across protocols: Pendle RedeemRewards / RedeemInterest, Claimed(uint256,address,address,uint256)
 * (Spark rewards), Claimed(address,address,address,uint256) (rewards distributors), Aave-style RewardsClaimed, and
 * Sablier's airdrop claims (paid at once, two versions). */
const REWARD_TOPICS = new Set(['RedeemRewards(address,uint256[])', 'RedeemInterest(address,uint256)', 'Claimed(uint256,address,address,uint256)', 'Claimed(address,address,address,uint256)', 'RewardsClaimed(address,address,address,address,uint256)', 'ClaimInstant(uint256,address,uint128,address)', 'ClaimInstant(uint256,address,uint128,address,bool)'].map(sig => keccak256(toHex(sig))));
import { holdingKey, splitKey, type ChainTx, type InterpretedTx, type Location, type RateObservation, type TxCategory } from './types.js';
/** How Fluid names a network's own coin. */
const FLUID_ETH = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const PORTAL_PAID = toEventSelector('WithdrawalFinalized(bytes32,bool)');
const NFT_TRANSFER = toEventSelector('Transfer(address,address,uint256)');
const V3_INCREASE = toEventSelector('IncreaseLiquidity(uint256,uint128,uint256,uint256)');
const V3_COLLECT = toEventSelector('Collect(uint256,address,uint256,uint256)');
const ZERO = '0x0000000000000000000000000000000000000000';
type Decoded = { address: string; name: string; args: Record<string, unknown>; topics: number };
const lc = (v: unknown) => String(v).toLowerCase();
/** Euler v2 (EVC) sub-accounts of a wallet: the wallet's address with only the last byte changed (wallet XOR 0..255).
 * They are the wallet's own isolated accounts, so deposits and loans there are the wallet's positions, not transfers. */
export const isOwnSubAccount = (wallet: string, address: string) => address.length === 42 && address.slice(0, 40) === wallet.slice(0, 40);
export const subAccountId = (wallet: string, address: string) => parseInt(address.slice(40), 16) ^ parseInt(wallet.slice(40), 16);
function decode(log: ChainTx['receipt']['logs'][number]): Decoded | null {
  const event = eventsByTopic.get(log.topics[0] ?? '');
  if (!event) return null;
  try {
    const out = decodeEventLog({ abi: historyAbi, data: log.data as Hex, topics: log.topics as [Hex, ...Hex[]], strict: true });
    return { address: log.address, name: out.eventName as string, args: out.args as Record<string, unknown>, topics: log.topics.length };
  } catch { return null; }
}
export interface InterpretContext {
  wallet: string; network: NetworkId; reads: ChainReads; wrappedNative: string;
  /** True when the token is spam (look-alike or unpriced unknown token, see server/spam-tokens.ts). */
  isSpam: (token: string) => boolean;
  /** Locations found so far (filled as transactions are read). */
  locations: Map<string, Location>;
  /** Aave v4 position token → hub asset key (`aave4hub:<hub>:<assetId>`) for rates. */
  rateLinks: Map<string, string>;
  /** Euler v2 vaults seen per holding key, so the balance can be read on chain (filled as transactions are read). */
  eulerVaults?: Map<string, Set<string>>;
  /** Shares waiting in each exit queue, oldest first, for queues whose payment does not say how many shares it was for.
   * Also, per holding, the coins kept by a contract that cannot say how much is the wallet's. */
  queued?: Map<string, number[]>;
  /** The markets of Yieldbasis and the wallet's own contracts there (Ethereum). */
  yieldbasis?: YieldbasisBook | null;
}
/** Turns one transaction into signed holding changes, its category, and the interest rates seen in its logs. */
export async function interpretTransaction(item: ChainTx, ctx: InterpretContext): Promise<InterpretedTx> {
  const W = ctx.wallet.toLowerCase(), net = ctx.network, reads = ctx.reads;
  const failed = item.receipt.status !== '0x1';
  const logs = item.receipt.logs.map(l => ({ raw: l, d: decode(l) }));
  const deltas = new Map<string, number>(), rates: RateObservation[] = [], notes: string[] = [], opened: string[] = [];
  const kinds = new Set<string>(); const counterparties = new Set<string>(); let spamSeen = false; let bridgeGuid: string | undefined, otherNetwork: string | undefined, moved = -1;
  const add = (location: string, token: string, amount: number) => { if (!amount) return; const k = holdingKey(net, location, token); deltas.set(k, (deltas.get(k) ?? 0) + amount); };
  const loc = (id: string, label: string, protocol: string, kind: Location['kind'] = 'lending') => { if (!ctx.locations.has(id)) ctx.locations.set(id, { id, label, protocol, kind }); return id; };
  // Fluid positions are NFTs. Apps open or change one through a helper contract that takes the NFT and hands it over in the
  // same transaction, so a position is the wallet's when it called the vault itself or its NFT came or left here.
  const fluidNfts = failed ? [] : logs.filter(({ raw }) => raw.address === FLUID_VAULT_FACTORY && raw.topics.length === 4 && raw.topics[0] === NFT_TRANSFER)
    .map(({ raw }) => ({ from: lc(`0x${raw.topics[1]!.slice(26)}`), to: lc(`0x${raw.topics[2]!.slice(26)}`), id: BigInt(raw.topics[3]!).toString() }));
  /** Fluid vaults with a pool share on a side whose pool the logs do not name: the coins come from what the wallet paid and got. */
  const poolVaults = new Set<string>(), usedLiquidity = new Set<number>();
  const coinOf = (token: unknown) => lc(token) === FLUID_ETH ? ctx.wrappedNative : lc(token);
  const linkEuler = (key: string, vault: string) => { ctx.rateLinks.set(key, `euler:${vault}`); if (ctx.eulerVaults) ctx.eulerVaults.set(key, (ctx.eulerVaults.get(key) ?? new Set()).add(vault)); };
  const units = async (token: string, raw: unknown) => Number(BigInt(raw as bigint)) / 10 ** (await reads.token(token)).decimals;
  // Rates seen in this transaction (they hold until the next one).
  for (const { d } of logs) {
    if (!d) continue;
    if (d.name === 'ReserveDataUpdated') {
      const id = `aave3:${d.address}`, reserve = lc(d.args.reserve);
      rates.push({ location: id, token: reserve, side: 'supply', apr: Number(d.args.liquidityRate) / 1e27 }, { location: id, token: reserve, side: 'borrow', apr: Number(d.args.variableBorrowRate) / 1e27 });
    } else if (d.name === 'UpdateAsset') rates.push({ location: `aave4hub:${d.address}:${d.args.assetId}`, token: '*', side: 'borrow', apr: Number(d.args.drawnRate) / 1e27 });
    else if (d.name === 'AccrueInterest') rates.push({ location: `morpho:${d.address}:${lc(d.args.id)}`, token: '*', side: 'borrow', apr: Number(d.args.prevBorrowRate) * 31_536_000 / 1e18 });
    else if (d.name === 'LogOperate' && 'exchangePricesAndConfig' in d.args) {
      const token = coinOf(d.args.token);
      rates.push({ location: `fluidliq:${token}`, token, side: 'borrow', apr: Number(BigInt(d.args.exchangePricesAndConfig as bigint) & 0xffffn) / 1e4 });
    } else if (d.name === 'SetRate') {
      // Curve: the loan market's AMM publishes the rate (per second, scaled by 1e18) before the controller changes the loan.
      const controller = logs.find(l => l.d?.name === 'UserState')?.d?.address;
      if (controller) rates.push({ location: `curve-loan:${controller}`, token: '*', side: 'borrow', apr: Number(d.args.rate as bigint) / 1e18 * 31_536_000 });
    } else if (d.name === 'AddInterest') {
      // Fraxlend: per second, scaled by 1e18, what borrowers pay from this block on.
      rates.push({ location: `fraxlend-loan:${d.address}`, token: '*', side: 'borrow', apr: Number(d.args.rate as bigint) / 1e18 * 31_536_000 });
    } else if (d.name === 'VaultStatus') {
      // Euler v2: interestRate is per second, scaled by 1e27. Lenders get it × utilization × (1 − interest fee).
      const vault = await reads.eulerVault(d.address); if (!vault) continue;
      const borrow = Number(d.args.interestRate as bigint) / 1e27 * 31_536_000, borrows = Number(d.args.totalBorrows as bigint), cash = Number(d.args.cash as bigint);
      const utilization = borrows + cash > 0 ? borrows / (borrows + cash) : 0;
      rates.push({ location: `euler:${d.address}`, token: '*', side: 'borrow', apr: borrow }, { location: `euler:${d.address}`, token: '*', side: 'supply', apr: borrow * utilization * (1 - vault.fee) });
    }
  }
  if (!failed) {
    // NFT mints of Fluid vault positions to the wallet mark a new position, also when a helper contract minted it first.
    for (const id of new Set(fluidNfts.filter(m => m.to === W).map(m => m.id))) if (fluidNfts.some(m => m.id === id && m.from === ZERO)) opened.push(`fluid-nft-${id}`);
    const vaultShareMoves = new Set<string>(), synthetix = synthetixLoans(net), debtShares: string[] = [], paidBack = new Map<string, number>();
    const keep = (key: string, amount: number) => { ctx.queued?.set(key, [(ctx.queued.get(key)?.[0] ?? 0) + amount]); };
    for (const [at, { raw, d }] of logs.entries()) {
      if (!d || d.name !== 'Transfer' || d.topics !== 3) continue;
      const from = lc(d.args.from), to = lc(d.args.to), token = d.address;
      if (from === to) continue;
      // Euler v2 vault shares moved between the wallet's own EVC accounts: the deposit moves from one position to the other.
      if (isOwnSubAccount(W, from) && isOwnSubAccount(W, to)) {
        const vault = await reads.eulerVault(token); if (!vault) continue;
        const assets = await reads.convertToAssets(token, BigInt(d.args.value as bigint), item.block);
        if (assets === null) { notes.push(`Euler ${(await reads.token(token)).symbol} shares could not be converted`); continue; }
        const v = await units(vault.asset, assets), idOf = (acct: string) => { const sub = subAccountId(W, acct); return loc(`euler:${acct}`, sub ? `Euler sub-account ${sub}` : 'Euler account', 'Euler'); };
        for (const [acct, sign] of [[from, -1], [to, 1]] as const) { const id = idOf(acct); linkEuler(holdingKey(net, id, vault.asset), token); add(id, vault.asset, sign * v); }
        kinds.add('position'); continue;
      }
      if (from !== W && to !== W) continue;
      if (net === 'arc' && token === ctx.wrappedNative) {
        // Native USDC is exposed again by the six-decimal ERC-20 interface.
        if (from !== to) add('wallet', 'native', (to === W ? 1 : -1) * Number(d.args.value) / 1e6);
        continue;
      }
      // Shares of Yieldbasis are a position, read below.
      if (ctx.yieldbasis?.receipts.has(token)) continue;
      if (ctx.isSpam(token)) { spamSeen = true; continue; }
      const other = from === W ? to : from, sign = to === W ? 1 : -1;
      // Euler v2 vault shares and debt tokens minted to or burned from the wallet itself (sub-account 0): the position
      // is read from the vault's Deposit/Withdraw/Borrow/Repay events below, so the receipt is not a wallet token.
      if (other === ZERO && (await reads.eulerVault(token) || await reads.eulerDebtVault(token))) { kinds.add('position'); continue; }
      counterparties.add(other);
      if (token === lc(raw.address) && from === W) vaultShareMoves.add(token);
      const underlying = await reads.aaveUnderlying(token);
      if (underlying) {
        // aToken / debt token: mints and burns mirror Pool events, which are read below. Transfers between wallets move the position.
        if (other === ZERO) continue;
        // The liquidation event already includes collateral delivered in aTokens, including the protocol fee.
        if (from === W && logs.some(l => l.d?.name === 'LiquidationCall' && lc(l.d.args.user) === W &&
          l.d.args.collateralAsset && lc(l.d.args.collateralAsset) === underlying)) continue;
        const pool = await reads.aavePool(token), info = await reads.token(token);
        if (pool) { add(loc(`aave3:${pool}`, contractLabel(net, pool, 'Aave v3 pool'), protocolOf(net, `aave3:${pool}`, 'Aave v3')), underlying, sign * (/debt/i.test(info.symbol) ? -1 : 1) * Number(BigInt(d.args.value as bigint)) / 10 ** info.decimals); kinds.add('position'); }
        continue;
      }
      if (other === ZERO && await reads.cometBase(token)) continue; // Compound v3 base supply receipt
      // Synthetix debt shares are a loan, not a coin: read below.
      if (token === synthetix?.shares) { debtShares.push(other); continue; }
      const amount = sign * await units(token, d.args.value);
      add('wallet', token, amount); moved = at;
      // Shares an exit queue hands back (a cancelled request) come out of the queue.
      if (to === W && exitQueues.keeps(net, from) === token) { add(`redeem:${from}`, token, -amount); kinds.add('position'); }
      // A farm or lock described in config/protocols keeps the tokens for the wallet: they move there, they are not spent.
      const held = heldInstrument(net, other);
      if (held?.holds.includes(token)) { add(loc(`held:${other}`, `${held.name} ${other.slice(0, 6)}…${other.slice(-4)}`, held.name, 'held'), token, -amount); kinds.add('position'); if (!held.balance && from === W) keep(holdingKey(net, `held:${other}`, token), -amount); }
      // What such a contract kept comes back from another address. Anything above it was earned there.
      for (const contract of to === W ? paysBackFor(net, other) ?? [] : []) {
        const key = holdingKey(net, `held:${contract}`, token), kept = Math.min(ctx.queued?.get(key)?.[0] ?? 0, amount - (paidBack.get(token) ?? 0)); if (!(kept > 0)) continue;
        add(`held:${contract}`, token, -kept); keep(key, -kept); paidBack.set(token, (paidBack.get(token) ?? 0) + kept); kinds.add('position');
        // Synthetix gave the stake back and let the loan go.
        const loan = holdingKey(net, loanLocation(contract), synthetix?.susd ?? ''), owed = contract === synthetix?.pool && token === synthetix.snx ? ctx.queued?.get(loan)?.[0] ?? 0 : 0;
        if (owed) { add(loanLocation(contract), synthetix!.susd, owed); keep(loan, -owed); notes.push('Synthetix gave the stake back and cancelled the loan.'); }
      }
    }
    // A Synthetix loan changed, or went with the stake to Synthetix's own pool: its size before and after, from the chain.
    if (synthetix && debtShares.length) {
      const [before, after] = await Promise.all([item.block - 1, item.block].map(block => reads.synthetixDebt(synthetix.snx, W, block)));
      const place = (contract: string) => loc(loanLocation(contract), 'Synthetix loan', protocolOf(net, loanLocation(contract), 'Synthetix'));
      if (before === null || after === null || before === undefined || after === undefined) notes.push('The size of a Synthetix loan could not be read');
      else {
        const change = Number(after - before) / 1e18; add(place(synthetix.snx), synthetix.susd, -change);
        if (debtShares.includes(synthetix.pool)) { add(place(synthetix.pool), synthetix.susd, change); keep(holdingKey(net, loanLocation(synthetix.pool), synthetix.susd), -change); }
      }
      kinds.add('position');
    }
    // Exit queues described in config/protocols: the shares wait there, and are still the wallet's, until the queue pays.
    for (const { raw } of logs) {
      const q = exitQueues.move(net, raw, W); if (!q) continue;
      const id = loc(`redeem:${q.queue}`, `${(await reads.token(q.token)).symbol} waiting to be paid out`, q.name, 'redemption'), waiting = ctx.queued?.get(id) ?? [];
      if (q.asked) { const shares = await units(q.token, q.shares); add(id, q.token, shares); ctx.queued?.set(id, [...waiting, shares]); }
      else {
        const shares = q.shares === null ? waiting[0] : await units(q.token, q.shares); ctx.queued?.set(id, waiting.slice(1));
        // Asked before the first transaction read here: what waited is then known only by what was paid.
        if (shares !== undefined) add(id, q.token, -shares);
        else for (const [k, v] of [...deltas]) { const s = splitKey(k); if (s.location === 'wallet' && s.token !== 'native' && v > 0) add(id, s.token, -v); }
      }
      kinds.add('position');
    }
    // MakerDAO vaults: changed through a proxy the wallet calls, so the vault of a call the wallet sent is the wallet's.
    if (item.tx.from === W) for (const { raw } of logs) {
      const change = vaultChange(net, raw), coin = change && await reads.makerCoin(change.ilk); if (!change || !coin) continue;
      const id = loc(vaultLocation(change), `MakerDAO vault ${(await reads.token(coin)).symbol}/DAI`, protocolOf(net, vaultLocation(change), 'MakerDAO vaults'));
      add(id, coin, Number(change.pledged) / 1e18);
      if (change.loan) { const rate = await reads.makerRate(change.ilk, item.block); if (rate === null) notes.push('The size of a MakerDAO loan could not be read'); else add(id, DAI, -Number(change.loan * rate / 10n ** 27n) / 1e18); }
      kinds.add('position');
    }
    for (const [at, { d }] of logs.entries()) {
      if (!d) continue;
      const a = d.address, args = d.args, name = d.name;
      if (a === ctx.wrappedNative && name === 'Deposit' && 'wad' in args && lc(args.dst) === W) { const v = Number(args.wad as bigint) / 1e18; add('wallet', a, v); add('wallet', 'native', -v); continue; }
      if (a === ctx.wrappedNative && name === 'Withdrawal' && lc(args.src) === W) { const v = Number(args.wad as bigint) / 1e18; add('wallet', a, -v); add('wallet', 'native', v); continue; }
      const mentions = Object.values(args).some(v => typeof v === 'string' && isOwnSubAccount(W, v.toLowerCase()));
      const fluidNft = name === 'LogOperate' && 'nftId_' in args && (lc(args.user_) === W || fluidNfts.some(m => m.id === String(args.nftId_) && (m.from === W || m.to === W))) ? String(args.nftId_) : null;
      if (!mentions && !fluidNft) continue;
      // Curve loan (crvUSD, LlamaLend): collateral sits in the market's bands, the loan is owed to the controller.
      if (('collateral_increase' in args || 'collateral_decrease' in args || 'collateral_received' in args) && lc(args.user) === W) {
        const market = item.tx.from === W || name === 'Liquidate' ? await reads.curveLoan(a) : null; if (!market) continue;
        const id = loc(`curve-loan:${a}`, `Curve ${(await reads.token(market.collateral)).symbol}/${(await reads.token(market.borrowed)).symbol}`, 'Curve LlamaLend and crvUSD');
        if (name === 'Liquidate') {
          // Coins already traded into the borrowed coin repay part of the loan first.
          add(id, market.collateral, -await units(market.collateral, args.collateral_received));
          add(id, market.borrowed, await units(market.borrowed, args.debt) - await units(market.borrowed, args.stablecoin_received)); notes.push('Liquidation');
        } else {
          const opens = name === 'Borrow', sign = opens ? 1 : -1;
          add(id, market.collateral, sign * await units(market.collateral, opens ? args.collateral_increase : args.collateral_decrease));
          if (name !== 'RemoveCollateral') add(id, market.borrowed, -sign * await units(market.borrowed, opens ? args.loan_increase : args.loan_decrease));
        }
        kinds.add('position'); continue;
      }
      // Fraxlend loan: the pledged coin and the debt sit in the pair, under the borrower's address.
      if (['AddCollateral', 'RemoveCollateral', 'BorrowAsset', 'RepayAsset'].includes(name) && lc(args.borrower) === W) {
        const pair = item.tx.from === W ? await reads.fraxlendPair(a) : null; if (!pair) continue;
        const id = loc(`fraxlend-loan:${a}`, `Fraxlend ${(await reads.token(pair.collateral)).symbol}/${(await reads.token(pair.asset)).symbol}`, 'Fraxlend');
        if (name === 'AddCollateral' || name === 'RemoveCollateral') add(id, pair.collateral, (name === 'AddCollateral' ? 1 : -1) * await units(pair.collateral, args.collateralAmount));
        else add(id, pair.asset, name === 'BorrowAsset' ? -await units(pair.asset, args.borrowAmount) : await units(pair.asset, args.amountToRepay));
        kinds.add('position'); continue;
      }
      // Euler v2 EVault: one position per EVC account (the wallet or one of its sub-accounts), holding the vault's asset.
      if (['Deposit', 'Withdraw', 'Borrow', 'Repay'].includes(name) && ('owner' in args || ('account' in args && Object.keys(args).length === 2))) {
        const vault = await reads.eulerVault(a);
        if (vault) {
          const account = lc(name === 'Deposit' || name === 'Withdraw' ? args.owner : args.account);
          if (!isOwnSubAccount(W, account)) continue;
          const sub = subAccountId(W, account), id = loc(`euler:${account}`, sub ? `Euler sub-account ${sub}` : 'Euler account', 'Euler');
          const v = await units(vault.asset, args.assets);
          linkEuler(holdingKey(net, id, vault.asset), a);
          add(id, vault.asset, name === 'Deposit' || name === 'Repay' ? v : -v); kinds.add('position'); continue;
        }
      }
      // Aave v1 loans. What is lent there is a wallet coin (aDAI, aMKR) that stays worth its underlying coin.
      if ('_reserve' in args && (name === 'Borrow' || name === 'Repay') && lc(args._user) === W) {
        const coin = lc(args._reserve) === FLUID_ETH ? ctx.wrappedNative : lc(args._reserve), id = loc(`aave1:${a}`, 'Aave v1', protocolOf(net, `aave1:${a}`, 'Aave v1'));
        add(id, coin, name === 'Borrow' ? -await units(coin, BigInt(args._amount as bigint) + BigInt(args._originationFee as bigint)) : await units(coin, BigInt(args._amountMinusFees as bigint) + BigInt(args._fees as bigint)));
        kinds.add('position'); continue;
      }
      // Aave v3 Pool, and the v2 pool before it (its Supply is called Deposit)
      if ('reserve' in args && ['Supply', 'Deposit', 'Withdraw', 'Borrow', 'Repay'].includes(name)) {
        const id = loc(`aave3:${a}`, contractLabel(net, a, 'Aave v3 pool'), protocolOf(net, `aave3:${a}`, 'Aave v3')), r = lc(args.reserve), v = await units(r, args.amount);
        if ((name === 'Supply' || name === 'Deposit') && lc(args.onBehalfOf) === W) add(id, r, v);
        else if (name === 'Withdraw' && lc(args.user) === W) add(id, r, -v);
        else if (name === 'Borrow' && lc(args.onBehalfOf) === W) add(id, r, -v);
        else if (name === 'Repay' && lc(args.user) === W) { add(id, r, v); if (args.useATokens) add(id, r, -v); }
        else continue;
        kinds.add('position'); continue;
      }
      if (name === 'LiquidationCall' && lc(args.user) === W) {
        if ('collateralReserveId' in args) {
          const [collateral, debt] = await Promise.all([args.collateralReserveId, args.debtReserveId].map(r => reads.aaveV4Reserve(a, BigInt(r as bigint))));
          kinds.add('position'); notes.push('Liquidation');
          if (!collateral || !debt) { notes.push('Unresolved liquidation reserves'); continue; }
          const id = loc(`aave4:${a}`, contractLabel(net, a, 'Aave v4 Spoke'), 'Aave v4');
          add(id, debt.underlying, Number(args.debtAmountRestored) / 10 ** debt.decimals);
          add(id, collateral.underlying, -Number(args.collateralAmountRemoved) / 10 ** collateral.decimals);
          continue;
        }
        const id = loc(`aave3:${a}`, contractLabel(net, a, 'Aave v3 pool'), protocolOf(net, `aave3:${a}`, 'Aave v3')), c = lc(args.collateralAsset), db = lc(args.debtAsset);
        add(id, db, await units(db, args.debtToCover)); add(id, c, -await units(c, args.liquidatedCollateralAmount)); notes.push('Liquidation'); kinds.add('position'); continue;
      }
      // Aave v4 Spoke
      if ('reserveId' in args && lc(args.user) === W) {
        const reserve = await reads.aaveV4Reserve(a, BigInt(args.reserveId as bigint));
        if (!reserve) { notes.push(`Aave v4 reserve ${args.reserveId} on ${a} could not be read`); continue; }
        const raw = name === 'Supply' ? args.suppliedAmount : name === 'Withdraw' ? args.withdrawnAmount : name === 'Borrow' ? args.drawnAmount : name === 'Repay' ? args.totalAmountRepaid : null;
        if (raw === null || raw === undefined) continue;
        const id = loc(`aave4:${a}`, contractLabel(net, a, 'Aave v4 Spoke'), 'Aave v4'), v = Number(raw as bigint) / 10 ** reserve.decimals;
        ctx.rateLinks.set(holdingKey(net, id, reserve.underlying), `aave4hub:${reserve.hub}:${reserve.assetId}`);
        add(id, reserve.underlying, name === 'Supply' || name === 'Repay' ? v : -v); kinds.add('position'); continue;
      }
      // Compound v3
      if ((name === 'Supply' || name === 'Withdraw') && ('dst' in args || 'src' in args) && !('id' in args)) {
        const base = await reads.cometBase(a); if (!base) continue;
        const id = loc(`comet:${a}`, contractLabel(net, a, 'Compound v3'), 'Compound v3'), v = await units(base, args.amount);
        if (name === 'Supply' && lc(args.dst) === W) add(id, base, v); else if (name === 'Withdraw' && lc(args.src) === W) add(id, base, -v); else continue;
        kinds.add('position'); continue;
      }
      if ((name === 'SupplyCollateral' || name === 'WithdrawCollateral') && 'asset' in args) {
        const id = loc(`comet:${a}`, contractLabel(net, a, 'Compound v3'), 'Compound v3'), x = lc(args.asset), v = await units(x, args.amount);
        if (name === 'SupplyCollateral' && lc(args.dst) === W) add(id, x, v); else if (name === 'WithdrawCollateral' && lc(args.src) === W) add(id, x, -v); else continue;
        kinds.add('position'); continue;
      }
      if ((name === 'AbsorbDebt' || name === 'AbsorbCollateral') && lc(args.borrower) === W) {
        const base = await reads.cometBase(a); if (!base) continue;
        const id = loc(`comet:${a}`, contractLabel(net, a, 'Compound v3'), 'Compound v3');
        if (name === 'AbsorbDebt') add(id, base, await units(base, args.basePaidOut));
        else add(id, lc(args.asset), -await units(lc(args.asset), args.collateralAbsorbed));
        notes.push('Liquidation'); kinds.add('position'); continue;
      }
      // Morpho Blue and Lido Lend
      if ('id' in args && typeof args.id === 'string' && args.id.length === 66 && ['Supply', 'Withdraw', 'Borrow', 'Repay', 'SupplyCollateral', 'WithdrawCollateral', 'Liquidate'].includes(name)) {
        const mid = lc(args.id), market = await reads.morphoMarket(a, mid);
        if (!market) { notes.push(`Morpho market ${mid} could not be read`); continue; }
        const owner = protocolOf(net, `morpho:${a}`, 'Morpho'), [L, C] = [market.loan, market.collateral];
        const [ls, cs] = await Promise.all([reads.token(L), reads.token(C)]);
        const id = loc(`morpho:${a}:${mid}`, `${owner} ${cs.symbol}/${ls.symbol}`, owner);
        const onBehalf = lc(args.onBehalf ?? args.borrower);
        if (onBehalf !== W) continue;
        if (name === 'Supply') add(id, L, await units(L, args.assets)); else if (name === 'Withdraw') add(id, L, -await units(L, args.assets));
        else if (name === 'Borrow') add(id, L, -await units(L, args.assets)); else if (name === 'Repay') add(id, L, await units(L, args.assets));
        else if (name === 'SupplyCollateral') add(id, C, await units(C, args.assets)); else if (name === 'WithdrawCollateral') add(id, C, -await units(C, args.assets));
        else if (name === 'Liquidate') { add(id, L, await units(L, args.repaidAssets) + await units(L, args.badDebtAssets)); add(id, C, -await units(C, args.seizedAssets)); notes.push('Liquidation'); }
        kinds.add('position'); continue;
      }
      // Fluid vault (T1: tokens from the Liquidity layer; smart vaults: DEX shares, so the position takes the wallet's token flows)
      if (fluidNft) {
        // The Liquidity events of this change stand between the vault's previous change and this one, or (some vault types
        // write their own event first) right after it.
        const change = (l: (typeof logs)[number]) => l.d?.name === 'LogOperate' && l.d.address === a && 'nftId_' in l.d.args, free = (i: number, user: string) => { const q = logs[i]!.d; return !usedLiquidity.has(i) && q?.name === 'LogOperate' && 'exchangePricesAndConfig' in q.args && lc(q.args.user) === user; };
        let first = at, last = at + 1; while (first > 0 && !change(logs[first - 1]!)) first--; while (last < logs.length && !change(logs[last]!)) last++;
        const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i), before = range(first, at).filter(i => free(i, a)), taken = before.length ? before : range(at + 1, last).filter(i => free(i, a));
        // A side the Liquidity layer does not know under the vault's own name is a pool share. The pool is the contract
        // whose own event carries exactly that number of shares, and its Liquidity events before it give the coins.
        const has = (field: 'supplyAmount' | 'borrowAmount') => taken.some(i => BigInt(logs[i]!.d!.args[field] as bigint) !== 0n), sides = [[args.colAmt_, 'supplyAmount'], [args.debtAmt_, 'borrowAmount']] as [bigint, 'supplyAmount' | 'borrowAmount'][];
        const shares = sides.filter(([amount, field]) => BigInt(amount) !== 0n && !has(field)).map(([amount]) => BigInt(amount) < 0n ? -BigInt(amount) : BigInt(amount));
        let unknownPool = !taken.length && !shares.length;
        for (const amount of shares) {
          const word = amount.toString(16).padStart(64, '0'), own = (i: number) => ([] as string[]).concat(logs[i]!.raw.data.slice(2).match(/.{64}/g) ?? []).includes(word);
          const paid = range(0, logs.length).filter(i => i !== at && own(i) && range(0, i).some(j => free(j, logs[i]!.raw.address))).sort((x, y) => Math.abs(x - at) - Math.abs(y - at))[0];
          if (paid === undefined) { unknownPool = true; continue; }
          const pool = logs[paid]!.raw.address; let from = paid; while (from > 0 && logs[from - 1]!.raw.address !== pool) from--;
          taken.push(...range(from, paid).filter(i => free(i, pool)));
        }
        const id = loc(`fluid-nft-${fluidNft}`, `Fluid vault ${a.slice(0, 10)} #${fluidNft}`, 'Fluid', taken.length && !shares.length ? 'lending' : 'smart-vault');
        if (shares.length) ctx.locations.get(id)!.kind = 'smart-vault';
        for (const i of taken) {
          usedLiquidity.add(i); const q = logs[i]!.d!, token = coinOf(q.args.token);
          const s = await units(token, q.args.supplyAmount), b = await units(token, q.args.borrowAmount);
          if (s) add(id, token, s); if (b) add(id, token, -b);
        }
        if (unknownPool) poolVaults.add(id);
        kinds.add('position'); continue;
      }
      // ERC-7540 redemption request (e.g. sUSDai unstake queue): shares wait in the queue and keep their value until paid out.
      if (name === 'RedeemRequest' && lc(args.owner) === W) {
        const id = loc(`redeem:${a}`, `${(await reads.token(a)).symbol} redemption pending`, 'Redemption', 'redemption');
        add(id, a, Number(args.shares as bigint) / 10 ** (await reads.token(a)).decimals); kinds.add('position'); continue;
      }
      if (name === 'Withdraw' && 'owner' in args && 'receiver' in args && lc(args.owner) === W && !vaultShareMoves.has(a) && ctx.locations.has(`redeem:${a}`)) {
        add(`redeem:${a}`, a, -Number(args.shares as bigint) / 10 ** (await reads.token(a)).decimals); kinds.add('position'); continue;
      }
      if (name === 'OFTSent' || name === 'OFTReceived') { kinds.add('bridge'); bridgeGuid = lc(args.guid); continue; }
      if (name === 'DepositForBurn' || name === 'MintAndWithdraw') { kinds.add('bridge'); continue; }
      if (name === 'Claimed' && lc(args.user) === W) { kinds.add('reward'); continue; }
    }
  }
  // Uniswap v4 liquidity (PositionManager NFT, id = the ModifyLiquidity salt). Tokens the wallet pays in or takes out
  // (liquidity and collected fees) move between the wallet and the position. Only transactions the wallet sent with no
  // pool swap, so a router swap that passes a third party's liquidity change is not mistaken for the wallet's own.
  const v4 = uniswapV4Contracts(net);
  if (!failed && v4 && item.tx.from === W && !logs.some(({ raw }) => lc(raw.address) === v4.poolManager && raw.topics[0] === V4_SWAP)) {
    const ids = [...new Set(logs.filter(({ raw }) => lc(raw.address) === v4.poolManager && raw.topics[0] === V4_MODIFY_LIQUIDITY && raw.topics.length === 3 && lc(`0x${raw.topics[2]!.slice(26)}`) === v4.positionManager && raw.data.length >= 2 + 64 * 4)
      .map(({ raw }) => BigInt(`0x${raw.data.slice(2 + 64 * 3, 2 + 64 * 4)}`).toString()))];
    if (ids.length) {
      const flows = [...deltas].filter(([k]) => { const s = splitKey(k); return s.location === 'wallet' && s.token !== 'native'; });
      for (const nft of ids) {
        const id = loc(`univ4:${nft}`, `Uniswap v4 liquidity #${nft}`, 'Uniswap v4', 'lp');
        if (logs.some(({ raw }) => lc(raw.address) === v4.positionManager && raw.topics.length === 4 && raw.topics[0] === NFT_TRANSFER && BigInt(raw.topics[1]!) === 0n && lc(`0x${raw.topics[2]!.slice(26)}`) === W && BigInt(raw.topics[3]!).toString() === nft)) opened.push(id);
        for (const [k, v] of flows) add(id, splitKey(k).token, -v / ids.length);
      }
      kinds.add('position');
    }
  }
  // Uniswap v3 liquidity (NonfungiblePositionManager NFT): the same, keyed by the tokenId in its position events.
  const v3Manager = v3Deployments[net]?.v3Manager.toLowerCase();
  if (!failed && v3Manager && item.tx.from === W && !logs.some(({ raw }) => raw.topics[0] === V3_SWAP)) {
    const events = logs.filter(({raw}) => lc(raw.address) === v3Manager && V3_POSITION_EVENTS.has(raw.topics[0] ?? '') && raw.topics.length >= 2);
    const ids = [...new Set(events.map(({raw}) => BigInt(raw.topics[1]!).toString()))];
    if (ids.length) {
      const flows = [...deltas].filter(([k]) => { const s = splitKey(k); return s.location === 'wallet' && s.token !== 'native'; });
      const transfers = logs.flatMap(({d}) => d?.name === 'Transfer' && d.topics === 3 && (lc(d.args.from) === W || lc(d.args.to) === W) ? [d] : []);
      for (const nft of ids) {
        const venue = net === 'plasma' ? 'Oku · Uniswap v3' : 'Uniswap v3';
        const id = loc(`univ3:${nft}`, `${venue} liquidity #${nft}`, venue, 'lp');
        if (net === 'plasma') notes.push(`Oku · Uniswap v3 position #${nft}.`);
        if (logs.some(({raw}) => lc(raw.address) === v3Manager && raw.topics.length === 4 &&
          raw.topics[0] === NFT_TRANSFER && BigInt(raw.topics[1]!) === 0n &&
          lc('0x' + raw.topics[2]!.slice(-40)) === W && BigInt(raw.topics[3]!).toString() === nft)) opened.push(id);
        if (ids.length === 1) {
          for (const [k, v] of flows) add(id, splitKey(k).token, -v);
          continue;
        }
        // A multicall can move different amounts for each NFT. Match actual
        // transfers to IncreaseLiquidity / Collect amounts, never split evenly.
        for (const {raw} of events) {
          if (BigInt(raw.topics[1]!).toString() !== nft || raw.data.length !== 194) continue;
          const deposit = raw.topics[0] === V3_INCREASE;
          if (!deposit && raw.topics[0] !== V3_COLLECT) continue;
          for (const offset of [66,130]) {
            const amount = BigInt('0x' + raw.data.slice(offset,offset + 64));
            if (!amount) continue;
            const i = transfers.findIndex(t => t.args.value === amount && lc(deposit ? t.args.from : t.args.to) === W && !ctx.isSpam(t.address));
            if (i < 0) { notes.push('Unmatched V3 liquidity transfer'); continue; }
            const [transfer] = transfers.splice(i,1);
            add(id,transfer.address,(deposit ? 1 : -1) * await units(transfer.address,amount));
          }
        }
      }
      kinds.add('position');
    }
  }
  if (!failed && net === 'monad') {
    const staking = stakingMoves(item.receipt.logs, W, item.tx.from === W ? Number(BigInt(item.tx.value)) / 1e18 : 0);
    for (const m of staking) { if (m.stake) add(loc(`monad-stake:${m.validator}`, `Staked MON, validator ${m.validator}`, 'Monad staking'), ctx.wrappedNative, m.stake); add('wallet', 'native', m.coin); }
    if (staking.length) kinds.add(staking.some(m => m.reward) ? 'reward' : 'position');
  }
  // Options sold at Rysk: the coins behind them are locked in the seller's own vault until the option ends. What the vault
  // kept and did not give back went to the buyer.
  let option: InterpretedTx['option'];
  for (const m of failed ? [] : optionMoves(net, item.receipt.logs, W)) {
    const id = loc(`rysk:${m.vault}`, `Money locked behind option ${m.vault}`, 'Rysk', 'held');
    if (m.kind === 'locked') { add(id, m.token, await units(m.token, m.amount)); option ??= 'sold'; }
    else {
      const kept = await reads.optionVault(net, W, m.vault, item.block - 1); option = 'ended';
      if (kept) for (const [token, raw] of kept) add(id, token, -await units(token, raw)); else notes.push('The money behind the option could not be read');
    }
    kinds.add('position');
  }
  // Yieldbasis: one position for each market, wherever its shares are, counted in the coin that was put in.
  const yieldbasis = failed ? null : await ctx.yieldbasis?.moves(item), passed = yieldbasis?.passed ?? new Set<string>();
  for (const c of yieldbasis?.changes ?? []) { const p = ctx.yieldbasis!.place(c.location); add(loc(p.id, p.label, p.protocol, p.kind), c.token, c.amount); }
  for (const kind of yieldbasis?.kinds ?? []) kinds.add(kind);
  for (const party of yieldbasis?.parties ?? []) counterparties.add(party);
  notes.push(...yieldbasis?.notes ?? []);
  // Reward claims: a claim event that names the wallet, or a claim function from a protocol's description, in a transaction where the wallet pays nothing out.
  const padded = `0x${W.slice(2).padStart(64, '0')}`;
  if (!failed && (rewardClaim(net, item.tx.to, item.tx.input) || logs.some(({ raw }) => REWARD_TOPICS.has((raw.topics[0] ?? '0x') as Hex) && raw.topics.slice(1).includes(padded)))
    && ![...deltas].some(([k, v]) => { const s = splitKey(k); return s.location === 'wallet' && s.token !== 'native' && v < 0; })) kinds.add('reward');
  // Gas and native value
  const fromWallet = item.tx.from === W;
  let gasNative = 0;
  const arcFlow = net === 'arc' && deltas.has(holdingKey(net, 'wallet', 'native'));
  if (fromWallet) {
    // Base and Optimism (OP Stack) charge the Ethereum data fee apart from the gas used (receipt `l1Fee`).
    gasNative = Number(BigInt(item.receipt.gasUsed) * BigInt(item.receipt.effectiveGasPrice ?? item.tx.gasPrice ?? '0x0') + BigInt(item.receipt.l1Fee ?? '0x0')) / 1e18;
    add('wallet', 'native', -gasNative);
    if (!failed && !arcFlow && BigInt(item.tx.value) > 0n && item.tx.to !== W) add('wallet', 'native', -Number(BigInt(item.tx.value)) / 1e18);
  } else if (!failed && !arcFlow && item.tx.to === W && BigInt(item.tx.value) > 0n) add('wallet', 'native', Number(BigInt(item.tx.value)) / 1e18);
  for (const [k, v] of deltas) if (Math.abs(v) < 1e-12) deltas.delete(k);
  // Money the wallet moved out of a network built on the OP Stack arrives through that network's portal, days later.
  if (!failed && logs.some(({ raw }) => raw.topics[0] === PORTAL_PAID)) kinds.add('bridge');
  // ETH a Fluid position pays straight to the wallet leaves no transfer, only the Liquidity layer's own event.
  for (const { d } of failed ? [] : logs) if (d?.name === 'LogOperate' && 'exchangePricesAndConfig' in d.args && lc(d.args.token) === FLUID_ETH) {
    const { supplyAmount: s, borrowAmount: b } = d.args as { supplyAmount: bigint; borrowAmount: bigint };
    add('wallet', 'native', (s < 0n && lc(d.args.withdrawTo) === W ? Number(-s) / 1e18 : 0) + (b > 0n && lc(d.args.borrowTo) === W ? Number(b) / 1e18 : 0));
  }
  // Every coin the wallet paid or got here, ETH sent along included, moved into or out of the pool-share position.
  for (const [k, v] of poolVaults.size ? [...deltas] : []) {
    const { location, token } = splitKey(k); if (location !== 'wallet') continue;
    for (const id of poolVaults) add(id, token === 'native' ? ctx.wrappedNative : token, -(token === 'native' ? v + gasNative : v) / poolVaults.size);
  }
  const walletFlows = [...deltas].filter(([k]) => { const s = splitKey(k); return s.location === 'wallet' && s.token !== 'native' || passed.has(s.location); });
  const ins = walletFlows.filter(([, v]) => v > 0), outs = walletFlows.filter(([, v]) => v < 0);
  // Native coin sent with the transaction counts as a flow too (gas does not): a plain ETH payment to or from another
  // address is money in or out, not gas.
  const value = failed ? 0 : Number(BigInt(item.tx.value)) / 1e18;
  const nativeFlow = (deltas.get(holdingKey(net,'wallet','native')) ?? 0) + gasNative;
  const nativeOut = arcFlow ? nativeFlow < 0 : value > 0 && fromWallet && item.tx.to !== W;
  const nativeIn = arcFlow ? nativeFlow > 0 : value > 0 && !fromWallet && item.tx.to === W;
  // A transaction that only pays out, or only brings in, and carries a bridge message moved the coins between networks.
  const paysOut = !failed && (outs.length > 0 || nativeOut), bringsIn = !failed && (ins.length > 0 || nativeIn);
  const message = paysOut === bringsIn && !kinds.has('bridge') ? null : bridgeMessage(logs.map(l => l.raw), bringsIn && !paysOut ? 'delivered' : 'sent', net, moved);
  if (message) { kinds.add('bridge'); bridgeGuid ??= message.id?.toLowerCase(); otherNetwork = message.other ?? undefined; }
  else if (net === 'arbitrum' && paysOut !== bringsIn && counterparties.size === 1 && counterparties.has(HYPERLIQUID_BRIDGE)) { kinds.add('bridge'); otherNetwork = 'hyperliquid'; }
  let category: TxCategory;
  if (failed) category = 'Failed';
  else if (kinds.has('bridge')) category = 'Bridge';
  else if (kinds.has('reward') && ![...deltas].some(([k, v]) => v < -1e-12 && !(k === holdingKey(net, 'wallet', 'native') && v + gasNative > -1e-12))) category = 'Reward'; // also when it is paid as a deposit receipt (aUSDe from Merkl)
  else if (kinds.has('position')) category = 'Position';
  else if (kinds.has('reward')) category = 'Reward';
  else if ((ins.length || nativeIn) && (outs.length || nativeOut)) category = 'Swap';
  else if (outs.length && [...counterparties].every(c => c === ZERO || walletFlows.some(([k]) => splitKey(k).token === c) || ctx.locations.has(`redeem:${c}`))) category = 'Swap'; // wrap/unwrap or share burn: the token contract pays later or in another form
  else if (ins.length && [...counterparties].every(c => c === ZERO) && !fromWallet) category = 'Bridge'; // minted to the wallet by a relayer
  else if (outs.length) category = 'Transfer out';
  else if (ins.length && fromWallet) category = 'Swap'; // fill of an order placed in an earlier transaction
  else if (ins.length || nativeIn) category = 'Transfer in';
  else if (nativeOut) category = 'Transfer out';
  else if (spamSeen) category = 'Spam';
  else category = 'Gas only';
  return { network: net, hash: item.hash, block: item.block, index: item.index, timestamp: item.timestamp, category, gasNative, deltas, rates, opened, notes, ...(bridgeGuid ? { bridgeGuid } : {}), ...(otherNetwork ? { otherNetwork } : {}), ...(option ? { option } : {}),
    parties: [...counterparties].filter(c => c !== ZERO), ...(category === 'Spam' ? { spam: 'Only spam tokens moved' } : {}) };
}
