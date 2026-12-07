export type Point = [lat: number, lng: number];
export type Place = { point: Point; label: string };
export const vehicleNames = { motor: 'Motor', car: 'Mobil' } as const;
export type Vehicle = keyof typeof vehicleNames;
export type Origin = { point: Point; vehicle: Vehicle };
export type Route = { meters: number; points: Point[] };
export type MeetingMode = 'shortest' | 'balanced';
export type Meeting = { best: Point; routes: Route[]; longest: number; checked: number };

export const bounds = { south: -6.87, west: 106.30, north: -5.90, east: 107.32 };
export const sample: (Place & Origin)[] = [
  { label: 'Stasiun Bekasi', point: [-6.2368, 106.9975], vehicle: 'motor' },
  { label: 'Stasiun Tangerang', point: [-6.1766, 106.6319], vehicle: 'car' },
  { label: 'Stasiun Bogor', point: [-6.5945, 106.7902], vehicle: 'motor' },
];

export function meetingLink([latitude, longitude]: Point) {
  const lat = latitude.toFixed(6);
  const lng = longitude.toFixed(6);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`;
}

export function inArea(value: unknown): value is Point {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [lat, lng] = value;
  return typeof lat === 'number' && typeof lng === 'number' &&
    lat >= bounds.south && lat <= bounds.north && lng >= bounds.west && lng <= bounds.east;
}
