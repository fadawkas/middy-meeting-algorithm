import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { compareDistances, findRoadMeeting, type RoadRouter } from '../src/lib/server/road-meeting.ts';
import { sample, type Point } from '../src/lib/model.ts';
import { decodeShape, valhalla } from '../src/lib/server/valhalla.ts';

test('minimizes the longest road distance, then the total', () => {
  ok(compareDistances([18, 20, 22], [9, 12, 28]) < 0);
  ok(compareDistances([8, 15, 22], [9, 20, 22]) < 0);
  equal(compareDistances([10, 20, 22], [22, 20, 10]), 0);
});

test('balanced mode prefers a smaller distance gap, then a shorter longest trip and total', () => {
  ok(compareDistances([23, 25, 25], [5, 10, 15], 'balanced') < 0);
  ok(compareDistances([10, 12, 14], [14, 16, 18], 'balanced') < 0);
  ok(compareDistances([10, 11, 14], [10, 13, 14], 'balanced') < 0);
});

test('balanced mode shortlists equal-distance candidates and checks actual roads before choosing', async () => {
  const candidates: Point[] = Array.from({ length: 6 }, (_, i) => [-6.30, 106.75 + i / 100]);
  const rows = [
    [5000, 6000, 7000, 8000, 21_000, 21_000],
    [9000, 10_000, 11_000, 12_000, 21_000, 22_000],
    [13_000, 14_000, 15_000, 16_000, 21_000, 23_000],
  ];
  const router: RoadRouter = {
    async snap() { return candidates; },
    async matrix(_vehicle, points) {
      return points.map((point) => rows[sample.findIndex((origin) => origin.point === point)]);
    },
    async route({ point }, destination) {
      const origin = sample.findIndex((entry) => entry.point === point);
      const target = candidates.indexOf(destination);
      return { points: [point, destination], meters: rows[origin][target] + (target === 4 && origin === 2 ? 7000 : 0) };
    },
  };
  deepEqual((await findRoadMeeting(router, sample))?.best, candidates[0]);
  const balanced = await findRoadMeeting(router, sample, 'balanced');
  deepEqual(balanced?.best, candidates[5]);
  deepEqual(balanced?.routes.map(({ meters }) => meters), [21_000, 22_000, 23_000]);
});

test('uses both profiles, rejects unreachable locations and ranks using the drawn routes', async () => {
  const candidates: Point[] = [[-6.30, 106.75], [-6.28, 106.77], [-6.29, 106.76]];
  const batches: [string, number][] = [];
  let snapCalls = 0;
  const router: RoadRouter = {
    async snap() { return ++snapCalls === 1 ? candidates : []; },
    async matrix(vehicle, points) {
      batches.push([vehicle, points.length]);
      return points.map(() => vehicle === 'motor' ? [12000, 11000, 5000] : [9000, 8000, null]);
    },
    async route({ point }, destination) {
      return { meters: destination === candidates[0] ? 10000 : 15000, points: [point, destination] };
    },
  };
  const meeting = await findRoadMeeting(router, sample);
  deepEqual(batches, [['motor', 2], ['car', 1]]);
  deepEqual(meeting?.best, candidates[0]);
  equal(meeting?.checked, 3);
  equal(meeting?.longest, 10000);
  deepEqual(meeting?.routes.map((route) => route.points[0]), sample.map(({ point }) => point));
});

test('does not return a straight-line result if no point works for everyone', async () => {
  const router: RoadRouter = {
    async snap() { return [[-6.3, 106.8]]; },
    async matrix(vehicle, points) { return points.map(() => [vehicle === 'motor' ? 1000 : null]); },
    async route() { throw new Error('The unreachable candidate should not be routed'); },
  };
  equal(await findRoadMeeting(router, sample), null);
});

test('batches larger matrices without dropping or reordering origin rows', async () => {
  const origins: Point[] = Array.from({ length: 19 }, (_, index) => [-6.2 - index / 100, 106.8]);
  const sizes: number[] = [];
  const fetcher: typeof fetch = async (_, request) => {
    const { sources, targets } = JSON.parse(String(request?.body)) as { sources: { lat: number }[]; targets: unknown[] };
    sizes.push(sources.length);
    return Response.json({ units: 'kilometers', sources_to_targets: sources.map(({ lat }, from_index) =>
      targets.map((_, to_index) => ({ from_index, to_index, distance: -lat + to_index }))) });
  };
  const router = valhalla('http://localhost:8002', fetcher, AbortSignal.timeout(1000));
  const rows = await router.matrix('car', origins, [sample[0].point, sample[1].point]);
  deepEqual(sizes, [8, 8, 3]);
  deepEqual(rows, origins.map(([lat]) => [Math.round(-lat * 1000), Math.round((-lat + 1) * 1000)]));
});

test('uses distance for both profiles and rejects motorbike routes flagged as highway or toll', async () => {
  const body: unknown[] = [];
  const fetcher: typeof fetch = async (_, request) => {
    body.push(JSON.parse(String(request?.body)));
    return Response.json({ trip: { units: 'kilometers', summary: { length: 14, has_toll: true, has_highway: false }, legs: [] } });
  };
  const router = valhalla('http://localhost:8002', fetcher, AbortSignal.timeout(1000));
  equal(await router.route(sample[0], sample[1].point), null);
  equal(await router.route(sample[1], sample[0].point), null);
  deepEqual(body.map((b) => (b as { costing_options: unknown }).costing_options), [
    { motor_scooter: { shortest: true, exclude_tolls: true, exclude_highways: true } }, { auto: { shortest: true } },
  ]);
  deepEqual(decodeShape('???A'), [[0, 0], [0, 0.000001]]);
});
