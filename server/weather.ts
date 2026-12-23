import type { Airport, AloftPoint, Forecast, LatLon, Observation, PlanData, Settings, SourceAttempt, Taf } from '../shared/types.ts';
import { distanceNm, interpolate } from '../shared/geo.ts';
import { latestPerStation, ON_FIELD_NM, parseAloft, parseAwcMetar, parseSurfaceForecast, parseSwob, parseTgftp, PRESSURE_LEVELS, type AwcMetar } from '../shared/parse.ts';

const USER_AGENT = 'vfr-arrival-planner/0.1 (personal preflight tool)';
const AWC = 'https://aviationweather.gov/api/data', OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
export type Fetcher = (url: string, ttlSeconds: number) => Promise<string>;

/** Caches successes only, shares requests in flight, times out, and retries once on a network error, 429 or 5xx.
 *  At most two requests at a time go to any one host, which keeps Open-Meteo from refusing bursts. */
export function createFetcher(fetchImpl: typeof fetch = fetch, retryMs = 800, timeoutMs = 12_000): Fetcher {
  const cache = new Map<string, { until: number; body: Promise<string> }>();
  const busy = new Map<string, number>(), waiting = new Map<string, (() => void)[]>();
  const slot = async <T>(host: string, work: () => Promise<T>): Promise<T> => {
    if ((busy.get(host) ?? 0) >= 2) await new Promise<void>(go => waiting.set(host, [...(waiting.get(host) ?? []), go]));
    else busy.set(host, (busy.get(host) ?? 0) + 1);
    try { return await work(); }
    finally { const next = waiting.get(host)?.shift(); if (next) next(); else busy.set(host, busy.get(host)! - 1); }
  };
  const once = (url: string) => slot(URL.canParse(url) ? new URL(url).host : url, async () => {
    const r = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });
    if (r.status === 204) return '';
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { retry: r.status >= 500 || r.status === 429, status: r.status });
    return r.text();
  });
  return (url, ttl) => {
    const now = Date.now();
    for (const [k, v] of cache) if (v.until < now) cache.delete(k);
    const hit = cache.get(url);
    if (hit) return hit.body;
    const body = once(url).catch(async e => {
      if (e.retry === false) throw e;
      await new Promise(r => setTimeout(r, e.status === 429 ? retryMs * 3 : retryMs));
      return once(url);
    });
    cache.set(url, { until: now + ttl * 1000, body });
    body.catch(() => cache.delete(url));
    return body;
  };
}
const msg = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return /timeout|aborted/i.test(m) ? 'timed out' : m; };
const json = (s: string) => (s === '' ? [] : JSON.parse(s));

export async function observe(get: Fetcher, to: Airport, area: Promise<Observation[]>, s: Settings, nowMs: number) {
  const field: LatLon = [to.lat, to.lon], attempts: SourceAttempt[] = [], found: Observation[] = [];
  const fresh = (o: Observation) => o.wind !== null && nowMs - o.obsTimeMs <= s.selection.staleObservationMinutes * 60e3;
  const note = (source: string, o: Observation | null, why = 'no station on the field') => {
    if (o) found.push(o);
    attempts.push({ source, ok: !!o && fresh(o), detail: !o ? why : !o.wind ? `${o.station}: wind not reported` : `${o.station}, ${Math.round((nowMs - o.obsTimeMs) / 60e3)} minutes old` });
    return !!o && fresh(o);
  };
  // Always fetched: it also gives the newest minute-by-minute wind to compare against.
  const box = 0.04, swobUrl = `https://api.weather.gc.ca/collections/swob-realtime/items?f=json&bbox=${[to.lon - box, to.lat - box, to.lon + box, to.lat + box].map(x => x.toFixed(3)).join()}&limit=10&sortby=-date_tm-value`;
  const swob = get(swobUrl, s.server.weatherCacheSeconds).then(t => ({ o: parseSwob(json(t), field), err: '' }), e => ({ o: null, err: msg(e) }));
  const id = to.observationStation;
  let ok = false, station = id;
  try {
    const list = await area, o = list.find(x => (id ? x.station === id : (x.stationDistanceNm ?? 99) <= ON_FIELD_NM)) ?? null;
    station ??= o?.station ?? null;
    ok = note('aviationweather.gov', o, id ? `${id} not in the reply` : undefined);
  } catch (e) { attempts.push({ source: 'aviationweather.gov', ok: false, detail: msg(e) }); }
  station ??= /^C[A-Z]{3}$/.test(to.ident) ? to.ident : null;
  if (!ok && station) {
    try { ok = note('NOAA text file', parseTgftp(await get(`https://tgftp.nws.noaa.gov/data/observations/metar/decoded/${station}.TXT`, s.server.weatherCacheSeconds), station)); }
    catch (e) { attempts.push({ source: 'NOAA text file', ok: false, detail: msg(e) }); }
  }
  const { o: latest, err } = await swob;
  if (!ok) note('Environment Canada', latest, err || 'no station on the field');
  const best = found.filter(fresh)[0] ?? found.sort((a, b) => b.obsTimeMs - a.obsTimeMs)[0] ?? null;
  return { observation: best, attempts, latest: latest && best && best.source !== latest.source && latest.obsTimeMs > best.obsTimeMs ? latest : null };
}

