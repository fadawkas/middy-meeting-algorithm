import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import { GET } from '../src/routes/api/reverse/+server.ts';

function reverse(query: string, provider: typeof fetch) {
  const url = new URL(`http://localhost/api/reverse?${query}`);
  return GET({ url, request: new Request(url), fetch: provider } as Parameters<typeof GET>[0]);
}

const query = 'lat=-6.2368&lon=106.9975';

test('looks up and formats the address nearest the dropped pin', async () => {
  const response = await reverse(query, async (input) => {
    const url = new URL(String(input));
    equal(url.pathname, '/reverse');
    equal(url.searchParams.get('lat'), '-6.2368');
    equal(url.searchParams.get('lon'), '106.9975');
    return Response.json({ features: [{
      geometry: { coordinates: [106.9976, -6.2367] },
      properties: { street: 'Jalan Juanda', housenumber: '12', city: 'Bekasi' },
    }] });
  });
  equal(response.status, 200);
  deepEqual(await response.json(), { label: 'Jalan Juanda 12, Bekasi' });
});

test('rejects distant addresses and invalid coordinates', async () => {
  const response = await reverse(query, async () => Response.json({ features: [{
    geometry: { coordinates: [106.82, -6.19] }, properties: { name: 'Jakarta' },
  }] }));
  deepEqual(await response.json(), { label: null });
  const invalid = await reverse('lat=&lon=106.8', async () => { throw new Error('Unexpected upstream request'); });
  equal(invalid.status, 400);
});
