import { encodeAbiParameters, keccak256, parseAbiParameters, type Address } from 'viem';
/** A small stand-in for Morpho's Read API. Routes not given here answer 404, as the real service does. */
export const WALLET = '0x1111111111111111111111111111111111111111', OTHER = '0x2222222222222222222222222222222222222222';
export const USDC = '0x3333333333333333333333333333333333333333', WETH = '0x4444444444444444444444444444444444444444';
export const FACTORY = '0x5555555555555555555555555555555555555555', ORACLE = '0x6666666666666666666666666666666666666666', IRM = '0x7777777777777777777777777777777777777777';
export const V1 = '0x8888888888888888888888888888888888888888', V2 = '0x9999999999999999999999999999999999999999';
export type Handler = (url: URL) => unknown;
export function marketRow(chainId = 1, lltv = 860000000000000000n) {
  const market_id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [USDC, WETH, ORACLE, IRM, lltv] as [Address, Address, Address, Address, bigint]));
  return { chain_id: chainId, market_id, loan_token: USDC, collateral_token: WETH, oracle_address: ORACLE, irm_address: IRM, lltv_wad: String(lltv) };
}
export const page = (data: unknown[], cursor: string | null = null) => ({ data, cursor });
export const positions = (data: unknown[], cursor: string | null = null, wallet = WALLET) => ({ params: { user_address: wallet }, ...page(data, cursor) });
export const vaultDetail = (address: string, chainId = 1) => ({ data: { chain_id: chainId, address, name: 'Test vault', factory_address: FACTORY, asset: { address: USDC } } });
export function morphoServer(routes: Record<string, Handler> = {}, chains = [1, 42161, 8453]) {
  const requests: URL[] = [];
  const base: Record<string, Handler> = {
    '/v0/chains': () => ({ data: chains.map(chain_id => ({ chain_id })) }),
    [`/v0/blue/users/${WALLET}/positions`]: () => positions([]),
    [`/v0/vaults-v1/users/${WALLET}/positions`]: () => positions([]),
    [`/v0/vaults-v2/users/${WALLET}/positions`]: () => positions([]),
    '/v0/vaults-v1': () => page([]), '/v0/vaults-v2': () => page([]),
    ...Object.fromEntries(chains.flatMap(id => [[USDC, 'USDC', 6, 1], [WETH, 'WETH', 18, 3000]].flatMap(([address, symbol, decimals, price]) => [
      [`/v0/tokens/${id}:${address}`, () => ({ data: { chain_id: id, address, name: symbol, symbol, decimals } })],
      [`/v0/tokens/${id}:${address}/price`, () => ({ data: { chain_id: id, address, price } })],
    ]))),
    ...routes,
  };
  const fetcher = (async (input: string) => {
    const url = new URL(input);
    requests.push(url);
    const result = await base[url.pathname]?.(url);
    if (result instanceof Response) return result;
    return result === undefined ? Response.json({ message: 'private backend detail' }, { status: 404 }) : Response.json(result);
  }) as unknown as typeof fetch;
  return { fetcher, requests, count: (path: string) => requests.filter(u => u.pathname === path).length };
}
