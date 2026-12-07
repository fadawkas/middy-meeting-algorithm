import { json, type RequestHandler } from '@sveltejs/kit';
import { inArea } from '#lib/model.ts';
import { gapMeters } from '#lib/server/road-meeting.ts';

type Feature = {
  geometry?: { coordinates?: number[] };
  properties?: Record<string, string | undefined>;
};

const headers = { 'cache-control': 'no-store' };

export const GET: RequestHandler = async ({ url, request, fetch }) => {
  const lat = url.searchParams.get('lat')?.trim();
  const lon = url.searchParams.get('lon')?.trim();
  const point = [Number(lat), Number(lon)];
  if (!lat || !lon || !inArea(point)) return json({ label: null }, { status: 400, headers });

  const provider = new URL('https://photon.komoot.io/reverse');
  provider.search = new URLSearchParams({ lat, lon, limit: '1' }).toString();
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(4500)]);
    const response = await fetch(provider, { signal });
    if (!response.ok) throw new Error('Reverse geocoding provider unavailable');
    const { features } = await response.json() as { features: Feature[] };
    const feature = features[0];
    const [x, y] = feature?.geometry?.coordinates ?? [];
    const nearby = [y, x];
    const properties = feature?.properties;
    if (!properties || !inArea(nearby) || gapMeters(point, nearby) > 250 || !(properties.street || properties.name)) {
      return json({ label: null }, { headers });
    }
    const street = [properties.street, properties.housenumber].filter(Boolean).join(' ');
    const label = [...new Set([properties.name, street, properties.district || properties.city, properties.postcode].filter(Boolean))].join(', ');
    return json({ label }, { headers });
  } catch {
    return json({ label: null }, { status: 502, headers });
  }
};
