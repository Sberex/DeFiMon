import { sameLogo } from './ProtocolLogo';
import './styles/protocols.css';

/** Protocols DeFiMon reads for a wallet, in display order. Each has a logo in public/protocol-logos, its own or that of `sameLogo`. */
const protocols: { id: string; name: string; reads: string }[] = [
  { id: 'aave-v3', name: 'Aave v3', reads: 'Reader built · verification pending' },
  { id: 'aave-v4', name: 'Aave v4', reads: 'Lending + tokenized deposits' },
  { id: 'morpho', name: 'Morpho', reads: 'Markets + vault deposits' },
  { id: 'midnight', name: 'Morpho Midnight', reads: 'Fixed-rate loans and deposits with an end date' },
  { id: 'compound', name: 'Compound', reads: 'Reader built · verification pending' },
  { id: 'fluid', name: 'Fluid', reads: 'Vaults, lending deposits, pool shares' },
  { id: 'euler', name: 'Euler', reads: 'EVK vaults + subaccount loans' },
  { id: 'spark', name: 'Spark', reads: 'Lending markets + savings vaults' },
  { id: 'hyperlend', name: 'HyperLend', reads: 'Core pool + HyperLoop positions · HyperEVM' },
  { id: 'venus', name: 'Venus', reads: 'Core pool, groups of similar coins, VAI loans, XVS · BNB Chain, Ethereum, Arbitrum' },
  { id: 'benqi', name: 'BENQI', reads: 'Core markets + QI rewards · Avalanche' },
  { id: 'moonwell', name: 'Moonwell', reads: 'Core markets with their losses · Base' },
  { id: 'flux', name: 'Flux Finance', reads: 'Loans against OUSG · Ethereum' },
  { id: 'compound-v2', name: 'Compound v2', reads: 'The older markets, closed for new loans · Ethereum' },
  { id: 'cooler', name: 'Cooler Loans', reads: 'Loans in USDS against gOHM, closed by time and not by a price · Ethereum' },
  { id: 'curvance', name: 'Curvance', reads: 'Markets of two coins, with deposits, pledged coins and loans · Monad' },
  { id: 'dolomite', name: 'Dolomite', reads: 'The balance of a wallet and each of its borrow positions, also those in vaults · Ethereum, Arbitrum' },
  { id: 'lido-lend', name: 'Lido Lend', reads: 'Integration in progress' },
  { id: 'sky', name: 'Sky', reads: 'Savings + USDS reward deposits · Ethereum' },
  { id: 'ethena', name: 'Ethena', reads: 'ENA / USDe staking + locked shares · Ethereum' },
  { id: 'hyperliquid', name: 'Hyperliquid', reads: 'Trading positions, vaults, coins, lending and staking' },
  { id: 'lighter', name: 'Lighter', reads: 'Trading positions, coins, pools, staked LIT · both networks' },
  { id: 'aster', name: 'Aster', reads: 'Trading positions, coins, staked ASTER and the pool ALP' },
  { id: 'arcus', name: 'Arcus', reads: 'Trading positions, coins and pTokens' },
  { id: 'gmx', name: 'GMX', reads: 'Trading positions, GM and GLV pools, staked GMX · Arbitrum and Avalanche' },
  { id: 'boros', name: 'Boros', reads: 'Rate swaps, their money and rate pools' },
  { id: 'veranta', name: 'Veranta', reads: 'Trading positions, avUSDC' },
  { id: 'risex', name: 'RISEx', reads: 'Trading positions and coins' },
  { id: 'nado', name: 'Nado', reads: 'Trading positions, coins, loans and the pool NLP' },
  { id: 'polymarket', name: 'Polymarket Perps', reads: 'Trading positions. Bets are not covered' },
  { id: 'gains', name: 'Gains', reads: 'Pool shares: gUSDC, gDAI, gETH, gGNS, gBTCUSD · Arbitrum, Base, Polygon' },
  { id: 'ostium', name: 'Ostium', reads: 'Pool shares: OLP · Arbitrum' },
  { id: 'rysk', name: 'Rysk', reads: 'V12 options, shares of Accumulator and Premium · Ethereum, HyperEVM' },
  { id: 'lista', name: 'Lista DAO', reads: 'Integration in progress' },
  { id: 'curve-llamalend', name: 'Curve LlamaLend', reads: 'Loans + lending vaults · Ethereum, Arbitrum' },
  { id: 'uniswap', name: 'Uniswap v2 / v3 / v4', reads: 'v2 LP tokens + v3/v4 liquidity NFTs' },
  { id: 'pancakeswap', name: 'PancakeSwap', reads: 'Pool shares, v3 positions, farms, Infinity' },
  { id: 'curve', name: 'Curve', reads: 'Pool shares in the wallet and in gauges' },
  { id: 'aero', name: 'Aero', reads: 'Slipstream positions, Basic pool shares, gauges' },
  { id: 'aerodrome', name: 'Aerodrome', reads: 'Older pools and gauges · Base' },
  { id: 'velodrome', name: 'Velodrome', reads: 'Older pools and gauges · Optimism' },
  { id: 'sushiswap', name: 'SushiSwap', reads: 'v2 pool shares + v3 positions' },
  { id: 'quickswap', name: 'QuickSwap', reads: 'v2 pool shares, v3 positions and its farm · Polygon' },
  { id: 'project-x', name: 'Project X', reads: 'Price-range positions · HyperEVM' },
  { id: 'hyperswap', name: 'HyperSwap', reads: 'v2 pool shares + v3 positions · HyperEVM' },
  { id: 'nest', name: 'nest', reads: 'Price-range positions · HyperEVM' },
  { id: 'metric', name: 'Metric', reads: 'Bins around an outside price' },
  { id: 'balancer', name: 'Balancer', reads: 'Closed: what is left in pools and gauges' },
  { id: 'lfj', name: 'LFJ', reads: 'Pools of bins · Avalanche, Arbitrum' },
  { id: 'pharaoh', name: 'Pharaoh', reads: 'Pools of bins (DLMM) · Avalanche' },
  { id: 'convex', name: 'Convex', reads: 'Staked Curve pool shares + rewards · Ethereum' },
  { id: 'stake-dao', name: 'Stake DAO', reads: 'Staked Curve pool shares + rewards' },
  { id: 'yieldbasis', name: 'Yieldbasis', reads: 'BTC and ETH shares, Hybrid Vaults, locked YB · Ethereum' },
  { id: 'pendle', name: 'Pendle', reads: 'Liquidity pools + PT / YT wallet tokens' },
];
/** What Simple view gives, shown before and after a wallet is checked. */
export const simpleViewNote = 'Simple view answers four questions about your DeFi money in everyday words: what you have, whether it earns, what could go wrong, and what is left if prices fall.';
const Logo = ({ id }: { id: string }) => <span className={`tile-logo ${id}`}><img src={`${import.meta.env.BASE_URL}protocol-logos/${sameLogo[id] ?? id}.webp`} alt="" width={34} height={34} loading="lazy" decoding="async" /></span>;

/** Wallet overview: each protocol with what is read there. */
export const ProtocolTiles = () => <div className="protocol-tiles">{protocols.map(p => <div key={p.id}><Logo id={p.id} /><strong>{p.name}</strong><small>{p.reads}</small></div>)}</div>;

/** Simple view: the same logos with names only, because versions of Uniswap and the reading details are terms for experts. */
export const ProtocolIcons = () => <section className="protocol-icons" aria-label="Supported protocols"><h3>Supported protocols</h3><ul>{protocols.map(p => <li key={p.id}><Logo id={p.id} /><span>{p.name.replace(/ v2.*/, '')}</span></li>)}</ul></section>;
