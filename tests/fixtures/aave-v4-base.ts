import type { ProtocolResult } from '../../src/types';
// Read-only live verification at Base block 68976895; deterministic display fixture.
export const baseV4Protocol: ProtocolResult = {
  "id": "aave-v4",
  "name": "Aave v4",
  "status": "ok",
  "coverage": "Base: 1 verified Aave v4 lending Spokes and 1 tokenized-deposit contracts. Direct holdings only.",
  "positions": [
    {
      "marketAddress": "0x17905Db0e4A3514467539956c084180616AE7B8D",
      "liquidationModel": "linear",
      "id": "aave-v4-0x17905Db0e4A3514467539956c084180616AE7B8D",
      "label": "Aave v4 \u00b7 MAG7",
      "suppliedUsd": 276270,
      "debtUsd": 100877.55668846183,
      "healthFactor": 1.5062666562123384,
      "risk": "lower",
      "assets": [
        {
          "v4Reserves": [
            {
              "hub": "0xa4d5947Eb727A052bae69C593FfC84247EC9864E",
              "assetId": "7",
              "supplied": 0,
              "borrowed": 100893.353562
            }
          ],
          "supplyRate": {
            "apr": 0.023317580603169314,
            "note": "Current Hub interest APR after liquidity fees, including premium interest. Excludes reinvestment income and external reward tokens."
          },
          "borrowRate": {
            "apr": 0.03726201435212503,
            "note": "Current effective borrowing APR on total debt, including the wallet\u2019s stored risk-premium shares.",
            "estimated": true
          },
          "address": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          "symbol": "USDC",
          "supplied": 0,
          "borrowed": 100893.353562,
          "priceUsd": 0.99984343,
          "collateral": false,
          "liquidationThreshold": null,
          "liquidationPriceUsd": null,
          "collateralSupplied": 0
        },
        {
          "v4Reserves": [
            {
              "hub": "0xa4d5947Eb727A052bae69C593FfC84247EC9864E",
              "assetId": "8",
              "supplied": 2000,
              "borrowed": 0
            }
          ],
          "supplyRate": {
            "apr": 0,
            "note": "Current Hub interest APR after liquidity fees, including premium interest. Excludes reinvestment income and external reward tokens."
          },
          "borrowRate": {
            "apr": null,
            "note": "Current interest rate could not be read. This is unknown, not zero."
          },
          "address": "0xb2000000000000000000007b9fcbd005511aCBd5",
          "symbol": "SPCXc",
          "supplied": 2000,
          "borrowed": 0,
          "priceUsd": 138.135,
          "collateral": true,
          "liquidationThreshold": 0.55,
          "liquidationPriceUsd": 91.70686971678347,
          "collateralSupplied": 2000,
          "lltvNote": "Effective liquidation factor weighted by supplied balances across this token\u2019s reserves; excludes disabled collateral."
        }
      ],
      "notes": [
        "This market has its own collateral and debt. Assets in another Aave v4 market do not protect this borrowing position.",
        "Balances include accrued interest. Debt includes both ordinary borrowing and the additional risk-premium charge.",
        "Health is read directly from Aave v4. Liquidation prices use the wallet\u2019s stored collateral settings and assume other prices and balances stay fixed.",
        "Amounts are combined when the same token appears in more than one reserve. Disabled collateral is excluded from the effective collateral factor."
      ]
    }
  ],
  "chain": "Base"
};
