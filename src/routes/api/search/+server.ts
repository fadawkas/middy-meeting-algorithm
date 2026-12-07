import { json, type RequestHandler } from '@sveltejs/kit';
import { bounds, inArea, type Place } from '#lib/model.ts';

type Feature = { geometry?: { coordinates?: number[] }; properties?: Record<string, string | undefined> };

export const GET: RequestHandler = async ({ url, fetch }) => {
  const query = url.searchParams.get('q')?.trim() ?? '';
  if (query.length < 2 || query.length > 120) return json({ message: 'Masukkan 2 sampai 120 karakter.' }, { status: 400 });
  const provider = new URL('https://photon.komoot.io/api/');
  provider.search = new URLSearchParams({ q: query, bbox: [bounds.west, bounds.south, bounds.east, bounds.north].join(','), limit: '6' }).toString();
  try {
    let response = await fetch(provider, { signal: AbortSignal.timeout(7000) });
    if (response.status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      response = await fetch(provider, { signal: AbortSignal.timeout(7000) });
    }
    if (!response.ok) throw new Error('Geocoding provider unavailable');
    const { features } = await response.json() as { features: Feature[] };
    const places: Place[] = [];
    for (const { geometry, properties: p = {} } of features) {
      const [lng, lat] = geometry?.coordinates ?? [];
      const point = [lat, lng];
      if (!inArea(point)) continue;
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      const label = [...new Set([p.name, street, p.district || p.locality, p.postcode].filter(Boolean))].join(', ') || 'Lokasi di Jabodetabek';
      if (!places.some((place) => place.label === label && place.point[0] === lat && place.point[1] === lng)) places.push({ point, label });
    }
    return json({ places }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return json({ message: 'Pencarian sedang tidak tersedia. Kamu tetap bisa menaruh pin di peta.' }, { status: 502 });
  }
};
