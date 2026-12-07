import { expect, test } from '@playwright/test';

test('a mixed motor and car group gets real road distances and a private meeting link', async ({ page }, testInfo) => {
  const errors: string[] = [];
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'Tambah pin' }).click();
  await page.getByRole('button', { name: 'Coba contoh' }).click();
  await expect(page.getByRole('heading', { name: 'Titik temu terbaik', exact: true })).toBeVisible();
  const distances = page.getByRole('list', { name: 'Jarak perjalanan' }).locator('strong');
  await expect(distances).toHaveCount(3);
  const asMeters = (label: string) => parseFloat(label.replace(',', '.')) * (label.endsWith('km') ? 1000 : 1);
  const values = await distances.allTextContents();
  const longest = values.sort((a, b) => asMeters(b) - asMeters(a))[0];
  await expect(page.getByText(/Jarak terjauh ke titik temu:/)).toContainText(longest);
  await expect(page.locator('.middy-pin')).toHaveCount(3);
  await expect(page.getByLabel('Kendaraan titik awal 1')).toHaveValue('motor');
  await expect(page.getByLabel('Kendaraan titik awal 2')).toHaveValue('car');
  const shared = new URL(await page.getByRole('link', { name: 'Buka di peta' }).getAttribute('href') ?? '');
  expect([...shared.searchParams.keys()]).toEqual(['mlat', 'mlon']);
  expect(Number(shared.searchParams.get('mlat'))).toBeLessThan(-6.3);
  expect(shared.href).not.toContain('106.9975');
  expect(shared.href).not.toContain('-6.2368');
  await page.getByRole('button', { name: 'Salin tautan titik temu' }).click();
  await expect(page.getByText('Tautan disalin.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shared.href);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('road-meeting.png'), fullPage: true });
  await page.getByLabel('Kendaraan titik awal 1').selectOption('car');
  await expect(page.getByRole('heading', { name: 'Titik temu terbaik', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Cari titik temu', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Titik temu terbaik', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('manual picks work without tiles or address search', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('**/api/search?*', (route) => route.abort());
  await page.route('**/api/reverse?*', (route) => route.abort());
  await page.goto('/');
  const map = page.locator('.leaflet-container');
  await page.getByRole('button', { name: 'Tambah pin' }).click();
  const search = page.getByLabel('Cari lokasi atau alamat');
  await expect(search).toBeFocused();
  await search.fill('Bekasi');
  await search.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Pencarian gagal. Coba taruh pin di peta.');
  await map.press('Enter');
  const origins = page.getByRole('list', { name: 'Daftar titik awal' });
  await expect(origins.getByRole('button', { name: /-6\.\d+, 106\.\d+/ })).toHaveCount(1);
  await expect.poll(async () => (await map.locator('.middy-pin-address').boundingBox())?.width).toBeGreaterThan(100);
  const pane = map.locator('.leaflet-map-pane');
  const before = await pane.evaluate((element) => element.style.transform);
  await map.press('ArrowRight');
  await expect.poll(() => pane.evaluate((element) => element.style.transform)).not.toBe(before);
  await map.press('Enter');
  await expect(origins.getByRole('button', { name: /-6\.\d+, 106\.\d+/ })).toHaveCount(2);
  await page.getByRole('button', { name: 'Cari titik temu', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Titik temu terbaik', exact: true })).toBeVisible();
  await expect(page.getByText('Peta dasar tidak tersedia. Pin dan rute tetap berfungsi.')).toBeVisible();
  await page.getByRole('button', { name: 'Hapus titik awal 2' }).click();
  await expect(page.getByRole('button', { name: 'Cari titik temu', exact: true })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Titik temu terbaik', exact: true })).toBeHidden();
});

test('address search finds a place outside central Jakarta', async ({ page }) => {
  test.skip(!process.env.MIDDY_LIVE_GEOCODER, 'Uses live Photon; run with MIDDY_LIVE_GEOCODER=1.');
  await page.goto('/');
  await page.getByRole('button', { name: 'Tambah pin' }).click();
  await page.getByLabel('Cari lokasi atau alamat').fill('Bekasi');
  await page.getByRole('button', { name: 'Cari', exact: true }).click();
  await page.getByRole('list', { name: 'Hasil pencarian lokasi' }).getByRole('button', { name: /^Bekasi\b/ }).first().click();
  await expect(page.getByRole('list', { name: 'Daftar titik awal' }).getByRole('button', { name: /Bekasi/ })).toBeVisible();
  await page.getByLabel('Cari lokasi atau alamat').fill('Tangerang');
  await page.getByRole('button', { name: 'Cari', exact: true }).click();
  await page.getByRole('list', { name: 'Hasil pencarian lokasi' }).getByRole('button', { name: /^Tangerang\b/ }).first().click();
  await expect(page.locator('.middy-pin')).toHaveCount(2);
});

test('four searched pins can all be included in a meeting', async ({ page }) => {
  const places = [
    { city: 'Bekasi', label: 'Stasiun Bekasi, Jalan Insinyur Haji Juanda', point: [-6.2368, 106.9975], vehicle: 'motor' },
    { city: 'Tangerang', label: 'Stasiun Tangerang, Jalan Kiasnawi', point: [-6.1766, 106.6319], vehicle: 'car' },
    { city: 'Bogor', label: 'Stasiun Bogor, Jalan Nyi Raja Permas', point: [-6.5945, 106.7902], vehicle: 'motor' },
    { city: 'Depok', label: 'Stasiun Depok Baru, Jalan Margonda', point: [-6.3926, 106.8214], vehicle: 'car' },
  ];
  await page.route('**/api/search?*', (route) => {
    const city = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ json: { places: places.filter((place) => place.city === city) } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Tambah pin' }).click();
  for (const [i, { city, vehicle }] of places.entries()) {
    await page.getByLabel('Cari lokasi atau alamat').fill(city);
    await page.getByRole('button', { name: 'Cari', exact: true }).click();
    await page.getByRole('list', { name: 'Hasil pencarian lokasi' }).getByRole('button').click();
    await page.getByLabel(`Kendaraan titik awal ${i + 1}`).selectOption(vehicle);
  }
  await expect(page.locator('.middy-pin')).toHaveCount(places.length);
  await page.getByRole('button', { name: 'Cari titik temu', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Titik temu terbaik', exact: true })).toBeVisible();
  const distances = page.getByRole('list', { name: 'Jarak perjalanan' });
  await expect(distances.getByRole('listitem')).toHaveCount(places.length);
  await expect(distances.getByText('Stasiun Depok Baru, Jalan Margonda')).toBeAttached();
  await expect(page.getByText(/Middy membandingkan [1-9][0-9]* calon titik/)).toBeVisible();
});

test('the bottom bar expands, and an address row closes it and centers that pin', async ({ page }, testInfo) => {
  await page.route('**/api/reverse?*', (route) => route.fulfill({ json: { label: 'Jalan Kebon Sirih, Jakarta Pusat' } }));
  await page.goto('/');
  const map = page.locator('.leaflet-container');
  const toggle = page.getByRole('button', { name: /^Titik awal/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('searchbox', { name: 'Cari lokasi atau alamat' })).toBeHidden();
  await expect(map).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('dock-collapsed.png'), animations: 'disabled' });
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width * 0.56, y: box.height * 0.43 } });
  const label = map.locator('.middy-pin-address');
  await expect(label).toHaveText('Jalan Kebon Sirih, Jakarta Pusat');
  await expect.poll(async () => (await label.boundingBox())?.width).toBeGreaterThan(120);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const address = page.getByRole('button', { name: /Jalan Kebon Sirih/ });
  await expect(address).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('dock-expanded.png'), animations: 'disabled' });
  await address.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expect(address).toBeHidden();
  const selected = map.locator('.middy-pin.is-selected');
  await expect.poll(async () => {
    const pin = (await selected.boundingBox())!;
    return Math.hypot(pin.x + pin.width / 2 - box.x - box.width / 2, pin.y + pin.height / 2 - box.y - box.height / 2);
  }).toBeLessThan(2);
  await expect(map.locator('.middy-pin-address')).toBeInViewport();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toggle.click();
  await expect(page.locator('.middy-sheet')).toHaveCSS('transition-duration', '0s');
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
});

test('the selected meeting priority is applied and the result shows the distance gap', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Tambah pin' }).click();
  await expect(page.getByRole('radio', { name: /^Batasi jarak terjauh/ })).toBeChecked();
  await page.getByRole('button', { name: 'Coba contoh' }).click();
  const result = page.getByRole('heading', { name: 'Titik temu terbaik' });
  await expect(result).toBeVisible();
  await page.getByRole('radio', { name: /^Jarak lebih merata/ }).check();
  await expect(result).toBeHidden();
  const response = page.waitForResponse((r) => r.url().endsWith('/api/meeting?mode=balanced') && r.ok());
  await page.getByRole('button', { name: 'Cari titik temu', exact: true }).click();
  const { meeting } = await (await response).json();
  await expect(result).toBeInViewport();
  const spread = meeting.longest - Math.min(...meeting.routes.map(({ meters }: { meters: number }) => meters));
  const label = spread < 1000 ? `${spread} m` : `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(spread / 1000)} km`;
  await expect(page.getByText(/Selisih jarak terdekat dan terjauh/)).toContainText(label);
  await expect(page.getByRole('radio', { name: /^Jarak lebih merata/ })).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('balanced-mode.png'), animations: 'disabled' });
});

test('the routing API rejects an unsupported meeting priority', async ({ request }) => {
  const response = await request.post('/api/meeting?mode=fastest', { data: [
    { point: [-6.2, 106.8], vehicle: 'motor' }, { point: [-6.4, 106.9], vehicle: 'car' },
  ] });
  expect(response.status()).toBe(400);
  await expect(response.json()).resolves.toMatchObject({ message: expect.stringContaining('cara menentukan titik temu') });
});

test('the routing API rejects invalid origin shapes and out-of-area requests', async ({ request }) => {
  for (const data of [
    [{ point: [-6.2025, 106.8236], vehicle: 'motor' }, { point: [-6.4025, 106.7946], vehicle: 'flight' }],
    [{ point: [-6.2025, 106.8236], vehicle: 'motor' }, { point: [-6.2025, 107.5], vehicle: 'motor' }],
  ]) {
    const response = await request.post('/api/meeting', { data });
    expect(response.status()).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ message: expect.stringContaining('Jabodetabek') });
  }
});

