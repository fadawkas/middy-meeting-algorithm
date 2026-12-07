import { createServer } from 'node:http';

type Location = { lat: number; lon: number };

function encode(points: Location[]) {
  let latitude = 0, longitude = 0, encoded = '';
  function append(delta: number) {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 32) { encoded += String.fromCharCode((value & 31) + 95); value >>= 5; }
    encoded += String.fromCharCode(value + 63);
  }
  for (const { lat, lon } of points) {
    const y = Math.round(lat * 1e6), x = Math.round(lon * 1e6);
    append(y - latitude); append(x - longitude);
    latitude = y; longitude = x;
  }
  return encoded;
}

function distance(a: Location, b: Location, mode: string) {
  return Number((Math.hypot(a.lat - b.lat, a.lon - b.lon) * 124 + (mode === 'auto' ? 0 : 1)).toFixed(3));
}

createServer(async (request, response) => {
  function send(data: unknown, status = 200) {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(data));
  }
  if (request.method === 'GET') return send({ ready: true });
  let text = '';
  for await (const chunk of request) text += chunk;
  const body = JSON.parse(text) as { locations: [Location, Location]; sources: Location[]; targets: Location[]; costing: string; costing_options: Record<string, { shortest: boolean }> };
  if (request.url === '/locate') return send(body.locations.map(({ lat, lon }) => ({ edges: [{ correlated_lat: lat, correlated_lon: lon }] })));
  if (!body.costing_options?.[body.costing]?.shortest) return send({ error: 'Expected shortest profile' }, 400);
  if (request.url === '/sources_to_targets') {
    if (body.sources.some(({ lat }) => lat < -6.85)) return send({ error_code: 170 }, 400);
    if (body.sources.some(({ lon }) => lon > 107.3)) return send({ error: 'Test outage' }, 503);
    return send({ units: 'kilometers', sources_to_targets: body.sources.map((origin, from_index) =>
      body.targets.map((point, to_index) => ({ from_index, to_index, distance: distance(origin, point, body.costing) }))) });
  }
  if (request.url === '/route') return send({ trip: { units: 'kilometers', summary: { length: distance(...body.locations, body.costing), has_highway: false, has_toll: false }, legs: [{ shape: encode(body.locations) }] } });
  send({}, 404);
}).listen(4181, '127.0.0.1');
