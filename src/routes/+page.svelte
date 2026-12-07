<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Map, LayerGroup, Canvas, Tooltip } from 'leaflet';
  import { bounds, inArea, meetingLink, sample, vehicleNames, type Meeting, type MeetingMode, type Origin, type Place, type Point, type Vehicle } from '#lib/model.ts';

  type Pin = Place & Origin & { id: number };

  let mapElement: HTMLDivElement;
  let L: typeof import('leaflet');
  let map: Map | undefined;
  let pins: LayerGroup;
  let overlay: LayerGroup;
  let canvas: Canvas;
  let mapInk: string;
  let mapSun: string;
  let mapLime: string;
  let ready = $state(false);
  let places = $state<Pin[]>([]);
  let nextPinId = 0;
  let selectedId: number | undefined;
  let pinTooltip: Tooltip | undefined;
  let expanded = $state(false);
  let sheetToggle: HTMLButtonElement;
  let addressInput: HTMLInputElement;
  let sheetBody: HTMLElement;
  let dockActions: HTMLDivElement;
  let modeOptions: HTMLFieldSetElement;
  let meetingMode = $state<MeetingMode>('shortest');
  let pendingLookup: { id: number; request: AbortController } | undefined;
  let lookupQueue = Promise.resolve();
  let query = $state('');
  let matches = $state<Place[]>([]);
  let searchError = $state('');
  let searching = $state(false);
  let tileError = $state(false);
  let error = $state('');
  let running = $state(false);
  let meeting = $state<Meeting | null>(null);
  let shareUrl = $derived(meeting ? meetingLink(meeting.best) : '');
  let shareStatus = $state('');
  let routingRequest: AbortController | undefined;
  let searchRequest: AbortController | undefined;

  onMount(() => {
    let disposed = false;
    void import('leaflet').then((leaflet) => {
      if (disposed) return;
      L = leaflet;
      const theme = getComputedStyle(document.documentElement);
      mapInk = theme.getPropertyValue('--color-ink').trim();
      mapSun = theme.getPropertyValue('--color-sun').trim();
      mapLime = theme.getPropertyValue('--color-lime').trim();
      const box = L.latLngBounds([bounds.south, bounds.west], [bounds.north, bounds.east]);
      map = L.map(mapElement, { zoomControl: false, preferCanvas: true, minZoom: 7 }).fitBounds(box, { padding: [20, 20], maxZoom: 15 });
      L.control.zoom({ position: 'topright' }).addTo(map);
      const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19,
      });
      tiles.on('tileerror', () => { tileError = true; });
      tiles.on('load', () => { if (tiles.getContainer()?.querySelector('.leaflet-tile-loaded')) tileError = false; });
      tiles.addTo(map);
      L.rectangle(box, { color: mapInk, weight: 1.5, fill: false, dashArray: '5 6', interactive: false }).addTo(map);
      canvas = L.canvas({ padding: 0.5 });
      overlay = L.layerGroup().addTo(map);
      pins = L.layerGroup().addTo(map);
      map.on('click', ({ latlng }) => addMapPin([latlng.lat, latlng.lng]));
      map.on('keydown', ({ originalEvent }: { originalEvent: KeyboardEvent }) => {
        if (originalEvent.key !== 'Enter' || originalEvent.repeat || originalEvent.target !== mapElement || !map) return;
        originalEvent.preventDefault();
        const { lat, lng } = map.getCenter();
        addMapPin([lat, lng]);
      });
      ready = true;
    }).catch(() => { error = 'Peta tidak bisa dimuat. Muat ulang halaman untuk mencoba lagi.'; });
    return () => {
      disposed = true;
      routingRequest?.abort();
      searchRequest?.abort();
      pendingLookup?.request.abort();
      places = [];
      map?.remove();
      map = undefined;
    };
  });

  function addressLabel(label: string) {
    const text = document.createElement('span');
    text.textContent = label;
    return text;
  }

  function drawPins() {
    if (!map) return;
    pins.clearLayers();
    pinTooltip = undefined;
    places.forEach(({ id, point, label }, i) => {
      const selected = id === selectedId;
      const icon = L.divIcon({ className: selected ? 'middy-pin is-selected' : 'middy-pin', html: String(i + 1), iconSize: [30, 30], iconAnchor: [15, 15], tooltipAnchor: [0, -17] });
      const marker = L.marker(point, { icon, interactive: false, keyboard: false, zIndexOffset: selected ? 1000 : 0 }).addTo(pins);
      if (selected) {
        marker.bindTooltip(addressLabel(label), { permanent: true, direction: 'top', className: 'middy-pin-address' }).openTooltip();
        pinTooltip = marker.getTooltip();
      }
    });
  }

  async function openSearch() {
    expanded = true;
    await tick();
    if (expanded) addressInput.focus();
  }

  function collapseSheet() {
    expanded = false;
    sheetToggle.focus();
  }

  function handleEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || !expanded) return;
    event.preventDefault();
    collapseSheet();
  }

  function focusPin(pin: Pin) {
    if (!map) return;
    selectedId = pin.id;
    collapseSheet();
    map.setView(pin.point, Math.max(map.getZoom(), 15), { animate: false });
    drawPins();
  }

  function resetResult() {
    routingRequest?.abort();
    routingRequest = undefined;
    running = false;
    meeting = null;
    shareStatus = '';
    overlay?.clearLayers();
    error = '';
  }

  function addPlace(place: Place) {
    if (!inArea(place.point)) { error = 'Taruh pin di dalam area pencarian Jabodetabek.'; return; }
    resetResult();
    const pin: Pin = { ...place, vehicle: 'motor', id: nextPinId++ };
    places = [...places, pin];
    selectedId = pin.id;
    closeSearch();
    drawPins();
    if (map && !map.getBounds().pad(-0.1).contains(place.point)) map.panTo(place.point, { animate: false });
    return pin;
  }

  function addMapPin(point: Point) {
    const pin = addPlace({ point, label: point.map((value) => value.toFixed(5)).join(', ') });
    if (!pin) return;
    lookupQueue = lookupQueue.then(async () => {
      if (!places.some(({ id }) => id === pin.id)) return;
      const request = new AbortController();
      pendingLookup = { id: pin.id, request };
      try {
        const [lat, lon] = pin.point;
        const response = await fetch(`/api/reverse?lat=${lat}&lon=${lon}`, { signal: request.signal });
        if (!response.ok) return;
        const { label } = await response.json();
        const current = places.find(({ id }) => id === pin.id);
        if (!current || request.signal.aborted || typeof label !== 'string' || !label.trim()) return;
        current.label = label;
        if (selectedId === pin.id) pinTooltip?.setContent(addressLabel(label));
      } catch {
        // Leave the coordinate label when the address lookup is unavailable.
      } finally {
        pendingLookup = undefined;
      }
    });
  }

  function removePlace(index: number) {
    resetResult();
    const { id } = places[index];
    if (pendingLookup?.id === id) pendingLookup.request.abort();
    if (selectedId === id) selectedId = undefined;
    places = places.filter((_, i) => i !== index);
    drawPins();
  }

  function trySample() {
    resetResult();
    closeSearch();
    pendingLookup?.request.abort();
    selectedId = undefined;
    query = '';
    places = sample.map((place) => ({ ...place, id: nextPinId++ }));
    sheetToggle.focus();
    drawPins();
    fitResult();
    void findMeeting();
  }

  function closeSearch() {
    searchRequest?.abort();
    searchRequest = undefined;
    searching = false;
    matches = [];
    searchError = '';
  }

  async function searchAddress(event: SubmitEvent) {
    event.preventDefault();
    if (searching) return;
    const request = new AbortController();
    searchRequest = request;
    matches = [];
    searchError = '';
    searching = true;
    try {
      const response = await fetch(`/api/search?q=${encodeURIComponent(query.trim())}`, { signal: request.signal });
      const payload = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok) {
        searchError = typeof payload.message === 'string' ? payload.message : 'Pencarian gagal. Coba taruh pin di peta.';
        return;
      }
      matches = payload.places;
      if (!matches.length) searchError = 'Tidak ada hasil di area layanan. Coba nama jalan terdekat atau taruh pin di peta.';
    } catch {
      if (!request.signal.aborted) searchError = 'Pencarian gagal. Coba taruh pin di peta.';
    } finally {
      if (searchRequest === request) { searching = false; searchRequest = undefined; }
    }
  }

  function selectPlace(place: Place) {
    if (!addPlace(place)) return;
    query = '';
    addressInput.focus();
  }

  function chooseVehicle(index: number, vehicle: Vehicle) {
    resetResult();
    places[index].vehicle = vehicle;
  }

  function drawResult() {
    if (!map) return;
    overlay.clearLayers();
    if (!meeting) return;
    const paths = meeting.routes.map(({ points }) => points).filter((points) => points.length >= 2);
    for (const points of paths) {
      L.polyline(points, { renderer: canvas, color: mapInk, weight: 7, interactive: false, smoothFactor: 2 }).addTo(overlay);
    }
    for (const points of paths) {
      L.polyline(points, { renderer: canvas, color: mapLime, weight: 4, interactive: false, smoothFactor: 2 }).addTo(overlay);
    }
    L.circleMarker(meeting.best, { renderer: canvas, radius: 8, color: '#ffffff', weight: 2, fillColor: mapSun, fillOpacity: 1, interactive: false }).addTo(overlay);
  }

  function fitResult() {
    if (!map || !places.length) return;
    const area = L.latLngBounds(places.map(({ point }) => point));
    if (meeting) {
      area.extend(meeting.best);
      for (const { points } of meeting.routes) for (const point of points) area.extend(point);
    }
    const dockClearance = mapElement.getBoundingClientRect().bottom - dockActions.getBoundingClientRect().top;
    const bottomPadding = Math.min(map.getSize().y - 120, dockClearance + (expanded ? sheetBody.offsetHeight : 0) + 16);
    map.fitBounds(area, { paddingTopLeft: [34, 66], paddingBottomRight: [34, bottomPadding], maxZoom: 16, animate: false });
  }

  function chooseMeetingMode(mode: MeetingMode) {
    if (mode === meetingMode) return;
    meetingMode = mode;
    resetResult();
  }

  async function findMeeting() {
    if (running || places.length < 2) return;
    resetResult();
    expanded = true;
    sheetBody.scrollTop = 0;
    selectedId = undefined;
    drawPins();
    const request = new AbortController();
    routingRequest = request;
    running = true;
    try {
      const response = await fetch(`/api/meeting?mode=${meetingMode}`, {
        method: 'POST', signal: request.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify(places.map(({ point, vehicle }) => ({ point, vehicle }))),
      });
      const data = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok) {
        error = typeof data.message === 'string' ? data.message : 'Rute tidak bisa dihitung. Coba lagi.';
        return;
      }
      meeting = data.meeting;
      drawResult();
      await tick();
      if (request.signal.aborted) return;
      fitResult();
      if (expanded) sheetBody.scrollTop = modeOptions.offsetTop - 12;
    } catch {
      if (!request.signal.aborted) error = 'Tidak bisa terhubung ke layanan rute. Periksa koneksi, lalu coba lagi.';
    } finally {
      if (routingRequest === request) { running = false; routingRequest = undefined; }
    }
  }

  async function copyMeetingLink() {
    const link = shareUrl;
    try {
      await navigator.clipboard.writeText(link);
      if (link === shareUrl) shareStatus = 'Tautan disalin.';
    } catch {
      if (link === shareUrl) shareStatus = 'Salin alamat dari tautan Buka di peta.';
    }
  }

  const kilometers = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
  function distance(meters: number) { return meters >= 1000 ? `${kilometers.format(meters / 1000)} km` : `${Math.round(meters)} m`; }
