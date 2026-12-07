import {expect,it} from 'vitest';
import {configuredEthereumContracts,qualifyingLiquidity} from '../scripts/discover-morpho-missing-collateral';
const a='0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',b='0x1111111111111111111111111111111111111111';
it('matches exact Ethereum addresses across every category without using tickers or other chains',()=>{
 const known=configuredEthereumContracts({USDC:{ethereum:a,_category:'Stablecoin'},OTHER:{ethereum:b,_category:'Other'},SAVINGS:{ethereum:b.toUpperCase().replace('0X','0x'),_category:'Savings stablecoin'},BASE_ONLY:{base:'0x2222222222222222222222222222222222222222'},metadata:{_note:'No token'}});
 expect([...known].sort()).toEqual([a.toLowerCase(),b].sort());expect(known.has('0x2222222222222222222222222222222222222222')).toBe(false);
});
it('uses strictly greater than $1000 of loan-token liquidity in verified decimal units',()=>{
 expect(qualifyingLiquidity(1000000000n,6,1)?.qualifies).toBe(false);
 expect(qualifyingLiquidity(1000000001n,6,1)?.qualifies).toBe(true);
 expect(qualifyingLiquidity(500n*10n**18n,18,2)?.qualifies).toBe(false);
 expect(qualifyingLiquidity(501n*10n**18n,18,2)).toMatchObject({amount:501,usd:1002,qualifies:true});
 expect(qualifyingLiquidity(1000000000n,6,.99)).toMatchObject({usd:990,qualifies:false});
});
it('does not assume a stablecoin peg or turn unreadable prices into zero',()=>{
 for(const price of [undefined,null,0,-1,NaN,Infinity,'1'])expect(qualifyingLiquidity(2000000000n,6,price)).toBeNull();
 expect(qualifyingLiquidity(-1n,6,1)).toBeNull();expect(qualifyingLiquidity(200n,99,1)).toBeNull();
});
