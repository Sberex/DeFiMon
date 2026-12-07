import type {NetworkId} from '../src/types.js';
// pendle-finance/pendle-core-v2-public@82e69f0b2279c85f250a87cb0fe16a2b432ebb72
// deployments/{chainId}-core.json, marketFactory and marketFactoryV3–V6.
export const pendleLpFactories:Partial<Record<NetworkId,readonly string[]>> = {
  "ethereum": [
    "0x27b1dacd74688af24a64bd3c9c1b143118740784",
    "0x1a6fcc85557bc4fb7b534ed835a03ef056552d52",
    "0x3d75bd20c983edb5fd218a1b7e0024f1056c7a2f",
    "0x6fcf753f2c67b83f7b09746bbc4fa0047b35d050",
    "0x6d247b1c044fa1e22e6b04fa9f71baf99eb29a9f"
  ],
  "plasma": [
    "0x28de02ac3c3f5ef427e55c321f73fdc7f192e8e4",
    "0x84a240fa784e7f03cb99ba3716065961c5d0d531"
  ],
  "arbitrum": [
    "0xf5a7de2d276dbda3eef1b62a9e718eff4d29ddc8",
    "0x2fcb47b58350cd377f94d3821e7373df60bd9ced",
    "0xd9f5e9589016da862d2abce980a5a5b99a94f3e8",
    "0xd29e76c6f15ada0150d10a1d3f45accd2098283b",
    "0x49f2f7002669e0e4425fa0203975625ab4af3143"
  ],
  "base": [
    "0x59968008a703dc13e6beaeced644bdce4ee45d13",
    "0x81e80a50e56d10c501ff17b5fe2f662bd9ea4590"
  ],
  "bsc": [
    "0x2bea6bfd8fbff45aa2a893eb3b6d85d10efcc70e",
    "0xc40febf5a33b8c92b187d9be0fd3fe0ac2e4b07c",
    "0x7d20e644d2a9e149e5be9be9ad2ab243a7835d37",
    "0x7c7f73f7a320364dbb3c9aaa9bccd402040ee0f9",
    "0x80ce46449df1c977f6ba60495125ce282f83ddfb"
  ],
  "monad": [
    "0xa3cb62a49b66eb2536cf6f3c7ac82293784888a3"
  ]
};