</script>

<svelte:head>
  <title>Middy</title>
  <meta name="description" content="Cari titik temu di Jabodetabek berdasarkan jarak rute motor atau mobil." />
</svelte:head>

<header class="flex h-16 items-center bg-sun px-5 text-dust sm:px-8">
  <a href="/" class="inline-flex items-center gap-2.5 rounded-sm text-2xl font-bold tracking-tight">
    <svg aria-hidden="true" class="size-7" viewBox="0 0 28 28" fill="none"><path d="M4 7l10 7L24 7M14 14v9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="4" cy="7" r="3" fill="currentColor"/><circle cx="24" cy="7" r="3" fill="currentColor"/><circle cx="14" cy="14" r="4" fill="currentColor"/></svg>
    Middy
  </a>
</header>

<svelte:window onkeydown={handleEscape} />

<main class="relative isolate h-[calc(100dvh-4rem)] overflow-hidden bg-dust">
  <section class="absolute inset-0" aria-label="Peta jalan Jabodetabek">
    <p id="map-keys" class="sr-only">Gunakan tombol panah untuk menggeser peta, lalu tekan Enter untuk menaruh pin di tengah peta.</p>
    <div bind:this={mapElement} role="region" aria-label="Peta interaktif" aria-describedby="map-keys" class="middy-map absolute inset-0 z-0"></div>
    <div class="pointer-events-none absolute top-3 left-3 z-10 max-w-[calc(100%-4.25rem)] space-y-1.5 sm:top-4 sm:left-4">
      <div class="w-fit max-w-full rounded-xl border border-rule bg-dust/95 px-3 py-2 text-xs font-medium shadow-sm backdrop-blur-sm">
        {#if running}
          <span role="status">Membandingkan jarak rute…</span>
        {:else if meeting}
          <span role="status"><span class="mr-1 inline-block size-2 rounded-full bg-sun"></span> Titik temu ditemukan</span>
        {:else}
          Klik peta untuk menaruh pin
        {/if}
      </div>
      {#if tileError}
        <p class="w-fit rounded-xl border border-rule bg-dust/95 px-3 py-2 text-xs text-muted shadow-sm">Peta dasar tidak tersedia. Pin dan rute tetap berfungsi.</p>
      {/if}
      {#if error && !expanded}
        <p role="alert" class="w-fit rounded-xl border border-rule bg-dust px-3 py-2 text-xs text-[#8a3825] shadow-sm">{error}</p>
      {/if}
    </div>
  </section>

  <div class="middy-dock" class:expanded>
    <div class="middy-sheet">
      <div class="middy-sheet-clip">
        <section id="pin-panel" bind:this={sheetBody} inert={!expanded} class="middy-sheet-body px-4 pt-5 pb-4 sm:px-6" aria-labelledby="title">
          <div class="mb-4 flex items-start justify-between gap-3">
            <div>
              <h1 id="title" class="text-xl leading-tight font-bold tracking-tight sm:text-2xl">Cari titik temu yang adil</h1>
              <p class="mt-1 text-sm text-muted">Bandingkan jarak motor dan mobil dari semua titik awal.</p>
            </div>
            {#if !places.length}
              <button type="button" onclick={trySample} disabled={!ready} class="middy-icon-action bg-paper" aria-label="Coba contoh" title="Coba contoh">
                <svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"><path d="m9 5 11 7-11 7V5Z"/></svg>
              </button>
            {/if}
          </div>
          {#if error}
            <p role="alert" class="mt-3 flex items-start gap-2.5 rounded-md bg-[#8a3825]/8 px-3 py-2.5 text-sm leading-relaxed text-[#8a3825]">
              <svg aria-hidden="true" class="mt-0.5 size-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5m0 4h.01"/></svg>
              {error}
            </p>
          {/if}
          <form onsubmit={searchAddress}>
            <label for="address" class="text-sm font-medium">Cari lokasi atau alamat</label>
            <div class="mt-1.5 flex gap-2">
              <input id="address" bind:this={addressInput} type="search" bind:value={query} minlength="2" maxlength="120" required placeholder="Misalnya Stasiun Bekasi" class="min-h-11 min-w-0 flex-1 rounded-md border border-control bg-dust px-3 text-sm placeholder:text-muted" />
              <button type="submit" class="middy-icon-action bg-paper" aria-label={searching ? 'Mencari…' : 'Cari'} title="Cari lokasi" aria-busy={searching} disabled={!ready || searching}>
                <svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round">
                  {#if searching}<path d="M5 12h.01m7 0h.01m7 0h.01" stroke-width="3" />{:else}<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>{/if}
                </svg>
              </button>
            </div>
            <p class="mt-1.5 text-xs leading-relaxed text-muted">Pencarian dan koordinat pin peta dikirim ke Photon untuk mencari alamat.</p>
          </form>
          {#if searchError}<p role="status" class="mt-2 text-sm text-[#8a3825]">{searchError}</p>{/if}
          {#if matches.length}
            <ul aria-label="Hasil pencarian lokasi" class="mt-2 divide-y divide-rule rounded-md border border-rule">
              {#each matches as match}
                <li><button type="button" onclick={() => selectPlace(match)} class="block w-full px-3 py-2 text-left text-sm hover:bg-wash">{match.label}</button></li>
              {/each}
            </ul>
          {/if}
          <h2 class="mt-4 mb-1 text-sm font-semibold">Titik awal</h2>
          {#if places.length}
            <ol aria-label="Daftar titik awal" class="mt-1 divide-y divide-rule border-y border-rule">
              {#each places as place, i (place.id)}
                <li class="flex min-h-11 items-center gap-2.5 py-1.5 text-sm">
                  <button type="button" onclick={() => focusPin(place)} class="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1.5 text-left hover:bg-wash">
                    <span class="grid size-6 shrink-0 place-items-center rounded-full bg-lime text-xs font-bold text-ink">{i + 1}</span>
                    <span class="min-w-0 [overflow-wrap:anywhere]">{place.label}</span>
                  </button>
                  <select aria-label={`Kendaraan titik awal ${i + 1}`} value={place.vehicle} onchange={(event) => chooseVehicle(i, event.currentTarget.value === 'car' ? 'car' : 'motor')} class="min-h-9 rounded-md border border-control bg-dust px-1.5 text-sm">
                    <option value="motor">Motor</option>
                    <option value="car">Mobil</option>
                  </select>
                  <button type="button" class="grid size-11 shrink-0 place-items-center rounded-md text-muted hover:bg-wash hover:text-ink" aria-label={`Hapus titik awal ${i + 1}`} title={`Hapus ${place.label}`} onclick={() => removePlace(i)}>
                    <svg aria-hidden="true" class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>
                  </button>
                </li>
              {/each}
            </ol>
          {:else}
            <p class="mt-1 rounded-lg bg-wash px-3 py-3 text-sm leading-relaxed text-muted">Belum ada titik awal. Pilih lokasi di peta atau cari alamat untuk menambahkan pin.</p>
          {/if}
          <fieldset bind:this={modeOptions} class="mt-4 min-w-0">
            <legend class="text-sm font-semibold">Prioritas titik temu</legend>
            <div class="mt-1.5 grid grid-cols-2 gap-2">
              <label class="flex cursor-pointer items-start gap-2 rounded-lg border border-rule bg-dust p-2.5 has-checked:border-ink has-checked:bg-lime/20">
                <input type="radio" name="meeting-mode" value="shortest" checked={meetingMode === 'shortest'} onchange={() => chooseMeetingMode('shortest')} class="mt-0.5 size-4 shrink-0 accent-sun" />
                <span class="text-sm leading-tight"><span class="font-semibold">Batasi jarak terjauh</span><small class="mt-1 block text-xs text-muted">Utamakan perjalanan terjauh yang lebih pendek.</small></span>
              </label>
              <label class="flex cursor-pointer items-start gap-2 rounded-lg border border-rule bg-dust p-2.5 has-checked:border-ink has-checked:bg-lime/20">
                <input type="radio" name="meeting-mode" value="balanced" checked={meetingMode === 'balanced'} onchange={() => chooseMeetingMode('balanced')} class="mt-0.5 size-4 shrink-0 accent-sun" />
                <span class="text-sm leading-tight"><span class="font-semibold">Jarak lebih merata</span><small class="mt-1 block text-xs text-muted">Perkecil selisih jarak antar pin.</small></span>
              </label>
            </div>
            {#if meetingMode === 'balanced'}
              <p class="mt-1.5 text-xs text-muted">Sebagian orang mungkin perlu menempuh jarak lebih jauh.</p>
            {/if}
          </fieldset>
          {#if meeting}
            <section class="mt-4 rounded-lg border border-rule bg-paper p-4" aria-labelledby="result">
              <h2 id="result" class="text-lg font-semibold text-ink">Titik temu terbaik</h2>
              <p class="mt-1 text-sm">Jarak terjauh ke titik temu: <strong class="tabular-nums">{distance(meeting.longest)}</strong></p>
              <p class="mt-1 text-sm">Selisih jarak terdekat dan terjauh: <strong class="tabular-nums">{distance(meeting.longest - Math.min(...meeting.routes.map(({ meters }) => meters)))}</strong></p>
              <p class="mt-2 text-sm leading-relaxed text-muted">Middy membandingkan {meeting.checked} calon titik dan memeriksa rute ke pilihan teratas. Hasil ini bukan jaminan titik terbaik di seluruh Jabodetabek.</p>
              <ol aria-label="Jarak perjalanan" class="mt-2 divide-y divide-rule border-b border-rule">
                {#each meeting.routes as route, i}
                  <li class="flex items-center gap-2 py-2 text-sm">
                    <span class="grid size-5 shrink-0 place-items-center rounded-full bg-lime text-xs font-bold text-ink">{i + 1}</span>
                    <span class="min-w-0 flex-1 break-words">{places[i].label} <span class="text-xs text-muted">· {vehicleNames[places[i].vehicle]}</span></span>
                    <strong class="shrink-0 tabular-nums">{distance(route.meters)}</strong>
                  </li>
                {/each}
              </ol>
              <div class="mt-4">
                <div class="flex flex-wrap gap-2">
                  <button type="button" onclick={copyMeetingLink} class="middy-icon-action bg-dust" aria-label="Salin tautan titik temu" title="Salin tautan titik temu">
                    <svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/></svg>
                  </button>
                  <a href={shareUrl} target="_blank" rel="noreferrer" class="middy-icon-action bg-dust" aria-label="Buka di peta" title="Buka di peta">
                    <svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4h7v7m0-7-9 9m8 0v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/></svg>
                  </a>
                </div>
                <p class="mt-1.5 text-xs text-muted">Tautan hanya berisi titik acuan, tanpa titik awal atau rute.</p>
                {#if shareStatus}<p role="status" class="mt-1 text-xs text-muted">{shareStatus}</p>{/if}
              </div>
            </section>
          {/if}
        </section>
      </div>
    </div>
    <div class="middy-dock-actions" bind:this={dockActions}>
      <button type="button" onclick={openSearch} aria-controls="pin-panel" class="middy-dock-button" disabled={!ready}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
        <span>Tambah pin</span>
      </button>
      <button type="button" bind:this={sheetToggle} onclick={() => expanded ? collapseSheet() : expanded = true} aria-expanded={expanded} aria-controls="pin-panel" disabled={!ready} class="middy-dock-button middy-dock-toggle">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>
        <span>Titik awal <span class="middy-dock-count">{places.length}</span></span>
      </button>
      <button type="button" onclick={findMeeting} disabled={places.length < 2 || running} class="middy-dock-button middy-dock-primary">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>
        <span>{running ? 'Mencari…' : 'Cari titik temu'}</span>
      </button>
    </div>
  </div>
</main>
