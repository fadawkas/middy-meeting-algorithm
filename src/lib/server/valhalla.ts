import { inArea, type Point, type Route, type Vehicle } from '../model.ts';
import { gapMeters, type RoadRouter } from './road-meeting.ts';

const costing = { car: 'auto', motor: 'motor_scooter' } as const;
const destinationFilter = { exclude_toll: true, exclude_ramp: true, exclude_ferry: true, max_road_class: 'tertiary' };
const motorSourceFilter = { exclude_toll: true, max_road_class: 'trunk' };
const noPath = new Set([170, 171, 400, 420, 421, 442]);

function options(vehicle: Vehicle) {
  const profile = costing[vehicle];
  return { costing: profile, costing_options: { [profile]: vehicle === 'motor'
    ? { shortest: true, exclude_tolls: true, exclude_highways: true }
    : { shortest: true } }, units: 'kilometers' };
}

function location([lat, lon]: Point, radius: number, search_filter?: typeof destinationFilter | { exclude_toll: boolean; max_road_class: string }) {
  return { lat, lon, radius, search_cutoff: radius, ...(search_filter ? { search_filter } : {}) };
}

// Native Valhalla route geometry uses signed deltas at six decimal places.
export function decodeShape(shape: string): Point[] {
  const points: Point[] = [];
  let index = 0, lat = 0, lng = 0;
  function delta() {
    let result = 0;
    for (let shift = 0; shift <= 30; shift += 5) {
      const value = shape.charCodeAt(index++) - 63;
      if (!(value >= 0 && value <= 63)) break;
      result |= (value & 31) << shift;
      if (value < 32) return result & 1 ? ~(result >>> 1) : result >>> 1;
    }
    throw new Error('Invalid route shape');
  }
  while (index < shape.length) {
    lat += delta(); lng += delta();
    points.push([lat / 1e6, lng / 1e6]);
  }
  return points;
}

type MatrixCell = { from_index: number; to_index: number; distance: number | null };
type Located = { edges?: { correlated_lat: number; correlated_lon: number }[] };
type Trip = { units: string; summary: { length: number; has_toll?: boolean; has_highway?: boolean }; legs: { shape: string }[] };

export function valhalla(endpoint: string, fetcher: typeof fetch, signal: AbortSignal): RoadRouter {
  const base = new URL(endpoint.endsWith('/') ? endpoint : endpoint + '/');
  if (!['https:', 'http:'].includes(base.protocol)) throw new Error('Invalid Valhalla endpoint');

  async function call<T>(path: string, body: object): Promise<T | null> {
    const response = await fetcher(new URL(path, base), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
    });
    if (response.ok) return await response.json() as T;
    if (response.status === 400) {
      const result = await response.json();
      if (noPath.has(result.error_code)) return null;
    }
    throw new Error(`Valhalla ${path} failed (${response.status})`);
  }

  return {
    async snap(points) {
      if (!points.length) return [];
      const result = await call<Located[]>('locate', { costing: 'auto',
        locations: points.map((point) => location(point, 1400, destinationFilter)) });
      if (!result) return [];
      if (!Array.isArray(result) || result.length !== points.length) throw new Error('Unexpected locate response');
      return result.flatMap(({ edges }, index) => {
        const candidates = (edges ?? []).map((edge): Point => [edge.correlated_lat, edge.correlated_lon])
          .filter((point) => inArea(point) && gapMeters(points[index], point) <= 1400);
        const best = candidates.sort((a, b) => gapMeters(points[index], a) - gapMeters(points[index], b))[0];
        return best ? [best] : [];
      });
    },
    async matrix(vehicle, origins, destinations) {
      const sourceFilter = vehicle === 'motor' ? motorSourceFilter : undefined;
      const targets = destinations.map((point) => location(point, 40, destinationFilter));
      const rows: (number | null)[][] = [];
      // Bound the matrix work sent to Valhalla at once, independently of group size.
      for (let start = 0; start < origins.length; start += 8) {
        const sources = origins.slice(start, start + 8).map((point) => location(point, 500, sourceFilter));
        const batch = sources.map(() => targets.map((): number | null => null));
        const response = await call<{ units: string; sources_to_targets: MatrixCell[][] }>('sources_to_targets', {
          ...options(vehicle), sources, targets,
        });
        if (response) {
          if (response.units !== 'kilometers' || !Array.isArray(response.sources_to_targets)) throw new Error('Unexpected matrix response');
          for (const { from_index, to_index, distance } of response.sources_to_targets.flat()) {
            if (Number.isInteger(from_index) && Number.isInteger(to_index) && batch[from_index]?.[to_index] === null &&
              typeof distance === 'number' && Number.isFinite(distance) && distance >= 0) batch[from_index][to_index] = Math.round(distance * 1000);
          }
        }
        rows.push(...batch);
      }
      return rows;
    },
    async route({ point, vehicle }, destination) {
      const sourceFilter = vehicle === 'motor' ? motorSourceFilter : undefined;
      const response = await call<{ trip: Trip }>('route', { ...options(vehicle), directions_type: 'none',
        locations: [location(point, 500, sourceFilter), location(destination, 40, destinationFilter)] });
      if (!response) return null;
      const { trip } = response;
      if (trip.units !== 'kilometers' || !Number.isFinite(trip.summary.length) || trip.summary.length < 0) {
        throw new Error('Unexpected route distance');
      }
      if (vehicle === 'motor' && (trip.summary.has_toll !== false || trip.summary.has_highway !== false)) return null;
      const points = trip.legs.flatMap(({ shape }) => decodeShape(shape));
      if (!points.length || gapMeters(points[0], point) > 510 || gapMeters(points[points.length - 1], destination) > 45) return null;
      return { points, meters: Math.round(trip.summary.length * 1000) };
    },
  };
}
