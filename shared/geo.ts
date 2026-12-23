import type { LatLon } from './types.ts';
const RAD = Math.PI / 180;
const EARTH_RADIUS_NM = 3440.065;
export const FT_PER_NM = 6076.12;
export const norm360 = (deg: number) => ((deg % 360) + 360) % 360;
/** Signed smallest angle from b to a, -180..180. */
export const angleDiff = (aDeg: number, bDeg: number) => { const d = norm360(aDeg - bDeg); return d > 180 ? d - 360 : d; };
/** Pilot style: 001..360, never 000. */
export const formatHeading = (deg: number) => String(norm360(Math.round(deg)) || 360).padStart(3, '0');

export function bearingTrueDeg(a: LatLon, b: LatLon): number {
  const p1 = a[0] * RAD, p2 = b[0] * RAD, d = (b[1] - a[1]) * RAD;
  return norm360(Math.atan2(Math.sin(d) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(d)) / RAD);
}
export function distanceNm(a: LatLon, b: LatLon): number {
  const p1 = a[0] * RAD, p2 = b[0] * RAD;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function destination(a: LatLon, bearingDeg: number, distNm: number): LatLon {
  const p = a[0] * RAD, t = bearingDeg * RAD, d = distNm / EARTH_RADIUS_NM;
  const p2 = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(t));
  const l2 = a[1] * RAD + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(p2));
  return [p2 / RAD, l2 / RAD];
}
export function interpolate(a: LatLon, b: LatLon, fraction: number): LatLon {
  return destination(a, bearingTrueDeg(a, b), distanceNm(a, b) * fraction);
}
const POINTS = ['north', 'north-northeast', 'northeast', 'east-northeast', 'east', 'east-southeast', 'southeast', 'south-southeast', 'south', 'south-southwest', 'southwest', 'west-southwest', 'west', 'west-northwest', 'northwest', 'north-northwest'];
export const compass16 = (deg: number) => POINTS[Math.round(norm360(deg) / 22.5) % 16];
export const compass8 = (deg: number) => POINTS[(Math.round(norm360(deg) / 45) % 8) * 2];