const isoHour = (ms: number) => new Date(ms).toISOString().slice(0, 13) + ':00';
const HOUR = 3600e3, floorHour = (ms: number) => Math.floor(ms / HOUR) * HOUR;
const url = (p: LatLon, model: string, vars: string[], a: number, b: number) =>
  `${OPEN_METEO}?latitude=${p[0].toFixed(3)}&longitude=${p[1].toFixed(3)}&hourly=${vars.join()}&wind_speed_unit=kn&timezone=UTC&start_hour=${isoHour(a)}&end_hour=${isoHour(b)}&models=${model}`;
// gem_seamless is avoided because it blends models without saying which one a value came from.
const MODELS = [['gem_hrdps_continental', 'Canadian HRDPS, 2.5 km'], ['gem_regional', 'Canadian regional model, coarser 10 km']] as const;

export async function forecastAt(get: Fetcher, p: LatLon, etaMs: number, ttl: number): Promise<{ forecast: Forecast | null; detail: string }> {
  const errors: string[] = [];
  for (const [id, label] of MODELS) {
    try {
      const f = parseSurfaceForecast(json(await get(url(p, id, ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'], floorHour(etaMs), floorHour(etaMs) + HOUR), ttl)), etaMs, label);
      if (f) return { forecast: f, detail: errors.length ? `${errors.join('; ')}. Using ${label}.` : '' };
      errors.push(`${label}: no data at this time`);
    } catch (e) { errors.push(`${label}: ${msg(e)}`); }
  }
  return { forecast: null, detail: errors.join('; ') };
}
export async function aloftAlong(get: Fetcher, a: LatLon, b: LatLon, etaMs: number, tasKt: number, ttl: number): Promise<{ points: AloftPoint[]; detail: string }> {
  const slow = (distanceNm(a, b) / (tasKt * 0.5)) * HOUR, from = floorHour(etaMs - slow), to = floorHour(etaMs) + HOUR;
  const vars = PRESSURE_LEVELS.flatMap(l => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`]);
  const positions = [1 / 6, 1 / 2, 5 / 6].map(f => interpolate(a, b, f));
  let detail = '';
  for (const [id, label] of MODELS) {
    try {
      const points = await Promise.all(positions.map(async p => parseAloft(json(await get(url(p, id, vars, from, to), ttl)), p)));
      if (points.every(p => p.hours.some(h => h.levels.length && Math.abs(h.timeMs - etaMs) <= HOUR))) return { points, detail: label };
      detail = `${label}: no data at this time`;
    } catch (e) { detail = `${label}: ${msg(e)}`; }
  }
  return { points: [], detail };
}

export async function buildPlanData(get: Fetcher, from: Airport, to: Airport, etaMs: number, settings: Settings, nowMs = Date.now()): Promise<PlanData> {
  const field: LatLon = [to.lat, to.lon], ttl = settings.server.weatherCacheSeconds, fttl = settings.server.forecastCacheSeconds;
  const metars = async (query: string) => latestPerStation(json(await get(`${AWC}/metar?${query}&format=json&hours=3`, ttl)) as AwcMetar[]).map(m => parseAwcMetar(m, field));
  const area = metars(`bbox=${[to.lat - 1, to.lon - 1.4, to.lat + 1, to.lon + 1.4].map(x => x.toFixed(2)).join()}`);
  const wanted = [...new Set([...to.contextStations, ...(/^[CKP][A-Z]{3}$/.test(from.ident) ? [from.ident] : [])])];
  const context = (async () => {
    const all = await area, own = to.observationStation;
    const missing = wanted.filter(w => !all.some(o => o.station === w));
    const extra = missing.length ? await metars(`ids=${missing.join()}`).catch(() => []) : [];
    const others = [...all, ...extra].filter(o => o.station !== own && (o.stationDistanceNm ?? 0) > ON_FIELD_NM).sort((a, b) => a.stationDistanceNm! - b.stationDistanceNm!);
    const near = to.contextStations.length ? [] : others.slice(0, 3);
    return others.filter(o => wanted.includes(o.station) || near.includes(o));
  })();
  const tafs = (async (): Promise<Taf[]> => {
    const near = to.tafStations.length ? to.tafStations : (await area).filter(o => /^[CKP][A-Z]{3}$/.test(o.station)).sort((a, b) => a.stationDistanceNm! - b.stationDistanceNm!).slice(0, 8).map(o => o.station);
    if (!near.length) return [];
    const rows: any[] = json(await get(`${AWC}/taf?ids=${near.join()}&format=json`, ttl));
    return rows.map(t => ({ station: t.icaoId, distanceNm: distanceNm([t.lat, t.lon], field), raw: t.rawTAF })).sort((a, b) => a.distanceNm - b.distanceNm).slice(0, 1);
  })();
  const settle = <T>(p: Promise<T>, empty: T) => p.then(v => ({ v, e: '' }), e => ({ v: empty, e: msg(e) }));
  const [obs, fc, al, ctx, tf] = await Promise.all([
    observe(get, to, area, settings, nowMs), forecastAt(get, field, etaMs, fttl),
    aloftAlong(get, [from.lat, from.lon], field, etaMs, settings.aircraft.cruiseTasKt, fttl), settle(context, []), settle(tafs, []),
  ]);
  return { from, to, etaMs, fetchedAtMs: nowMs, settings, observation: obs.observation, observationAttempts: obs.attempts, latestStationWind: obs.latest,
    forecast: fc.forecast, forecastDetail: fc.detail, aloft: al.points, aloftDetail: al.detail, context: ctx.v, contextDetail: ctx.e, tafs: tf.v, tafDetail: tf.e };
}
