import { bounds, inArea, type Meeting, type MeetingMode, type Origin, type Point, type Route, type Vehicle } from '../model.ts';

export type RoadRouter = {
  snap(points: Point[]): Promise<Point[]>;
  matrix(vehicle: Vehicle, origins: Point[], destinations: Point[]): Promise<(number | null)[][]>;
  route(origin: Origin, destination: Point): Promise<Route | null>;
};

export function gapMeters([lat, lng]: Point, [y, x]: Point) {
  return 111_195 * Math.hypot(lat - y, (lng - x) * Math.cos((lat + y) * Math.PI / 360));
}

export function compareDistances(left: number[], right: number[], mode: MeetingMode = 'shortest') {
  const longestLeft = Math.max(...left), longestRight = Math.max(...right);
  if (mode === 'balanced') {
    const spreadDifference = (longestLeft - Math.min(...left)) - (longestRight - Math.min(...right));
    if (spreadDifference !== 0) return spreadDifference;
  }
  return longestLeft - longestRight ||
    left.reduce((sum, distance) => sum + distance, 0) - right.reduce((sum, distance) => sum + distance, 0);
}

export async function findRoadMeeting(router: RoadRouter, origins: Origin[], mode: MeetingMode = 'shortest'): Promise<Meeting | null> {
  const lats = origins.map(({ point }) => point[0]);
  const lngs = origins.map(({ point }) => point[1]);
  const south = Math.min(...lats), north = Math.max(...lats);
  const west = Math.min(...lngs), east = Math.max(...lngs);
  const dy = Math.max(0.012, (north - south) * 0.32);
  const dx = Math.max(0.012, (east - west) * 0.32);
  const center: Point = [(south + north) / 2, (west + east) / 2];
  const groupModes = [...new Set(origins.map(({ vehicle }) => vehicle))];
  const seen = new Set<string>();
  const ranked: { point: Point; meters: number[] }[] = [];
  const grid = ([lat, lng]: Point, size: number, y: number, x: number): Point[] =>
    Array.from({ length: size * size }, (_, i) => [lat + (Math.floor(i / size) - (size - 1) / 2) * y,
      lng + (i % size - (size - 1) / 2) * x] as Point).filter(inArea);

  async function check(points: Point[]) {
    const targets = (await router.snap(points)).filter((point) => {
      const key = point.map((coordinate) => coordinate.toFixed(4)).join(',');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!targets.length) return;
    const groupDistances = await Promise.all(groupModes.map(async (mode) => {
      const group = origins.map((origin, index) => ({ ...origin, index })).filter(({ vehicle }) => vehicle === mode);
      const rows = await router.matrix(mode, group.map(({ point }) => point), targets);
      return { group, rows };
    }));
    const byOrigin: ({ index: number; row: (number | null)[] })[] = [];
    for (const { group, rows } of groupDistances) {
      for (const [rowIndex, { index }] of group.entries()) byOrigin.push({ index, row: rows[rowIndex] });
    }
    byOrigin.sort((a, b) => a.index - b.index);
    for (const [index, point] of targets.entries()) {
      const meters = byOrigin.map(({ row }) => row[index]);
      if (meters.every((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0)) {
        ranked.push({ point, meters });
      }
    }
    ranked.sort((a, b) => compareDistances(a.meters, b.meters, mode));
  }

  await check(grid(center, 5, dy, dx));
  if (ranked.length) await check(ranked.slice(0, 2).flatMap(({ point }) => grid(point, 3, dy / 3, dx / 3)));

  // Matrices shortlist efficiently; confirm the leaders with actual routes to the same road point.
  let result: { point: Point; routes: Route[] } | undefined;
  for (const { point } of ranked.slice(0, 4)) {
    const routes: Route[] = [];
    for (let start = 0; start < origins.length; start += 4) {
      const batch = await Promise.all(origins.slice(start, start + 4).map((origin) => router.route(origin, point)));
      if (!batch.every((route): route is Route => route !== null)) break;
      routes.push(...batch);
    }
    if (routes.length !== origins.length) continue;
    if (!result || compareDistances(routes.map((route) => route.meters), result.routes.map((route) => route.meters), mode) < 0) {
      result = { point, routes };
    }
  }
  return result ? { best: result.point, routes: result.routes, longest: Math.max(...result.routes.map(({ meters }) => meters)), checked: seen.size } : null;
}
