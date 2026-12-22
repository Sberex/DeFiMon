import {test,expect} from '@playwright/test';
import {example} from '../src/example';
import {LIDO_LEND as d} from '../server/deployments/lido-lend';
import type {ProtocolResult} from '../src/types';
test('Lido Lend vault appears in overview totals and protocol details with its native management link',async({page})=>{
 const protocol:ProtocolResult={id:'lido-lend',name:'Lido Lend',chain:'Ethereum',status:'ok',coverage:'Ethereum WETH vault and wstETH collateral.',balanceDiscoveryComplete:true,positions:[{id:`lido-lend-vault-${d.vault}`,label:'Lido Lend · WETH lending vault',marketAddress:d.vault,depositOnly:true,receiptTokens:[d.vault],assets:[{address:d.loan,symbol:'WETH',supplied:55,borrowed:0,priceUsd:2000,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,supplyRate:{apr:.05,note:'Current lending APR'}}],suppliedUsd:110000,debtUsd:0,healthFactor:null,risk:'no-debt',notes:['Receipt shares are excluded from wallet totals.']}]};
 const data={...structuredClone(example),protocols:[protocol],wallets:[],uniswap:[]};
 await page.addInitScript(()=>localStorage.setItem('defimon.ui.institutional.v1',JSON.stringify({view:'protocol',columns:[]})));
 await page.route('**/api/portfolio/*',r=>r.fulfill({json:data}));
 await page.route('**/api/rewards/*',r=>r.fulfill({json:{address:data.address,status:'ok',aprStatus:'ok',networks:[]}}));
 await page.route('**/api/safety-grades',r=>r.fulfill({json:{schemaVersion:1,grades:[]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(data.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await expect(page.locator('.summary.primary>strong')).toHaveText('$110,000.00');
 const card=page.locator('.protocol.lido-lend');
 await expect(card).toBeVisible();await expect(card).toContainText('Lido Lend');
 await expect(card.getByRole('link',{name:'Lido Lend · WETH lending vault',exact:true})).toHaveAttribute('href',d.url);
 await expect(card.getByText('55',{exact:true})).toBeVisible();
});
