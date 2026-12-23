import { encodeFunctionData, getAddress, isAddress, parseAbi, zeroAddress, type Address } from 'viem';
import type { NetworkId } from './types';
// morpho-org/sdks@139ecfe925f61b48b3f06c0eb9add6e5bc6717c4, morpho-ts/addresses.ts.
// Legacy Ethereum/Base V1 factory: sdks@c4c4a7e36a54f23394f3afe8b896c2540da0b39e.
// morpho-org/bundles@ba58e7a57a773a145218192ba30ac3ab6142b527: audited VaultBundlesV1.
export const vaultDeployments: Partial<Record<NetworkId,{ chainId:number; bundle:Address; v1:Address[]; v2:Address }>> = {
 // docs.morpho.org/get-started/resources/addresses/, Avalanche tab.
 avalanche:{chainId:43114,bundle:'0x3Dc2813eb41B09cE327Ca37ce296C579C0007f32',v1:[],v2:'0xf7b1d9e43BAeA3705f2B303693766ACbcfec6A55'},
 ethereum:{chainId:1,bundle:'0x02912516d49dE997db75B9D7858faAE59209650B',v1:['0x1897A8997241C1cD4bD0698647e4EB7213535c24','0xA9c3D3a366466Fa809d1Ae982Fb2c46E5fC41101'],v2:'0xA1D94F746dEfa1928926b84fB2596c06926C0405'},
 base:{chainId:8453,bundle:'0x2B08A911f48dE25A7e305D910Afb5597aBE8ea7B',v1:['0xFf62A7c278C62eD665133147129245053Bbf5918','0xA9c3D3a366466Fa809d1Ae982Fb2c46E5fC41101'],v2:'0x4501125508079A99ebBebCE205DeC9593C2b5857'},
 arbitrum:{chainId:42161,bundle:'0x5afAb0B2414E30c92a708234ea1b383Ce6317ED5',v1:['0x878988f5f561081deEa117717052164ea1Ef0c82'],v2:'0x6b46fa3cc9EBF8aB230aBAc664E37F2966Bf7971'},
 arc:{chainId:5042,bundle:'0x76c1dEefAe48523E14903085081Bda2999450b68',v1:[],v2:'0x3b0eefaBfa22ec7CF2c73877ac16e78D76749f12'},
 // morpho-org/sdks@1d8e389, morpho-ts/addresses.ts, HyperliquidMainnet.
 hyperevm:{chainId:999,bundle:'0xB5173417e28482c61C14A4C2e217b158fF0db666',v1:['0xec051b19d654C48c357dC974376DeB6272f24e53'],v2:'0xD7217E5687FF1071356C780b5fe4803D9D967da7'},
 // morpho-org/sdks@f9e59dd, morpho-ts/addresses.ts, RobinhoodMainnet. No Vault V1 factory on this chain.
 robinhood:{chainId:4663,bundle:'0xcC108538f36242D6E0d6B9255f6D9Ccd137D70Fe',v1:[],v2:'0x0FBad98595b0186dA120E41f77C102beb49f803c'},
 // morpho-org/sdks main (2026-12-23), morpho-ts/addresses.ts, PolygonMainnet.
 polygon:{chainId:137,bundle:'0x386ABE0188b7FADA897cE4dF9d72E8F57915B103',v1:['0xa9c87daB340631C34BB738625C70499e29ddDC98'],v2:'0xC11a53eE9B1eCc7a068D8e40F8F17926584F97Cf'},
 // morpho-org/sdks main (2026-12-23), morpho-ts/addresses.ts, OptimismMainnet.
 optimism:{chainId:10,bundle:'0x112088363eE4CcF3F37EaBD98FDDeEd98F0Be485',v1:['0x3Bb6A6A0Bc85b367EFE0A5bAc81c5E52C892839a'],v2:'0x6128b680b277Bf4Df80DFE9D8c55A498660870ef'},
 monad:{chainId:143,bundle:'0xcDDc5311A7ccDb2A7Bf97299149bE1D687F3C76e',v1:['0x33f20973275B2F574488b18929cd7DCBf1AbF275'],v2:'0x8B2F922162FBb60A6a072cC784A2E4168fB0bb0c'},
};
export const vaultActionAbi = parseAbi([
 'function asset() view returns(address)','function owner() view returns(address)','function curator() view returns(address)',
 'function name() view returns(string)','function symbol() view returns(string)','function decimals() view returns(uint8)',
 'function balanceOf(address) view returns(uint256)','function totalAssets() view returns(uint256)','function totalSupply() view returns(uint256)',
 'function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)',
 'function convertToAssets(uint256) view returns(uint256)','function previewDeposit(uint256) view returns(uint256)','function previewWithdraw(uint256) view returns(uint256)',
 'function maxDeposit(address) view returns(uint256)','function maxWithdraw(address) view returns(uint256)',
 'function canReceiveShares(address) view returns(bool)','function canSendShares(address) view returns(bool)',
 'function canSendAssets(address) view returns(bool)','function canReceiveAssets(address) view returns(bool)',
 'function adaptersLength() view returns(uint256)','function adapters(uint256) view returns(address)','function liquidityAdapter() view returns(address)',
 'function isMorphoMarketV1AdapterV2(address) view returns(bool)','function isMorphoVaultV1Adapter(address) view returns(bool)',
 'function isMetaMorpho(address) view returns(bool)','function isVaultV2(address) view returns(bool)',
]);
export const vaultBundleAbi = parseAbi([
 'function vaultBundlesV1Deposit(address vault,uint256 assets,uint256 maxSharePriceE27,(uint8 kind,bytes data) assetPermit,uint256 referralFeePct,address referralFeeRecipient,uint256 deadline) payable',
 'function vaultBundlesV1Withdraw(address vault,uint256 assets,uint256 shares,(uint256 value,uint256 nonce,uint256 deadline,uint8 v,bytes32 r,bytes32 s) sharesPermit,uint256 referralFeePct,address referralFeeRecipient,uint256 deadline)',
]);
export interface VaultActionSnapshot {
 network:NetworkId;chainId:number;vault:Address;version:1|2;factory:Address;bundle:Address;name:string;
 asset:Address;symbol:string;decimals:number;shareDecimals:number;owner:Address;curator:Address;
 block:string;timestamp:number;account:Address;totalAssets:string;totalSupply:string;shares:string;userAssets:string;walletAssets:string;
 maxDeposit:string|null;maxWithdraw:string|null;depositAllowed:boolean;withdrawAllowed:boolean;
 apr:number|null;rateNote:string;
}
export interface VaultActionQuote {
 snapshot:VaultActionSnapshot;mode:'deposit'|'withdraw';assets:string;previewShares:string;limitShares:string;maxSharePriceE27:string;deadline:number;
 approvalToken:Address;approvalAmount:string;allowance:string;slippageBps:number;
}
export const UINT256_MAX=(1n<<256n)-1n, RAY=10n**27n;
export const ceilDiv=(a:bigint,b:bigint)=>{if(b<=0n)throw Error('Invalid share quote');return (a+b-1n)/b;};
export function rawUint(value:unknown):bigint {
 if(typeof value!=='string'||!/^(0|[1-9]\d{0,77})$/.test(value)||BigInt(value)>UINT256_MAX)throw Error('Invalid raw token amount');return BigInt(value);
}
export function parseVaultPage(search:string) {
 const q=new URLSearchParams(search);if(q.get('page')!=='morpho-vault')return null;
 const network=q.get('network') as NetworkId,vault=q.get('vault');
 if(!vaultDeployments[network]||!vault||!isAddress(vault,{strict:false})||vault.toLowerCase()===zeroAddress)throw Error('Choose a supported Morpho network and vault address.');
 return {network,vault:getAddress(vault.toLowerCase())};
}
export function vaultPageHref(network:NetworkId,vault:string,base='/') {return `${base}?${new URLSearchParams({page:'morpho-vault',network,vault})}`;}
export function buildVaultAction(quote:VaultActionQuote) {
 const s=quote.snapshot,d=vaultDeployments[s.network];if(!d||d.chainId!==s.chainId||d.bundle.toLowerCase()!==s.bundle.toLowerCase())throw Error('Unverified transaction deployment');
 const assets=rawUint(quote.assets);if(assets===0n||!Number.isSafeInteger(quote.deadline)||quote.deadline<=0)throw Error('Invalid transaction quote');
 const data=quote.mode==='deposit'?encodeFunctionData({abi:vaultBundleAbi,functionName:'vaultBundlesV1Deposit',args:[s.vault,assets,rawUint(quote.maxSharePriceE27),{kind:0,data:'0x'},0n,zeroAddress,BigInt(quote.deadline)]}):encodeFunctionData({abi:vaultBundleAbi,functionName:'vaultBundlesV1Withdraw',args:[s.vault,assets,0n,{value:0n,nonce:0n,deadline:0n,v:0,r:`0x${'0'.repeat(64)}`,s:`0x${'0'.repeat(64)}`},0n,zeroAddress,BigInt(quote.deadline)]});
 return {from:s.account,to:d.bundle,data,value:'0x0' as const};
}

