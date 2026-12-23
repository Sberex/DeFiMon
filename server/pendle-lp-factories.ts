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
  ],
  "hyperevm": [
    "0x44a2ddf5339ffde8c23af4099a64def59b11b128",
    "0xb5cd902cbef8461b8d6fa852f93784f090fd7beb"
  ],
  "robinhood": [
    "0x544bf81c855ae84c1e8b65d5e38770898d01eee2"
  ]
};

// Canonical PY factories at the same upstream deployment revision.
export const pendlePyFactories: Partial<Record<NetworkId, readonly string[]>> = {
  "ethereum": [
    "0x70ee0a6db4f5a2dc4d9c0b57be97b9987e75bafd",
    "0xdf3601014686674e53d1fa52f7602525483f9122",
    "0x273b4bfa3bb30fe8f32c467b5f0046834557f072",
    "0x35a338522a435d46f77be32c70e215b813d0e3ac",
    "0x3e6eba46abc5ab18ed95f6667d8b2fd4020e4637"
  ],
  "plasma": [
    "0xed0dc8c074255c277bc704d6b096167d7a6e4311",
    "0xeaecf59c9da00dacb73c4aaebbba22cf5e5bfd93"
  ],
  "arbitrum": [
    "0x28de02ac3c3f5ef427e55c321f73fdc7f192e8e4",
    "0xeb38531db128eca928aea1b1ce9e5609b15ba146",
    "0xc7f8f9f1dde1104664b6fc8f33e49b169c12f41e",
    "0xff29e023910fb9bfc86729c1050af193a45a0c0c",
    "0xba814bf6e27a6d6bae4a8ac65c8bc3d8e9b0aacf"
  ],
  "base": [
    "0x963ddbb35c1ae44e2a159e3b5fb5177e0b32660d",
    "0xddbfa21ecf024971486684e4e1600998adeabc88"
  ],
  "bsc": [
    "0xa2530b4cfbf271e2b409a05c2ce520e4cb5fcc88",
    "0x40ae6da2d92aa3dcb7f8d7a7209fd12bdfcb7c85",
    "0xdb6380041441a94050199b4a46771d8d93553509",
    "0xe006760020384a20774dea977c313ef5f51fe17d",
    "0xd8c12d46dde7a04f782d417fae78516448cb2c5b"
  ],
  "monad": [
    "0x4fe1b23ab695d99394ab78c16a5be358f31847f4"
  ],
  "hyperevm": [
    "0x523ecb8501c14507bca56d4752da1991c6176758",
    "0x396797c8ebc52b734424001d2d8eb32528fae831"
  ],
  "robinhood": [
    "0xa543bf1ac6441822e95ed408076bb53090a0a9d7"
  ]
};
