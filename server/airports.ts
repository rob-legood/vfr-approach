import fs from 'node:fs';
import type { Airport, CircuitDirection, LatLon, Runway, RunwayEnd } from '../shared/types.ts';
import { angleDiff, bearingTrueDeg, destination, distanceNm, FT_PER_NM } from '../shared/geo.ts';
import { magneticToTrueDeg, trueToMagneticDeg, variationEastDeg } from '../shared/magnetic.ts';

const root = new URL('../', import.meta.url);
type Row = Record<string, string>;
export function parseCsv(text: string): Row[] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift() ?? [];
  return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const read = (f: string) => parseCsv(fs.readFileSync(new URL(`data/ourairports/${f}.csv`, root), 'utf8'));
const n = (s: string | undefined) => (s === undefined || s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));

interface Db { airports: Map<string, Row>; runways: Map<string, Row[]>; freqs: Map<string, Row[]> }
let db: Db | null = null;
function load(): Db {
  if (db) return db;
  const airports = new Map(read('airports').filter(a => ['CA', 'US'].includes(a.iso_country) && /_airport$/.test(a.type)).map(a => [a.ident, a]));
  const group = (rows: Row[]) => { const m = new Map<string, Row[]>(); for (const r of rows) if (airports.has(r.airport_ident)) m.set(r.airport_ident, [...(m.get(r.airport_ident) ?? []), r]); return m; };
  return (db = { airports, runways: group(read('runways')), freqs: group(read('airport-frequencies')) });
}
export const loadAirports = () => load().airports.size;
export function searchAirports(q: string, canadaOnly: boolean) {
  const s = q.trim().toUpperCase();
  if (s.length < 2) return [];
  const out: { ident: string; name: string; place: string; score: number }[] = [];
  for (const a of load().airports.values()) {
    if (canadaOnly && a.iso_country !== 'CA') continue;
    const codes = [a.ident, a.icao_code, a.gps_code, a.local_code, a.iata_code].map(c => c.toUpperCase());
    const text = `${a.name} ${a.municipality}`.toUpperCase();
    const score = codes.includes(s) ? 0 : codes.some(c => c.startsWith(s)) ? 1 : text.startsWith(s) ? 2 : text.includes(s) ? 3 : 9;
    if (score < 9) out.push({ ident: a.ident, name: a.name, place: `${a.municipality}, ${a.iso_region.slice(3)}`, score });
  }
  return out.sort((a, b) => a.score - b.score || a.ident.localeCompare(b.ident)).slice(0, 12);
}
export function isPaved(surface: string) {
  return /^(asp|bit|con|pem|pav|tar)/i.test(surface.trim()) && !/turf|grass|grs|gr[ae]?v|gvl|gre|dirt|sand/i.test(surface);
}
interface Override {
  name?: string; elevationFt?: number; observationStation?: string; contextStations?: string[]; tafStations?: string[];
  radio?: { frequencyMhz: number; callName: string; areaRadiusNm: number; areaTopFt: number | null; verified: boolean };
  circuitHeightFt?: { aboveAerodrome: number; verified: boolean }; circuits?: Record<string, { direction: CircuitDirection; verified: boolean }>;
  geometrySource?: string;
  runways?: { lengthFt: number; widthFt: number; surface: string; paved: boolean; note?: string; ends: { ident: string; headingMagDeg: number; threshold: LatLon }[] }[];
}
export class UserError extends Error {}

export function withCircuit(file: Record<string, Override>, airport: string, end: string, direction: unknown, verified: unknown): Record<string, Override> {
  if (direction !== 'left' && direction !== 'right') throw new UserError('Circuit direction must be left or right.');
  if (typeof verified !== 'boolean') throw new UserError('Verified must be true or false.');
  const entry = file[airport] ?? {};
  return { ...file, [airport]: { ...entry, circuits: { ...entry.circuits, [end]: { direction, verified } } } };
}
/** Saves one runway end's circuit to data/airports.json. Writes a temporary file first so a crash cannot leave half a file. */
export function saveCircuit(body: any) {
  const a = getAirport(String(body?.airport ?? ''), new Date()), end = String(body?.end ?? '');
  if (!a.runways.some(r => r.ends.some(e => e.ident === end))) throw new UserError(`${a.ident} has no runway ${end}.`);
  const path = dataFile, tmp = new URL('data/airports.json.tmp', root);
  const next = withCircuit(JSON.parse(fs.readFileSync(path, 'utf8')), a.ident, end, body.direction, body.verified);
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
  fs.renameSync(tmp, path);
  return next[a.ident].circuits![end];
}