export const vaultAdapterFactories: Partial<Record<NetworkId,{market:Address;vault:Address}>> = {
 avalanche:{market:'0x9633D22Bb8F42f6f70DbbBe34c11EB9209769b8b',vault:'0xD8Ef7d1ED4d73EAB51c8550970A2d69f23E05cBe'},
 ethereum:{market:'0x32BB1c0D48D8b1B3363e86eeB9A0300BAd61ccc1',vault:'0xD1B8E2dee25c2b89DCD2f98448a7ce87d6F63394'},
 base:{market:'0x9a1B378C43BA535cDB89934230F0D3890c51C0EB',vault:'0xF42D9c36b34c9c2CF3Bc30eD2a52a90eEB604642'},
 arbitrum:{market:'0xeF84b1ecEbe43283ec5AF95D7a5c4D7dE0a9859b',vault:'0xD8Fc8a85779551e78B516da9f74061cb3b086793'},
 hyperevm:{market:'0xaEff6Ef4B7bbfbAadB18b634A8F11392CBeB72Be',vault:'0xdf5202e29654e02011611A086f15477880580CAc'},
 robinhood:{market:'0x79370Ed003CE325C088E530d5e8655c99c2993e1',vault:'0x7a91222F3f7B927bB8fb624593Ca86e111C2F85e'},
 polygon:{market:'0xc0006f52B38625C283dd2f972dD9B779A5851Dd0',vault:'0xEb174FEA51Da241eB3B516959B216e013de2888a'},
 optimism:{market:'0x71B299bDb52b6396429cd1E11c418324502CB434',vault:'0xEe9F7C64dD827ED7b5CAA2272936366FAca00CF3'},
 monad:{market:'0xa00666E86C7e2FA8d2c78d9481E687e098340180',vault:'0x9f3c0999425656fD189C69a8aD68cB64986D644A'},
 arc:{market:'0x6C2FF5114E45b50bc7195c2F1f87C98cbdad62Cc',vault:'0x77788033B22CEaB8D51Ec8F9dFD4a40E54F380B0'},
};

/** The audited bundle supports these two Vault V2 adapter families. */
export async function verifyVaultV2Adapters(network:NetworkId,vault:Address,read:(address:Address,fn:string,args?:any[])=>Promise<any>) {
 const factories=vaultAdapterFactories[network];if(!factories)throw Error('Unverified Vault V2 adapter factories');
 const count=await read(vault,'adaptersLength'),liquidity=await read(vault,'liquidityAdapter');
 if(typeof count!=='bigint'||count<0n||count>64n)throw Error('Unsupported Vault V2 adapter count');
 const adapters=await Promise.all(Array.from({length:Number(count)},(_,i)=>read(vault,'adapters',[BigInt(i)])));
 if(liquidity.toLowerCase()!==zeroAddress&&!adapters.some(a=>a.toLowerCase()===liquidity.toLowerCase()))adapters.push(liquidity);
 for(const adapter of adapters){
  const registered=await Promise.all([read(factories.market,'isMorphoMarketV1AdapterV2',[adapter]),read(factories.vault,'isMorphoVaultV1Adapter',[adapter])]);
  if(!registered.some(Boolean))throw Error('This Vault V2 uses an adapter outside the transaction bundle’s supported families.');
 }
}
