import type { AloftPoint, Forecast, LatLon, Observation, Wind } from './types.ts';
import { distanceNm } from './geo.ts';
const M_TO_FT = 3.28084, KMH_TO_KT = 1 / 1.852;
export const ON_FIELD_NM = 2;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Reads the wind group from a raw METAR. Null when absent, slashed out or not in knots. */
export function parseMetarWind(raw: string): Wind | null {
  const m = raw.match(/(?:^|\s)(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT(?=\s|$)/);
  if (!m || (m[1] !== 'VRB' && Number(m[1]) > 360)) return null;
  const w: Wind = { directionTrueDeg: m[1] === 'VRB' ? 'VRB' : Number(m[1]), speedKt: Number(m[2]), gustKt: m[3] ? Number(m[3]) : null };
  const v = raw.split(' RMK')[0].match(/\s(\d{3})V(\d{3})(?=\s|$)/);
  if (v) w.variableTrueDeg = [Number(v[1]), Number(v[2])];
  return w;
}
export interface AwcMetar { icaoId: string; obsTime: number; lat: number; lon: number; rawOb: string; visib?: number | string; altim?: number; clouds?: { cover: string; base: number | null }[]; cover?: string; fltCat?: string }
export function parseAwcMetar(m: AwcMetar, near: LatLon): Observation {
  return {
    station: m.icaoId, stationDistanceNm: distanceNm([m.lat, m.lon], near), source: 'aviationweather.gov', obsTimeMs: m.obsTime * 1000,
    wind: parseMetarWind(m.rawOb), raw: m.rawOb,
    cloud: m.clouds?.length ? m.clouds.map(c => c.cover + (c.base === null || c.base === undefined ? '' : ` ${c.base.toLocaleString('en-CA')} ft`)).join(', ') : m.cover ?? null,
    visibility: m.visib === undefined || m.visib === null ? null : `${m.visib} SM`,
    altimeter: num(m.altim) === null ? null : `${(m.altim! * 0.02953).toFixed(2)} inHg`, flightCategory: m.fltCat ?? null,
  };
}
export const latestPerStation = (list: AwcMetar[]) => {
  const by = new Map<string, AwcMetar>();
  for (const m of list) if (m?.icaoId && m.rawOb && (by.get(m.icaoId)?.obsTime ?? 0) < m.obsTime) by.set(m.icaoId, m);
  return [...by.values()];
};
export function parseTgftp(text: string, station: string): Observation {
  const t = text.match(/(\d{4})\.(\d{2})\.(\d{2}) (\d{2})(\d{2}) UTC/), ob = text.match(/^ob: (.+)$/m);
  if (!t || !ob || !ob[1].includes(station)) throw new Error('unexpected text format');
  const has = (label: string) => text.match(new RegExp(`^${label}: (.+?)(?::0)?$`, 'm'))?.[1] ?? null;
  return { station, stationDistanceNm: null, source: 'NOAA text file', obsTimeMs: Date.UTC(+t[1], +t[2] - 1, +t[3], +t[4], +t[5]),
    wind: parseMetarWind(ob[1]), raw: ob[1], cloud: has('Sky conditions'), visibility: has('Visibility'), altimeter: has('Pressure \\(altimeter\\)') };
}
/** Environment Canada surface observations: 2-minute mean wind and 10-minute peak, km/h, degrees true. */
export function parseSwob(json: any, near: LatLon): Observation | null {
  const rows = (json?.features ?? []).map((f: any) => {
    const p = f.properties ?? {}, c = f.geometry?.coordinates ?? [];
    const uom = p['avg_wnd_spd_10m_pst2mts-uom'], peakUom = p['max_wnd_spd_10m_pst10mts-uom'];
    const dir = num(p.avg_wnd_dir_10m_pst2mts), spd = num(p.avg_wnd_spd_10m_pst2mts), peak = num(p.max_wnd_spd_10m_pst10mts);
    return { p, dir, spd: uom === 'km/h' ? spd : null, peak: peakUom === 'km/h' ? peak : null, d: distanceNm([c[1], c[0]], near), t: Date.parse(p['date_tm-value'] ?? p.obs_date_tm) };
  }).filter((r: any) => r.spd !== null && (r.dir !== null || r.spd === 0) && r.d <= ON_FIELD_NM && Number.isFinite(r.t));
  if (!rows.length) return null;
  const r = rows.reduce((a: any, b: any) => (b.t > a.t ? b : a));
  const speedKt = Math.round(r.spd * KMH_TO_KT), peakKt = r.peak === null ? null : Math.round(r.peak * KMH_TO_KT);
  return {
    station: String(r.p['stn_nam-value'] ?? 'station'), stationDistanceNm: r.d, source: 'Environment Canada', obsTimeMs: r.t,
    wind: { directionTrueDeg: r.dir ?? 0, speedKt, gustKt: peakKt !== null && peakKt - speedKt >= 5 ? peakKt : null },
    raw: `2-minute mean ${r.dir ?? 'calm'}° ${r.spd} km/h, 10-minute peak ${r.peak ?? 'not reported'} km/h`, cloud: null, visibility: null, altimeter: null,
  };
}
/** Nearest hour for the mean wind. Open-Meteo gusts are the maximum over the PRECEDING hour, so use the hour ending at or after the ETA. */
export function parseSurfaceForecast(json: any, etaMs: number, model: string): Forecast | null {
  const h = json?.hourly;
  if (!h?.time || json.hourly_units?.wind_speed_10m !== 'kn') return null;
  const t: number[] = h.time.map((s: string) => Date.parse(s + 'Z'));
  const i = t.reduce((b, x, k) => (Math.abs(x - etaMs) < Math.abs(t[b] - etaMs) ? k : b), 0);
  const g = t.findIndex(x => x >= etaMs);
  const speed = num(h.wind_speed_10m?.[i]), dir = num(h.wind_direction_10m?.[i]);
  if (speed === null || dir === null || Math.abs(t[i] - etaMs) > 30 * 60e3 || g < 0) return null;
  const gust = num(h.wind_gusts_10m?.[g]);
  if (gust === null) return null;
  return { model, validTimeMs: t[i], gustHourMs: t[g], wind: { directionTrueDeg: dir, speedKt: speed, gustKt: gust > speed ? gust : null } };
}
export const PRESSURE_LEVELS = [950, 925, 900, 850, 800, 700];
export function parseAloft(json: any, position: LatLon): AloftPoint {
  const h = json?.hourly;
  if (!h?.time) throw new Error('no hourly data');
  return { position, hours: h.time.map((s: string, i: number) => ({
    timeMs: Date.parse(s + 'Z'),
    levels: PRESSURE_LEVELS.flatMap(p => {
      const z = num(h[`geopotential_height_${p}hPa`]?.[i]), d = num(h[`wind_direction_${p}hPa`]?.[i]), s = num(h[`wind_speed_${p}hPa`]?.[i]);
      return z === null || d === null || s === null ? [] : [{ heightFt: z * M_TO_FT, directionTrueDeg: d, speedKt: s }];
    }),
  })) };
}
