import { expect, it } from 'vitest';
import { connectTv, reachTv, wakeTv } from './webos.js';

// With the real check, which the tests of `src/api/tv.test.ts` replace. Were it gone, these would reach this machine alone
it.each(['127.0.0.1', 'localhost'])('calls nothing at %s, whoever asks', async (address) => {
  const refused = 'Not an address of the home network';
  const limits = { until: Date.now() + 1000, tryMs: 100 };
  await expect(reachTv(address, 100, false)).rejects.toThrow(refused);
  for (const certificate of ['AB', null]) {
    await expect(connectTv({ address, certificate, key: 'a-key' }, limits)).rejects.toThrow(refused);
  }
  await expect(wakeTv({ address, wiredMac: '02:00:00:00:00:0a', wifiMac: null })).rejects.toThrow(refused);
});
