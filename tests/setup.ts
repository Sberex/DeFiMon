import { vi } from 'vitest';
/** Tests never ask Merkl over the network. A test about rewards makes its own list with createMerklList. */
vi.mock('../server/merkl-list', async load => ({ ...await load<typeof import('../server/merkl-list')>(), merklList: { lookup: async () => ({ status: 'ok', readAt: null, at: () => [] }), all: async () => ({}) } }));
