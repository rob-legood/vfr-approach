import type { AloftPoint, LatLon } from './types.ts';
import { bearingTrueDeg, distanceNm, interpolate, norm360 } from './geo.ts';
const RAD = Math.PI / 180;
export interface AloftWind { directionTrueDeg: number; speedKt: number }

/** Null when the wind makes the track impossible. */
export function windTriangle(trackTrueDeg: number, tasKt: number, wind: AloftWind): { groundspeedKt: number; headingTrueDeg: number } | null {
  const a = (wind.directionTrueDeg - trackTrueDeg) * RAD;
  const s = (wind.speedKt * Math.sin(a)) / tasKt;
  if (Math.abs(s) >= 1) return null;
  const gs = tasKt * Math.sqrt(1 - s * s) - wind.speedKt * Math.cos(a);
  return gs <= 0 ? null : { groundspeedKt: gs, headingTrueDeg: norm360(trackTrueDeg + Math.asin(s) / RAD) };
}
/** Vector interpolation by height. Below the lowest level uses the lowest; above the highest is unknown. */
export function aloftAt(point: AloftPoint, timeMs: number, altitudeFt: number): AloftWind | null {
  const hours = point.hours.filter(h => h.levels.length);
  if (!hours.length) return null;
  const hour = hours.reduce((a, b) => (Math.abs(b.timeMs - timeMs) < Math.abs(a.timeMs - timeMs) ? b : a));
  if (Math.abs(hour.timeMs - timeMs) > 90 * 60e3) return null;
  const lv = [...hour.levels].sort((a, b) => a.heightFt - b.heightFt);
  if (altitudeFt <= lv[0].heightFt) return lv[0];
  const i = lv.findIndex(l => l.heightFt >= altitudeFt);
  if (i < 0) return null;
  const f = (altitudeFt - lv[i - 1].heightFt) / (lv[i].heightFt - lv[i - 1].heightFt);
  const uv = (l: AloftWind) => [l.speedKt * Math.sin(l.directionTrueDeg * RAD), l.speedKt * Math.cos(l.directionTrueDeg * RAD)];
  const [u0, v0] = uv(lv[i - 1]), [u1, v1] = uv(lv[i]);
  const u = u0 + (u1 - u0) * f, v = v0 + (v1 - v0) * f;
  return { directionTrueDeg: norm360(Math.atan2(u, v) / RAD), speedKt: Math.hypot(u, v) };
}
export interface FlightEstimate { distanceNm: number; minutes: number; groundspeedKt: number; departureMs: number; windUsed: boolean; midWind: AloftWind | null; midHeadingTrueDeg: number | null; midTrackTrueDeg: number }
/** Works back from the ETA. If any wind is missing the whole estimate falls back to still air, and says so. */
export function estimateFlight(from: LatLon, to: LatLon, tasKt: number, altitudeFt: number, points: AloftPoint[], etaMs: number): FlightEstimate {
  const dist = distanceNm(from, to), n = points.length, mid = interpolate(from, to, 0.5), midTrack = bearingTrueDeg(mid, to);
  let minutes = (dist / tasKt) * 60, ok = n > 0;
  for (let pass = 0; ok && pass < 3; pass++) {
    let total = 0;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      const w = aloftAt(points[i], etaMs - minutes * (1 - f) * 60e3, altitudeFt);
      const t = w && windTriangle(bearingTrueDeg(interpolate(from, to, f), to), tasKt, w);
      if (!t) { ok = false; break; }
      total += (dist / n / t.groundspeedKt) * 60;
    }
    if (ok) minutes = total;
  }
  if (!ok) minutes = (dist / tasKt) * 60;
  const midWind = ok ? aloftAt(points[Math.floor(n / 2)], etaMs - minutes * 30e3, altitudeFt) : null;
  return { distanceNm: dist, minutes, groundspeedKt: dist / (minutes / 60), departureMs: etaMs - minutes * 60e3, windUsed: ok, midWind,
    midTrackTrueDeg: midTrack, midHeadingTrueDeg: midWind ? windTriangle(midTrack, tasKt, midWind)?.headingTrueDeg ?? null : null };
}
/** CAR 602.34: above 3,000 ft AGL, magnetic track 000-179 odd thousands + 500, 180-359 even + 500 (VFR). */
export function cruisingAltitudeWarning(altitudeFt: number, trackMagDeg: number, groundElevationFt: number): string | null {
  if (altitudeFt - groundElevationFt <= 3000) return null;
  const east = norm360(trackMagDeg) < 180, k = (altitudeFt - 500) / 1000;
  if (Number.isInteger(k) && (k % 2 === 1) === east) return null;
  return `${altitudeFt.toLocaleString('en-CA')} ft is not a VFR cruising altitude for this ${east ? 'eastbound' : 'westbound'} track. Use ${east ? 'odd' : 'even'} thousands plus 500 above 3,000 ft AGL.`;
}
