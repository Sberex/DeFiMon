import { encodeAbiParameters, hexToBigInt, multicall3Abi, type Hex } from 'viem';
import { makeClient, type ChainClient } from '../rpc.js';
/**
 * Prices of Hyperliquid's coin markets, read on chain. HyperEVM has a read-only contract that gives the exchange's own
 * price of a coin market by its number (docs: "Interacting with HyperCore"), so no request to Hyperliquid's service is needed.
 */
const SPOT_PRICE = '0x0000000000000000000000000000000000000808', MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
export interface PricedMarket { name: string; index: number; /** Decimals of the traded coin's smallest order size; they set the scale of the price. */ sizeDecimals: number }
export async function chainSpotPrices(markets: PricedMarket[], client: Pick<ChainClient, 'readContract'> = makeClient('hyperevm')): Promise<{ coin: string; markPx: string | null }[]> {
  const answers = await client.readContract({ address: MULTICALL, abi: multicall3Abi, functionName: 'aggregate3', args: [markets.map(m => ({ target: SPOT_PRICE as Hex, allowFailure: true, callData: encodeAbiParameters([{ type: 'uint32' }], [m.index]) }))] });
  if (answers.length !== markets.length) throw new Error('HyperEVM returned an unreadable price list');
  return markets.map((m, i) => {
    const { success, returnData } = answers[i]!;
    // One 32-byte number. Anything else is no price, never a price of zero.
    if (!success || returnData.length !== 66) return { coin: m.name, markPx: null };
    const price = Number(hexToBigInt(returnData)) / 10 ** (8 - m.sizeDecimals);
    return { coin: m.name, markPx: price > 0 ? String(price) : null };
  });
}
