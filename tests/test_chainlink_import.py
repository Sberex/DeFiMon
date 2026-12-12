import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location('chainlink_import', pathlib.Path(__file__).resolve().parents[1] / 'scripts/discover-chainlink-prices.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def feed(base, name, address='0x'+'2'*40, quote='USD'):
    return {'name':base+' / '+quote,'assetName':name,'proxyAddress':address,'path':base.lower()+'-'+quote.lower(),'heartbeat':3600,'decimals':8,'feedCategory':'low','docs':{'baseAsset':base,'quoteAsset':quote,'productType':'Price'}}

class ChainlinkImportTests(unittest.TestCase):
    def test_same_ticker_is_not_asset_identity(self):
        config={'USDf':{'ethereum':'0x'+'1'*40},'USDF':{'bsc':'0x'+'3'*40}}
        metadata=[{'sources':{'USDf':{'name':'Falcon USD','url':'https://www.coingecko.com/en/coins/falcon-finance'},'USDF':{'name':'Aster USDF','url':'https://www.coingecko.com/en/coins/astherus-usdf'}}}]
        groups, skipped=module.discover(config,{'ethereum':[feed('USDf','Falcon USD')]},metadata)
        self.assertEqual(set(groups),{'USDf'})
        self.assertEqual(skipped[0]['asset'],'USDF')

    def test_direct_price_requires_contract_and_quote_conversion(self):
        config={'TOKEN':{'ethereum':'0x'+'1'*40}}
        metadata=[{'sources':{'TOKEN':{'name':'Token Name','url':'https://example.com'}}}]
        ratio=feed('TOKEN','Token Name',quote='ETH')
        self.assertFalse(module.discover(config,{'ethereum':[ratio]},metadata)[0])
        quote=feed('ETH','Ethereum','0x'+'3'*40)
        groups,_=module.discover(config,{'ethereum':[ratio,quote]},metadata)
        self.assertEqual(groups['TOKEN'][0]['quoteFeed']['address'],quote['proxyAddress'])
        stream={**feed('TOKEN','Token Name'),'proxyAddress':None}
        self.assertFalse(module.discover(config,{'ethereum':[stream]},metadata)[0])

    def test_pst_catalog_exception_converts_usdc_to_usd(self):
        oracle='0x4BE50bE32dB1510240d542f77c5B36Ca0D0965E6'
        config={'PST':{'ethereum':'0x'+'1'*40,'_intrinsicOracles':[{'kind':'chainlink','network':'ethereum','address':oracle}]}}
        pst=feed('PST','Calculated PST-USDC Exchange Rate',oracle)
        usd=feed('USDC','Circle USD','0x'+'3'*40)
        groups,_=module.discover(config,{'ethereum':[pst,usd]},[])
        self.assertEqual(groups['PST'][0]['quoteAsset'],'USDC')
        self.assertEqual(groups['PST'][0]['quoteFeed']['address'],usd['proxyAddress'])

if __name__=='__main__': unittest.main()
