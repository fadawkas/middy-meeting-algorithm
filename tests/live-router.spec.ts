import { expect, test } from '@playwright/test';

const router = process.env.VALHALLA_URL!;
test.skip(!process.env.MIDDY_LIVE_ROUTER, 'Run with MIDDY_LIVE_ROUTER=1 and VALHALLA_URL set.');

test('the cross-city recommendation uses the routed distances and motor access rules', async ({ request }) => {
  const origins = [
    { point: [-6.2368, 106.9975], vehicle: 'motor' },
    { point: [-6.1766, 106.6319], vehicle: 'car' },
    { point: [-6.5945, 106.7902], vehicle: 'motor' },
  ] as const;
  const response = await request.post('/api/meeting', { data: origins });
  expect(response.status()).toBe(200);
  const { meeting } = await response.json();
  expect(meeting.best[0]).toBeLessThan(-6.3);
  expect(meeting.checked).toBeGreaterThan(25);
  expect(meeting.routes).toHaveLength(3);
  const roadDistances = await Promise.all(origins.map(async ({ point, vehicle }) => {
    const costing = vehicle === 'motor' ? 'motor_scooter' : 'auto';
    const direct = await request.post(`${router}/route`, {
      data: { locations: [{ lat: point[0], lon: point[1] }, { lat: meeting.best[0], lon: meeting.best[1] }],
        costing, costing_options: { [costing]: { shortest: true, ...(vehicle === 'motor' ? { exclude_tolls: true, exclude_highways: true } : {}) } },
        units: 'kilometers', directions_type: 'none' },
    });
    expect(direct.ok()).toBeTruthy();
    const body = await direct.json();
    if (vehicle === 'motor') {
      expect(body.trip.summary.has_toll).toBe(false);
      expect(body.trip.summary.has_highway).toBe(false);
    }
    return Math.round(body.trip.summary.length * 1000);
  }));
  expect(meeting.routes.map(({ meters }: { meters: number }) => meters).sort()).toEqual(roadDistances.sort());
  expect(meeting.longest).toBe(Math.max(...roadDistances));
  expect(Math.max(...roadDistances)).toBeLessThan(100_000);
});


test('car and motorbike take different routes where expressway access differs', async ({ request }) => {
  const locations = [{ lat: -6.251, lon: 107.019 }, { lat: -6.241, lon: 106.876 }];
  async function route(costing: string, extra: object = {}) {
    const response = await request.post(`${router}/route`, { data: { locations, costing, costing_options: { [costing]: { shortest: true, ...extra } }, units: 'kilometers', directions_type: 'none' } });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).trip;
  }
  const car = await route('auto');
  const motor = await route('motor_scooter', { exclude_tolls: true, exclude_highways: true });
  expect(car.summary.has_toll).toBe(true);
  expect(motor.summary.has_toll).toBe(false);
  expect(motor.summary.has_highway).toBe(false);
  expect(motor.summary.length).not.toBe(car.summary.length);
});
