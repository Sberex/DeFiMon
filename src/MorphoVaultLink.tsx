import {Arrow} from './Arrow';
import {isAddress,zeroAddress} from 'viem';
import type {NetworkId} from './types';
import {vaultDeployments,vaultPageHref} from './morpho-vault-actions';
/** A vault's address and network identify its transaction page; wallet roles do not. */
export function MorphoVaultLink({network,vault}:{network:NetworkId;vault?:string}){
 if(!vault||!vaultDeployments[network]||!isAddress(vault,{strict:false})||vault.toLowerCase()===zeroAddress)return null;
 return <a className="vault-action-link" href={vaultPageHref(network,vault,import.meta.env.BASE_URL)} target="_blank" rel="noreferrer">Deposit / Withdraw<Arrow /></a>;
}