const dataFile = new URL('data/airports.json', root);
export function getAirport(code: string, when: Date, overrides: URL = dataFile): Airport {
  const { airports, runways, freqs } = load(), c = code.trim().toUpperCase();
  const a = airports.get(c) ?? [...airports.values()].find(x => [x.icao_code, x.gps_code, x.local_code].includes(c));
  if (!a) throw new UserError(`No Canadian or US airport found for "${c}".`);
  const o: Override = JSON.parse(fs.readFileSync(overrides, 'utf8'))[a.ident] ?? {};
  const lat = Number(a.latitude_deg), lon = Number(a.longitude_deg);
  const elevationFt = o.elevationFt ?? n(a.elevation_ft);
  if (elevationFt === null) throw new UserError(`${a.ident} has no elevation in OurAirports. Add it to data/airports.json.`);
  const v = variationEastDeg(lat, lon, elevationFt, when), checks: string[] = [];
  const circuit = (ident: string) => {
    const k = o.circuits?.[ident];
    if (k && k.direction !== 'left' && k.direction !== 'right') throw new UserError(`Circuit direction for ${a.ident} ${ident} must be "left" or "right" in data/airports.json.`);
    return { direction: k?.direction ?? ('left' as const), verified: k?.verified === true };
  };
  const listed = (runways.get(a.ident) ?? []).filter(r => r.closed !== '1');
  let rw: Runway[];
  if (o.runways) {
    rw = o.runways.map(r => ({ lengthFt: r.lengthFt, widthFt: r.widthFt, surface: r.surface, paved: r.paved, note: r.note, approximatePosition: false,
      ends: r.ends.map((e): RunwayEnd => ({ ...e, headingTrueDeg: magneticToTrueDeg(e.headingMagDeg, v), headingSource: 'published magnetic heading', circuit: circuit(e.ident) })) as [RunwayEnd, RunwayEnd] }));
    crossCheck(rw, listed, checks);
    const oe = n(a.elevation_ft);
    if (oe !== null && oe !== elevationFt) checks.unshift(`Elevation: ${elevationFt} ft in your data, ${oe} ft in OurAirports.`);
  } else rw = listed.flatMap(r => fromCsv(r, [lat, lon], v, circuit, checks));
  const f = freqs.get(a.ident) ?? [], towered = f.some(x => x.type === 'TWR');
  const common = f.find(x => /^(CTAF|ATF|UNIC|UNICOM|MF|TWR)$/i.test(x.type));
  const callName = `${a.municipality || a.name} traffic`;
  return {
    ident: a.ident, name: o.name ?? a.name, lat, lon, elevationFt, country: a.iso_country, variationEastDeg: v, towered,
    radio: o.radio ?? { frequencyMhz: n(common?.frequency_mhz), callName, areaRadiusNm: 5, areaTopFt: null, verified: false },
    circuitHeightFt: o.circuitHeightFt ?? { aboveAerodrome: 1000, verified: false }, runways: rw, geometrySource: o.geometrySource ?? 'OurAirports', dataChecks: checks,
    observationStation: o.observationStation ?? null, contextStations: o.contextStations ?? [], tafStations: o.tafStations ?? [],
  };
}
function fromCsv(r: Row, airport: LatLon, v: number, circuit: (i: string) => { direction: CircuitDirection; verified: boolean }, checks: string[]): Runway[] {
  const m = r.le_ident.match(/^(\d{1,2})([LRC]?)$/);
  if (!m || !/^\d{1,2}[LRC]?$/.test(r.he_ident)) return []; // helipads and water lanes have no usable heading
  const name = `${r.le_ident}/${r.he_ident}`, lengthFt = n(r.length_ft) || null, widthFt = n(r.width_ft) || null;
  const le = [n(r.le_latitude_deg), n(r.le_longitude_deg)], he = [n(r.he_latitude_deg), n(r.he_longitude_deg)];
  const haveCoords = ![...le, ...he].includes(null);
  const nominal = magneticToTrueDeg(Number(m[1]) * 10, v), listed = n(r.le_heading_degT);
  let heading: number, source: string, t1: LatLon, t2: LatLon, approximatePosition = false;
  const coordLen = haveCoords ? distanceNm(le as LatLon, he as LatLon) * FT_PER_NM : 0;
  const coordHeading = coordLen > 300 ? bearingTrueDeg(le as LatLon, he as LatLon) : null;
  if (coordHeading !== null && Math.abs(angleDiff(coordHeading, nominal)) <= 20) {
    heading = coordHeading; source = 'runway-end coordinates'; t1 = le as LatLon; t2 = he as LatLon;
    if (lengthFt && Math.abs(coordLen - lengthFt) / lengthFt > 0.05) checks.push(`Runway ${name}: coordinates are ${Math.round(coordLen).toLocaleString('en-CA')} ft apart but the listed length is ${lengthFt.toLocaleString('en-CA')} ft. Position on the map is uncertain.`);
    if (listed !== null && Math.abs(angleDiff(listed, heading)) >= 3) checks.push(`Runway ${name}: listed heading ${Math.round(listed)}° true, coordinates give ${Math.round(heading)}°. Coordinates used.`);
  } else {
    const good = listed !== null && Math.abs(angleDiff(listed, nominal)) <= 20;
    heading = good ? listed! : nominal; source = good ? 'OurAirports heading' : 'runway number only, within about 5°'; approximatePosition = true;
    const h = (lengthFt ?? 3000) / FT_PER_NM / 2; t1 = destination(airport, heading + 180, h); t2 = destination(airport, heading, h);
    checks.push(`Runway ${name}: no usable end coordinates, so it is drawn centred on the airport. Heading from ${source}.`);
  }
  const end = (ident: string, trueDeg: number, threshold: LatLon): RunwayEnd => ({ ident, headingTrueDeg: (trueDeg + 360) % 360, headingMagDeg: trueToMagneticDeg(trueDeg, v), headingSource: source, threshold, circuit: circuit(ident) });
  return [{ lengthFt, widthFt, surface: r.surface || 'not listed', paved: isPaved(r.surface), approximatePosition, ends: [end(r.le_ident, heading, t1), end(r.he_ident, heading + 180, t2)] }];
}
function crossCheck(mine: Runway[], listed: Row[], checks: string[]) {
  for (const r of mine) {
    const name = r.ends.map(e => e.ident).join('/'), o = listed.find(x => x.le_ident === r.ends[0].ident && x.he_ident === r.ends[1].ident);
    if (!o) { checks.push(`Runway ${name}: not in OurAirports.`); continue; }
    if (n(o.length_ft) !== r.lengthFt) checks.push(`Runway ${name}: ${r.lengthFt?.toLocaleString('en-CA')} ft in your data, ${Number(o.length_ft).toLocaleString('en-CA')} ft in OurAirports.`);
    const h = n(o.le_heading_degT);
    if (h !== null && Math.abs(angleDiff(h, r.ends[0].headingTrueDeg)) >= 3) checks.push(`Runway ${name}: your heading is ${Math.round(r.ends[0].headingTrueDeg)}° true, OurAirports says ${h}°.`);
    const c = [o.le_latitude_deg, o.le_longitude_deg, o.he_latitude_deg, o.he_longitude_deg].map(n);
    if (!c.includes(null) && r.lengthFt) {
      const len = distanceNm([c[0]!, c[1]!], [c[2]!, c[3]!]) * FT_PER_NM;
      if (Math.abs(len - r.lengthFt) / r.lengthFt > 0.05) checks.push(`Runway ${name}: OurAirports end coordinates are ${Math.round(len).toLocaleString('en-CA')} ft apart, not ${r.lengthFt.toLocaleString('en-CA')} ft.`);
    }
    const drawn = distanceNm(r.ends[0].threshold, r.ends[1].threshold) * FT_PER_NM;
    if (r.lengthFt && Math.abs(drawn - r.lengthFt) / r.lengthFt > 0.05) checks.push(`Runway ${name}: the map geometry is ${Math.round(drawn).toLocaleString('en-CA')} ft long, not ${r.lengthFt.toLocaleString('en-CA')} ft.`);
  }
}
