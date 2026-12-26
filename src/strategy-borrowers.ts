import type { Portfolio, Position, NetworkId } from './types';
export interface StrategyBorrower { rank: number; address: string; account: string; borrowedAmount: string; position?: Position; snapshot?: Portfolio; error?: string }
export interface StrategyBorrowerPage { status: 'ready'; jobId: string; marketId: string; blockNumber: string; checkedAt: string; entries: StrategyBorrower[]; nextOffset: number; hasMore: boolean; total: number; cookbook: { qualifying: number; synced: boolean; message?: string } }
export interface StrategyBorrowerLoading { status: 'loading'; jobId: string; marketId: string; progress: string }
export interface BorrowerCandidate { address: string; account: string; rawBorrowed: bigint; positionId?: string }
export interface BorrowerIndex { block: bigint; checkedAt: string; decimals: number; candidates: BorrowerCandidate[] }
export const borrowerProtocolId = (name: string, network: NetworkId) => ({ 'Lido Lend':network==='ethereum'?'lido-lend':undefined, Morpho:'morpho', Fluid:'fluid', Euler:'euler', Compound:'compound', 'Aave v3':'aave-v3', 'Aave Horizon':'aave-horizon', 'Aave v4':'aave-v4', Spark:'spark', HyperLend:'hyperlend', Venus:'venus', BENQI:'benqi', 'Compound v2':'compound-v2', 'Flux Finance':'flux', Moonwell:'moonwell', 'Lista DAO':'lista', 'Curve LlamaLend':'curve-llamalend' }[name]);
