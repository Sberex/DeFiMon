import {test,expect,type Page} from '@playwright/test';
import {encodeFunctionData,encodeFunctionResult,zeroAddress,type Address} from 'viem';
import {SHOWN_FIRST,walletApps} from '../src/wallet-apps';
import {vaultDeployments,vaultActionAbi,type VaultActionSnapshot,type VaultActionQuote} from '../src/morpho-vault-actions';
const vault='0xF03F45AFB809412649Bfb879105517e39e28d406',account='0x5cA1ab1e0000000000000000000000000000beef',asset='0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',d=vaultDeployments.ethereum!;
const start=Math.floor(Date.now()/1000);
const base:VaultActionSnapshot={network:'ethereum',chainId:1,vault,version:1,factory:d.v1[0],bundle:d.bundle,name:'Sberex USDC',asset,symbol:'USDC',decimals:6,shareDecimals:18,owner:account,curator:account,block:'100',timestamp:start,account:zeroAddress,totalAssets:'100000000',totalSupply:String(100n*10n**18n),shares:String(10n*10n**18n),userAssets:'10000000',walletAssets:'100000000',maxDeposit:'1000000000',maxWithdraw:'10000000',depositAllowed:true,withdrawAllowed:true,apr:0,rateNote:'Current verified vault lending APR.'};
async function setup(page:any,version:1|2=1){
 const selectors=Object.fromEntries(['isMetaMorpho','isVaultV2','asset','decimals','allowance','approve','adaptersLength','liquidityAdapter'].map(fn=>{const args=fn==='isMetaMorpho'||fn==='isVaultV2'?[vault]:fn==='allowance'?[account,d.bundle]:fn==='approve'?[d.bundle,0n]:[];return [encodeFunctionData({abi:vaultActionAbi,functionName:fn as any,args:args as any}).slice(0,10),fn];}));
 const results={isMetaMorpho:encodeFunctionResult({abi:vaultActionAbi,functionName:'isMetaMorpho',result:true}),isVaultV2:encodeFunctionResult({abi:vaultActionAbi,functionName:'isVaultV2',result:true}),asset:encodeFunctionResult({abi:vaultActionAbi,functionName:'asset',result:asset}),decimals:encodeFunctionResult({abi:vaultActionAbi,functionName:'decimals',result:6}),approve:encodeFunctionResult({abi:vaultActionAbi,functionName:'approve',result:true}),adaptersLength:encodeFunctionResult({abi:vaultActionAbi,functionName:'adaptersLength',result:0n}),liquidityAdapter:encodeFunctionResult({abi:vaultActionAbi,functionName:'liquidityAdapter',result:zeroAddress})};
 await page.addInitScript(({selectors,results,account,bundle,vault,start}:any)=>{
  const w=window as any;w.mockAllowance='0';w.sent=[];w.walletRequests=[];w.simulations=[];w.rejectSend=false;w.failSimulation=false;const listeners:any={};
  w.emitWallet=(name:string,values:any)=>listeners[name]?.(values);w.ethereum={on:(name:string,fn:any)=>{listeners[name]=fn;},removeListener:()=>{},request:async({method,params}:any)=>{
   w.walletRequests.push(method);
   if(method==='eth_requestAccounts'||method==='eth_accounts')return [account];if(method==='eth_chainId')return '0x1';if(method==='wallet_switchEthereumChain')return null;
   if(method==='eth_blockNumber')return '0x64';
   if(method==='eth_getBlockByNumber')return {number:'0x64',timestamp:'0x'+start.toString(16),hash:'0x'+'1'.repeat(64),transactions:[],gasLimit:'0x1c9c380',gasUsed:'0x0',baseFeePerGas:'0x1'};
   if(method==='eth_getCode')return '0x6001';
   if(method==='eth_call'){
    if(params[0].to.toLowerCase()===bundle.toLowerCase()){w.simulations.push(params[0]);if(w.failSimulation)throw {code:3,message:'Vault reverted'};return '0x';}
    const name=selectors[params[0].data.slice(0,10)];if(name==='decimals'&&params[0].to.toLowerCase()===vault.toLowerCase())return '0x'+(18).toString(16).padStart(64,'0');if(name==='allowance')return '0x'+BigInt(w.mockAllowance).toString(16).padStart(64,'0');return results[name];
   }
   if(method==='eth_sendTransaction'){
    if(w.rejectSend)throw {code:4001,message:'User rejected'};
    w.sent.push(params[0]);if(selectors[params[0].data.slice(0,10)]==='approve')w.mockAllowance=BigInt('0x'+params[0].data.slice(-64)).toString();
    return '0x'+String(w.sent.length).padStart(64,'0');
   }
   if(method==='eth_getTransactionReceipt')return {transactionHash:params[0],transactionIndex:'0x0',blockHash:'0x'+'1'.repeat(64),blockNumber:'0x64',from:account,to:bundle,cumulativeGasUsed:'0x5208',gasUsed:'0x5208',effectiveGasPrice:'0x1',logs:[],logsBloom:'0x'+'0'.repeat(512),contractAddress:null,status:'0x1',type:'0x2'};
   throw Error('Unexpected provider request '+method);
  }};
 },{selectors,results,account,bundle:d.bundle,vault,start});
 const snapshot=(a:string|null)=>({...base,version,factory:version===1?d.v1[0]:d.v2,account:(a??zeroAddress) as Address,...(version===2?{maxDeposit:null,maxWithdraw:null}:{})});
 await page.route('**/api/morpho-vaults/ethereum/**',async(r:any)=>{
  const url=new URL(r.request().url());
  if(url.pathname.endsWith('/quote')){
   const input=r.request().postDataJSON(),shares=BigInt(input.amount)*10n**12n,limit=input.mode==='deposit'?(shares*10000n+10049n)/10050n:(shares*10050n+9999n)/10000n;
   const q:VaultActionQuote={snapshot:snapshot(input.account),mode:input.mode,assets:input.amount,previewShares:String(shares),limitShares:String(limit),maxSharePriceE27:input.mode==='deposit'?'1005000000000000':'0',deadline:start+300,approvalToken:input.mode==='deposit'?asset:vault,approvalAmount:input.mode==='deposit'?input.amount:String(limit),allowance:await page.evaluate(()=>(window as any).mockAllowance),slippageBps:50};
   await r.fulfill({json:q});return;
  }
  await r.fulfill({json:snapshot(url.searchParams.get('account'))});
 });
 await page.goto(`/?page=morpho-vault&network=ethereum&vault=${vault}`);
 await expect(page.getByRole('heading',{name:'Sberex USDC',exact:true})).toBeVisible();
}
test('standalone vault page requires wallet consent, previews exact approvals and submits deposit only after a separate confirmation',async({page})=>{
 await setup(page);expect(await page.evaluate(()=>(window as any).sent.length)).toBe(0);
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await page.getByRole('button',{name:'Connect Browser wallet',exact:true}).click();
 await expect(page.getByText('100 USDC',{exact:false}).first()).toBeVisible();
 await page.getByLabel('Amount (USDC)',{exact:true}).fill('1');await page.getByRole('button',{name:'Review deposit',exact:true}).click();
 await expect(page.getByRole('region',{name:'Transaction review'})).toContainText('Minimum shares received');
 await page.getByRole('button',{name:'Approve USDC',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Approval confirmed'})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).sent.length)).toBe(1);
 await page.getByRole('button',{name:'Review deposit',exact:true}).click();await page.getByRole('button',{name:'Confirm deposit',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Deposit confirmed'})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).sent.length)).toBe(2);expect(await page.evaluate(()=>(window as any).simulations.length)).toBe(1);
 await page.evaluate(()=>window.scrollTo(0,0));await page.getByRole('main').screenshot({path:'/tmp/morpho-vault-page-desktop.png'});
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'/tmp/morpho-vault-page-mobile.png',fullPage:true});
});
test('V2 zero maximum views do not block the form; withdrawal has a bounded share approval and cancellation remains recoverable',async({page})=>{
 await setup(page,2);await expect(page.getByText(/Vault V2 reports zero/)).toBeVisible();await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await page.getByRole('button',{name:'Connect Browser wallet',exact:true}).click();
 await page.getByRole('tab',{name:'Withdraw',exact:true}).click();await page.getByLabel('Amount (USDC)',{exact:true}).fill('1');await page.getByRole('button',{name:'Review withdrawal',exact:true}).click();
 await expect(page.getByRole('region',{name:'Transaction review'})).toContainText('Maximum shares spent');
 await page.evaluate(()=>{(window as any).rejectSend=true;});await page.getByRole('button',{name:'Approve vault shares',exact:true}).click();await expect(page.getByRole('alert')).toContainText('cancelled');expect(await page.evaluate(()=>(window as any).sent.length)).toBe(0);
 await page.evaluate(()=>{(window as any).rejectSend=false;});await page.getByRole('button',{name:'Review withdrawal',exact:true}).click();await page.getByRole('button',{name:'Approve vault shares',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Approval confirmed'})).toBeVisible();
 await page.getByRole('button',{name:'Review withdrawal',exact:true}).click();await page.evaluate(()=>{(window as any).failSimulation=true;});await page.getByRole('button',{name:'Confirm withdrawal',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('simulation could not complete');expect(await page.evaluate(()=>(window as any).sent.length)).toBe(1);
});
test('malformed vault routes cannot create signing controls',async({page})=>{
 await page.goto('/?page=morpho-vault&network=ethereum&vault=not-a-contract');await expect(page.getByRole('alert')).toContainText('Choose a supported');await expect(page.getByRole('button',{name:/Confirm deposit|Approve/})).toHaveCount(0);
});
test('Max preserves the exact Base WETH wallet balance when deposits are closed and respects positive capacity and withdrawal limits',async({page})=>{
 const baseVault='0x60f410c7D3783Dba1C5e840346A86adE8bAA086F',deployment=vaultDeployments.base!;
 let snapshot:VaultActionSnapshot={...base,network:'base',chainId:8453,vault:baseVault,factory:deployment.v1[1],bundle:deployment.bundle,name:'Sberex WETH Core',asset:'0x4200000000000000000000000000000000000006',symbol:'WETH',decimals:18,shareDecimals:18,walletAssets:'100000000000006',shares:'123456789012345678',userAssets:'123456789012345678',maxDeposit:'0',maxWithdraw:'0',depositAllowed:false,withdrawAllowed:false};
 let writes=0;
 await page.addInitScript(({account}:any)=>{(window as any).sent=[];(window as any).ethereum={on:()=>{},removeListener:()=>{},request:async({method}:any)=>{if(method==='eth_requestAccounts'||method==='eth_accounts')return [account];if(method==='eth_chainId')return '0x2105';if(method==='eth_sendTransaction')(window as any).sent.push(method);throw Error('Unexpected wallet request');}};},{account});
 await page.route('**/api/morpho-vaults/base/**',async r=>{if(r.request().method()!=='GET'){writes++;await r.fulfill({status:500,json:{error:'No quote expected'}});return;}const connected=new URL(r.request().url()).searchParams.has('account');await r.fulfill({json:{...snapshot,account:connected?account:zeroAddress}});});
 await page.goto(`/?page=morpho-vault&network=base&vault=${baseVault}`);
 await expect(page.getByRole('button',{name:'Max',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await page.getByRole('button',{name:'Connect Browser wallet',exact:true}).click();
 const input=page.getByLabel('Amount (WETH)',{exact:true}),max=page.getByRole('button',{name:'Max',exact:true});
 await expect(max).toBeEnabled();await max.click();await expect(input).toHaveValue('0.000100000000000006');
 await expect(page.getByText(/deposit capacity of 0 WETH/)).toBeVisible();await expect(page.getByRole('button',{name:'Review deposit',exact:true})).toBeDisabled();
 async function refresh(){await page.getByRole('button',{name:'Refresh balances',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Refreshing vault state'})).toHaveCount(0);}
 snapshot={...snapshot,maxDeposit:'50000000000000',depositAllowed:true};await refresh();await max.click();await expect(input).toHaveValue('0.00005');await expect(page.getByRole('button',{name:'Review deposit',exact:true})).toBeEnabled();
 snapshot={...snapshot,version:2,factory:deployment.v2,maxDeposit:null,maxWithdraw:null,withdrawAllowed:true};await refresh();await max.click();await expect(input).toHaveValue('0.000100000000000006');
 await page.getByRole('tab',{name:'Withdraw',exact:true}).click();await max.click();await expect(input).toHaveValue('0.123456789012345678');
 snapshot={...snapshot,version:1,factory:deployment.v1[1],maxWithdraw:'100000000000000000'};await refresh();await max.click();await expect(input).toHaveValue('0.1');
 snapshot={...snapshot,maxWithdraw:'0',withdrawAllowed:false};await refresh();await max.click();await expect(input).toHaveValue('0');await expect(page.getByRole('button',{name:'Review withdrawal',exact:true})).toBeDisabled();
 expect(writes).toBe(0);expect(await page.evaluate(()=>(window as any).sent)).toEqual([]);
});
test('wallet chooser deduplicates installed providers, connects only after selection and disconnects without restoring stale account events',async({page})=>{
 await setup(page);
 await page.evaluate(()=>{const w=window as any,original=w.ethereum;w.providers={};const svg='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');for(const [uuid,name,icon] of [['keplr','Keplr',`\n${svg}`],['phantom','Phantom',`data:image/png;base64,${'A'.repeat(70000)}`],['metamask','MetaMask','data:image/png;base64,AAAA'],['new','New wallet','https://example.com/picture.png']]){const provider={...original};w.providers[uuid!]=provider;for(let i=0;i<2;i++)window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail:{provider,info:{uuid,name,icon}}}));}});
 expect(await page.evaluate(()=>(window as any).walletRequests)).toEqual([]);
 await expect(page.getByRole('button',{name:'Connect MetaMask',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Connect wallet',exact:true});
 await expect(dialog).toBeVisible();await expect(dialog.locator('.vault-wallet-option')).toHaveCount(4);await expect(dialog.getByText('Installed',{exact:true})).toHaveCount(4);await expect(dialog.getByRole('button',{name:'Connect Browser wallet',exact:true})).toHaveCount(0);
 // Wallets of our list come first. A picture that is too large or broken is replaced by our logo, and one on another website is never loaded.
 const rows=dialog.locator('.vault-wallet-option');await expect(rows).toHaveText([/MetaMask/,/Phantom/,/Keplr/,/New wallet/]);
 await expect(rows.nth(0).locator('img')).toHaveAttribute('src',/wallet-logos\/metamask\.webp$/);await expect(rows.nth(1).locator('img')).toHaveAttribute('src',/wallet-logos\/phantom\.webp$/);await expect(rows.nth(2).locator('img')).toHaveAttribute('src',/^data:image\/svg\+xml,/);await expect(rows.nth(3).locator('.vault-wallet-icon')).toHaveText('N');
 await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();expect(await page.evaluate(()=>(window as any).walletRequests)).toEqual([]);
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await page.getByRole('button',{name:'Connect MetaMask',exact:true}).click();
 const accountButton=page.getByRole('button',{name:/Wallet account/});await expect(accountButton).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.getByLabel('Amount (USDC)',{exact:true}).fill('1');await page.getByRole('button',{name:'Review deposit',exact:true}).click();await expect(page.getByRole('region',{name:'Transaction review'})).toBeVisible();
 await accountButton.click();const menu=page.getByRole('dialog',{name:'Your wallet',exact:true});await expect(menu).toContainText('MetaMask · Ethereum');await expect(menu.getByRole('link',{name:'View on explorer'})).toHaveAttribute('href',`https://etherscan.io/address/${account}`);
 await page.setViewportSize({width:390,height:844});expect(await menu.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);await menu.screenshot({path:'/tmp/vault-wallet-account-mobile.png'});
 await menu.getByRole('button',{name:'Disconnect wallet',exact:true}).click();await expect(page.getByRole('button',{name:'Connect wallet',exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'Transaction review'})).toHaveCount(0);await expect(page.getByLabel('Amount (USDC)',{exact:true})).toHaveValue('');await expect(page.getByRole('button',{name:'Max',exact:true})).toBeDisabled();expect(await page.evaluate(()=>(window as any).sent)).toEqual([]);
 // The fixture's original provider can still emit account events after local disconnect.
 await page.evaluate(()=>{(window as any).emitWallet('accountsChanged',['0x5cA1ab1e0000000000000000000000000000beef']);});await expect(page.getByRole('button',{name:/Wallet account/})).toHaveCount(0);
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await expect(page.getByRole('dialog',{name:'Connect wallet',exact:true})).toBeVisible();await page.screenshot({path:'/tmp/vault-wallet-chooser-mobile.png',fullPage:true});
});
test('wallet connection can be retried after rejection and a closed pending request cannot reconnect the page',async({page})=>{
 await setup(page);
 await page.evaluate(()=>{const w=window as any,original=w.ethereum.request;w.rejectConnection=true;w.delayConnection=false;w.ethereum.request=async(args:any)=>{if(args.method==='eth_requestAccounts'){if(w.rejectConnection)throw {code:4001};if(w.delayConnection)return new Promise(resolve=>{w.finishConnection=()=>resolve(['0x5cA1ab1e0000000000000000000000000000beef']);});}return original(args);};});
 await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await page.getByRole('button',{name:'Connect Browser wallet',exact:true}).click();
 await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Connection declined');await page.evaluate(()=>{(window as any).rejectConnection=false;});await page.getByRole('button',{name:'Try again',exact:true}).click();await expect(page.getByRole('button',{name:/Wallet account/})).toBeVisible();
 await page.getByRole('button',{name:/Wallet account/}).click();await page.getByRole('button',{name:'Disconnect wallet',exact:true}).click();
 await page.evaluate(()=>{(window as any).delayConnection=true;});await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await page.getByRole('button',{name:'Connect Browser wallet',exact:true}).click();
 await expect(page.getByText('Continue in Browser wallet',{exact:true})).toBeVisible();await page.screenshot({path:'/tmp/vault-wallet-connecting-desktop.png',fullPage:true});await page.getByRole('button',{name:'Close wallet dialog',exact:true}).click();await page.evaluate(()=>{(window as any).finishConnection();});
 await expect(page.getByRole('button',{name:'Connect wallet',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:/Wallet account/})).toHaveCount(0);await expect(page.getByRole('button',{name:'Max',exact:true})).toBeDisabled();
});
const phone='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const link=`/?page=morpho-vault&network=ethereum&vault=${vault}`,fits=(page:Page)=>page.evaluate(()=>{const d=document.querySelector('dialog[open]')!;return d.scrollWidth<=d.clientWidth&&document.documentElement.scrollWidth<=innerWidth;});
test('a computer without a wallet gets the way to every wallet of the specification',async({page})=>{
 await page.route('**/api/morpho-vaults/ethereum/**',r=>r.fulfill({json:base}));
 await page.goto(link);await page.getByRole('button',{name:'Connect wallet to deposit',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Connect wallet',exact:true});await expect(dialog).toContainText('No wallet found in this browser');await expect(dialog.getByRole('link',{name:'Get MetaMask'})).toHaveAttribute('href','https://metamask.io/download');await expect(dialog.getByRole('link',{name:'Get Rabby Wallet'})).toHaveAttribute('href','https://rabby.io/');
 await expect(dialog.getByRole('link',{name:/^Get /})).toHaveCount(SHOWN_FIRST);await dialog.getByText('More wallets').click();await expect(dialog.getByRole('link',{name:/^Get /})).toHaveCount(walletApps.length);expect(await fits(page)).toBe(true);
 for(const img of await dialog.locator('.wallet-app-logo img').all()){await img.scrollIntoViewIfNeeded();await expect.poll(()=>img.evaluate((i:HTMLImageElement)=>i.naturalWidth)).toBe(96);}
 await page.getByRole('button',{name:'Close wallet dialog',exact:true}).click();await page.getByRole('button',{name:'Connect wallet',exact:true}).click();await page.keyboard.press('Escape');await expect(page.getByRole('button',{name:'Connect wallet',exact:true})).toBeFocused();
});
test('a phone opens the same vault in a wallet app, or copies the link for another one',async({browser})=>{
 const context=await browser.newContext({userAgent:phone,viewport:{width:320,height:700}}),page=await context.newPage();await page.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async(t:string)=>{(window as any).copied=t;}}});});
 await page.route('**/api/morpho-vaults/ethereum/**',r=>r.fulfill({json:base}));await page.goto(link);await page.getByRole('button',{name:'Connect wallet',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Connect wallet',exact:true});await expect(dialog.getByRole('link',{name:/^Open in /})).toHaveCount(5);await expect(dialog.getByRole('link',{name:'Open in MetaMask'})).toHaveAttribute('href',`https://link.metamask.io/dapp/app.sberex.com${link}`);await expect(dialog.getByRole('link',{name:/^Get /})).toHaveCount(0);
 for(const a of await dialog.getByRole('link').all())expect((await a.boundingBox())!.height).toBeGreaterThanOrEqual(44);expect(await fits(page)).toBe(true);
 await dialog.getByRole('button',{name:'Copy the link'}).click();await expect(dialog.getByRole('button',{name:'Link copied'})).toBeVisible();expect(await page.evaluate(()=>(window as any).copied)).toBe(`https://app.sberex.com${link}`);await context.close();
});
test('the browser of a wallet app shows its wallet by name, also when it comes late, and adds a missing network',async({browser})=>{
 const context=await browser.newContext({userAgent:phone,viewport:{width:390,height:844}}),page=await context.newPage();
 await page.route('**/api/morpho-vaults/ethereum/**',r=>r.fulfill({json:{...base,network:'base',chainId:8453,bundle:vaultDeployments.base!.bundle,factory:vaultDeployments.base!.v1[0]}}));await page.route('**/api/morpho-vaults/base/**',r=>r.fulfill({json:{...base,network:'base',chainId:8453,bundle:vaultDeployments.base!.bundle,factory:vaultDeployments.base!.v1[0],account:new URL(r.request().url()).searchParams.get('account')??zeroAddress}}));
 await page.goto(link.replace('network=ethereum','network=base'));await page.getByRole('button',{name:'Connect wallet',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Connect wallet',exact:true});await expect(dialog).toContainText('Open this page in your wallet app');
 await page.evaluate(account=>{const w=window as any,on:any={};let chain='0x1';w.known=['0x1'];w.asked=[];w.go=(id:string)=>{chain=id;on.chainChanged?.(id);};
  w.ethereum={isMetaMask:true,isTrust:true,on:(n:string,f:any)=>{on[n]=f;},removeListener(){},request:async({method,params}:any)=>{w.asked.push(method);if(method==='eth_chainId')return chain;if(method==='wallet_addEthereumChain'){w.known.push(params[0].chainId);return null;}if(method==='wallet_switchEthereumChain'){if(!w.known.includes(params[0].chainId))throw {code:-32603,data:{originalError:{code:4902}}};w.go(params[0].chainId);return null;}return [account];}};
  window.dispatchEvent(new Event('ethereum#initialized'));},account);
 await expect(dialog.getByRole('link')).toHaveCount(0);await expect(dialog.locator('.vault-wallet-option img')).toHaveAttribute('src',/wallet-logos\/trust\.webp$/);await dialog.getByRole('button',{name:'Connect Trust Wallet',exact:true}).click();
 const connected=page.getByRole('button',{name:/Wallet account/});await expect(connected).toBeVisible();expect(await page.evaluate(()=>(window as any).asked.filter((m:string)=>m.startsWith('wallet_')))).toEqual(['wallet_switchEthereumChain','wallet_addEthereumChain','wallet_switchEthereumChain']);await expect(page.getByRole('button',{name:'Review deposit',exact:true})).toBeVisible();
 // Another network closes the form, and the vault's own network opens it again without a new connection.
 await page.evaluate(()=>(window as any).go('0x1'));await expect(page.getByRole('status').filter({hasText:'Your wallet is on another network. Switch it to Base to go on.'})).toBeVisible();await expect(connected).toHaveCount(0);await expect(page.getByRole('button',{name:'Review deposit',exact:true})).toHaveCount(0);
 await page.evaluate(()=>(window as any).go('0x2105'));await expect(connected).toBeVisible();await expect(page.getByText('Your wallet is on another network')).toHaveCount(0);await context.close();
});
