import { json, type RequestHandler } from '@sveltejs/kit';
import { inArea, type Origin } from '#lib/model.ts';
import { findRoadMeeting } from '#lib/server/road-meeting.ts';
import { valhalla } from '#lib/server/valhalla.ts';

function validOrigin(value: unknown): value is Origin {
  if (!value || typeof value !== 'object' || !('point' in value) || !('vehicle' in value)) return false;
  return inArea(value.point) && (value.vehicle === 'motor' || value.vehicle === 'car');
}

const headers = { 'cache-control': 'no-store' };
export const POST: RequestHandler = async ({ request, fetch, url }) => {
  const mode = url.searchParams.get('mode') ?? 'shortest';
  if (mode !== 'shortest' && mode !== 'balanced') {
    return json({ message: 'Pilih cara menentukan titik temu yang tersedia.' }, { status: 400, headers });
  }
  const body = await request.text();
  if (body.length > 16_384) {
    return json({ message: 'Permintaan rute terlalu besar. Kurangi jumlah titik awal, lalu coba lagi.' }, { status: 413, headers });
  }
  let origins: unknown;
  try { origins = JSON.parse(body); } catch { origins = null; }
  if (!Array.isArray(origins) || origins.length < 2 || !origins.every(validOrigin)) {
    return json({ message: 'Tambahkan minimal dua titik awal di area Jabodetabek dan pilih Motor atau Mobil.' }, { status: 400, headers });
  }
  const endpoint = process.env.VALHALLA_URL;
  if (!endpoint) return json({ message: 'Layanan rute belum tersambung. Coba lagi setelah server rute aktif.' }, { status: 503, headers });
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(35_000)]);
    const meeting = await findRoadMeeting(valhalla(endpoint, fetch, signal), origins, mode);
    if (!meeting) return json({ message: 'Tidak ditemukan titik yang dapat dijangkau semua kendaraan. Coba geser titik awal lebih dekat ke jalan umum.' }, { status: 422, headers });
    return json({ meeting }, { headers });
  } catch {
    return json({ message: 'Layanan rute tidak dapat dihubungi. Coba cari titik temu lagi.' }, { status: 502, headers });
  }
};