test('router errors are shown without inventing a route', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Tambah pin' }).click();
  await page.getByRole('button', { name: 'Coba contoh' }).click();
  await expect(page.getByRole('heading', { name: 'Titik temu terbaik' })).toBeVisible();
  await page.route('**/api/meeting?*', (route) => route.fulfill({ status: 502, json: { message: 'Layanan rute tidak dapat dihubungi. Coba cari titik temu lagi.' } }));
  await page.getByRole('button', { name: 'Cari titik temu', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Layanan rute tidak dapat dihubungi. Coba cari titik temu lagi.');
  await expect(page.getByRole('heading', { name: 'Titik temu terbaik' })).toBeHidden();
  await expect(page.locator('.leaflet-overlay-pane')).toBeEmpty();
});

for (const [name, origins, status] of [
  ['the router cannot reach everyone', [{ point: [-6.86, 106.4], vehicle: 'motor' }, { point: [-6.59, 106.79], vehicle: 'motor' }], 422],
  ['the router is unavailable', [{ point: [-6.2, 107.31], vehicle: 'motor' }, { point: [-6.59, 106.79], vehicle: 'motor' }], 502],
] as const) {
  test(name, async ({ request }) => {
    test.skip(Boolean(process.env.MIDDY_LIVE_ROUTER), 'This fixture verifies router failure responses.');
    const response = await request.post('/api/meeting', { data: origins });
    expect(response.status()).toBe(status);
    await expect(response.json()).resolves.not.toHaveProperty('meeting');
  });
}
