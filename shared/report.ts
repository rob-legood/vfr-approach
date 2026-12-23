import type { Observation, PlanData, RunwayEnd, Runway, Wind, LatLon } from './types.ts';
import { altitudes, planCircuit, type CircuitPlan } from './circuit.ts';
import { compass16, bearingTrueDeg, distanceNm, formatHeading } from './geo.ts';
import { trueToMagneticDeg, variationEastDeg } from './magnetic.ts';
import { cruisingAltitudeWarning, estimateFlight, type FlightEstimate } from './nav.ts';
import { selectRunway, type Assessment } from './runway.ts';

export type Basis = 'both-agree' | 'disagree' | 'forecast-only' | 'observation-only' | 'manual' | 'no-wind';
export interface Step { title: string; detail: string; at: LatLon; headingMagDeg: number; altitudeFt: number }
export interface RadioCall { when: string; text: string }
export interface EndPlan { runway: Runway; end: RunwayEnd; circuit: CircuitPlan; steps: Step[]; radio: RadioCall[]; topOfDescentNm: number; alternative: string | null }
export interface Report {
  basis: Basis; observed: Assessment | null; forecast: Assessment | null; manual: Assessment | null; latest: Assessment | null;
  observationAgeMin: number | null; stale: boolean; primaryEnd: string | null; primaryFrom: 'observed' | 'forecast' | 'manual' | null;
  confidence: 'High' | 'Medium' | 'Low' | 'None'; confidenceReasons: string[]; warnings: string[];
  flight: FlightEstimate; alt: ReturnType<typeof altitudes>; ends: EndPlan[]; reference: Wind | null; referenceLabel: string; referenceAssessment: Assessment | null;
}
const ft = (n: number) => Math.round(n).toLocaleString('en-CA');
const hdg = (n: number) => `${formatHeading(n)}°`;
const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
export const sayDigits = (s: string) => [...s].map(c => (c === 'L' ? 'left' : c === 'R' ? 'right' : c === 'C' ? 'centre' : DIGITS[+c] ?? c)).join(' ');
export function sayAltitude(n: number) {
  const k = Math.floor(n / 1000), r = n % 1000;
  return [k ? `${sayDigits(String(k))} thousand` : '', r === 0 ? '' : r % 100 === 0 ? `${DIGITS[r / 100]} hundred` : sayDigits(String(r))].filter(Boolean).join(' ');
}

export function buildEndPlans(d: PlanData, cruiseFt: number, flight: FlightEstimate): EndPlan[] {
  const { to, from, settings } = d, v = to.variationEastDeg, alt = altitudes(to.elevationFt, to.circuitHeightFt.aboveAerodrome);
  const field: LatLon = [to.lat, to.lon], dep: LatLon = [from.lat, from.lon];
  const mag = (t: number) => trueToMagneticDeg(t, v);
  return to.runways.flatMap(runway => runway.ends.map((end, i): EndPlan => {
    const circuit = planCircuit({ headingTrueDeg: end.headingTrueDeg, direction: end.circuit.direction, departure: dep,
      thresholds: { landing: end.threshold, far: runway.ends[1 - i].threshold }, distances: settings.circuitDistancesNm });
    const p = circuit.points, t = circuit.tracksTrueDeg, turn = end.circuit.direction, U = circuit.upwindCompass;
    const inboundNm = distanceNm(p.inbound, field);
    const drop = Math.max(0, cruiseFt - alt.transitFt);
    const tod = Math.min(flight.distanceNm, inboundNm + (drop / settings.aircraft.descentRateFpm / 60) * flight.groundspeedKt);
    const m = { cross: hdg(mag(t.cross)), down: hdg(mag(t.downwind)), base: hdg(mag(t.base)), final: hdg(end.headingMagDeg) };
    const inboundVar = variationEastDeg((from.lat + to.lat) / 2, (from.lon + to.lon) / 2, cruiseFt, new Date(d.etaMs));
    const cruiseMag = trueToMagneticDeg(t.inbound, inboundVar);
    const wca = flight.midHeadingTrueDeg === null ? '' : ` Heading about ${hdg(trueToMagneticDeg(flight.midHeadingTrueDeg, inboundVar))} with the winds aloft.`;
    const steps: Step[] = [
      { title: `Cruise from ${from.ident}`, detail: `Track ${hdg(cruiseMag)} at ${ft(cruiseFt)} ft.${wca}`, at: dep, headingMagDeg: cruiseMag, altitudeFt: cruiseFt },
      { title: 'Start down', detail: drop ? `About ${Math.round(tod)} NM out, ${ft(cruiseFt)} down to ${ft(alt.transitFt)} ft at ${settings.aircraft.descentRateFpm} ft/min` : `Already at or below ${ft(alt.transitFt)} ft; no cruise descent needed`, at: pointFrom(field, dep, tod), headingMagDeg: cruiseMag, altitudeFt: alt.transitFt },
      circuit.routeAround
        ? { title: `Route around to the ${U} side`, detail: `You arrive on the circuit side. Cross the ${circuit.crosses} path at least ${settings.circuitDistancesNm.routeAroundCrossing} NM out, watching for traffic on it, then track ${hdg(mag(t.toDescent))} at ${ft(alt.transitFt)} ft`, at: p.around.at(-1)!, headingMagDeg: mag(t.toDescent), altitudeFt: alt.transitFt }
        : { title: `Arrive on the ${U} side`, detail: `Already the upwind side. Track ${hdg(mag(t.toDescent))} at ${ft(alt.transitFt)} ft`, at: p.inbound, headingMagDeg: mag(t.toDescent), altitudeFt: alt.transitFt },
      { title: 'Descend, clear of the circuit', detail: `Turn to ${m.cross}, ${ft(alt.transitFt)} down to ${ft(alt.circuitFt)} ft. Be level before the runway`, at: p.descent, headingMagDeg: mag(t.cross), altitudeFt: alt.circuitFt },
      { title: 'Cross midfield, level', detail: `${m.cross} at ${ft(alt.circuitFt)} ft`, at: p.circuitHeight, headingMagDeg: mag(t.cross), altitudeFt: alt.circuitFt },
      { title: `Turn ${turn}, downwind`, detail: `${m.down} at ${ft(alt.circuitFt)} ft`, at: p.downwindStart, headingMagDeg: mag(t.downwind), altitudeFt: alt.circuitFt },
      { title: `Turn ${turn}, base`, detail: `${m.base}, descending from ${ft(alt.circuitFt)} ft`, at: p.baseStart, headingMagDeg: mag(t.base), altitudeFt: alt.circuitFt },
      { title: `Turn ${turn}, final`, detail: `${m.final}, landing runway ${end.ident}, field elevation ${ft(to.elevationFt)} ft`, at: p.finalStart, headingMagDeg: end.headingMagDeg, altitudeFt: to.elevationFt },
    ];
    // TC AIM RAC 4.5.7(a)(iv) (2009 text): report at least five minutes before ENTERING the area, joining, downwind, final and clear.
    const callNm = Math.min(flight.distanceNm, to.radio.areaRadiusNm + (flight.groundspeedKt * 5) / 60);
    const who = `${to.radio.callName}, ${settings.aircraft.type} ${settings.aircraft.callsign}`, rw = `runway ${sayDigits(end.ident)}`;
    const height = callNm > tod + 0.5 ? sayAltitude(cruiseFt) : `descending to ${sayAltitude(Math.min(cruiseFt, alt.transitFt))}`;
    const minute = String(new Date(Math.round(d.etaMs / 60e3) * 60e3).getUTCMinutes()).padStart(2, '0');
    const radio: RadioCall[] = [
      { when: `About ${Math.round(callNm)} NM out, 5 minutes before the area`, text: `${who}, ${sayDigits(String(Math.round(callNm)))} miles ${compass16(bearingTrueDeg(field, dep))}, ${height}, inbound for landing, estimating the field at ${sayDigits(minute)}, will cross midfield from the ${U} for ${turn} downwind ${rw}.` },
      { when: 'Joining', text: `${who}, ${U} side, crossing midfield at ${sayAltitude(alt.circuitFt)}, joining ${turn} downwind ${rw}.` },
      { when: 'Downwind', text: `${who}, ${turn} downwind ${rw}, full stop.` },
      { when: 'Final', text: `${who}, final ${rw}, full stop.` },
      { when: 'Clear of the runway', text: `${who}, clear of ${rw}.` },
    ];
    return { runway, end, circuit, steps, radio, topOfDescentNm: tod,
      alternative: circuit.routeAround ? `Only when there is clearly no conflict with any traffic: join straight into ${turn} downwind, ${m.down} at ${ft(alt.circuitFt)} ft, already level before you reach the circuit.` : null };
  }));
}
function pointFrom(field: LatLon, dep: LatLon, nm: number): LatLon {
  const f = nm / Math.max(distanceNm(field, dep), 0.01);
  return [field[0] + (dep[0] - field[0]) * f, field[1] + (dep[1] - field[1]) * f];
}

export function buildReport(d: PlanData, cruiseFt: number, manualWind: Wind | null, nowMs: number): Report {
  const { settings: s, to, from } = d;
  const flight = estimateFlight([from.lat, from.lon], [to.lat, to.lon], s.aircraft.cruiseTasKt, cruiseFt, d.aloft, d.etaMs);
  const ends = buildEndPlans(d, cruiseFt, flight), alt = altitudes(to.elevationFt, to.circuitHeightFt.aboveAerodrome);
  const candidates = ends.map(e => ({ runway: e.runway, end: e.end, simpleJoin: !e.circuit.routeAround }));
  const assess = (w: Wind | null | undefined) => (w ? selectRunway(candidates, w, s) : null);
  const age = (o: Observation | null) => (o ? (nowMs - o.obsTimeMs) / 60e3 : null);
  const ageMin = age(d.observation), stale = ageMin !== null && ageMin > s.selection.staleObservationMinutes;
  const observed = assess(d.observation?.wind), forecast = assess(d.forecast?.wind), manual = assess(manualWind);
  const latestAge = age(d.latestStationWind);
  const latest = latestAge !== null && latestAge <= s.selection.staleObservationMinutes ? assess(d.latestStationWind?.wind) : null;
  const usable = stale ? null : observed;
  const warnings: string[] = [], reasons: string[] = [];

  let basis: Basis, primaryFrom: Report['primaryFrom'];
  if (manual) { basis = 'manual'; primaryFrom = 'manual'; }
  else if (usable && forecast) {
    basis = usable.end === forecast.end ? 'both-agree' : 'disagree';
    // When they differ, map the one closest in time to the arrival.
    primaryFrom = basis === 'both-agree' || d.etaMs - d.observation!.obsTimeMs <= 60 * 60e3 ? 'observed' : 'forecast';
    if (basis === 'disagree' && !(primaryFrom === 'observed' ? usable : forecast).end) primaryFrom = usable.end ? 'observed' : 'forecast';
  } else if (forecast) { basis = 'forecast-only'; primaryFrom = 'forecast'; }
  else if (usable) { basis = 'observation-only'; primaryFrom = 'observed'; }
  else { basis = 'no-wind'; primaryFrom = null; }
  const ref = primaryFrom === 'manual' ? manual : primaryFrom === 'observed' ? usable : primaryFrom === 'forecast' ? forecast : null;

  if (!d.observation) warnings.push(`No wind observation from ${to.ident}. Any result is forecast-only.`);
  else if (!d.observation.wind) warnings.push(`${d.observation.station} did not report a usable wind. Any result is forecast-only.`);
  else if (stale) warnings.push(`The latest observation is ${Math.round(ageMin!)} minutes old, over your ${s.selection.staleObservationMinutes} minute limit. It is not used; any result is forecast-only.`);
  if (!d.forecast) warnings.push(`No forecast wind for your ETA: ${d.forecastDetail}`);
  if (latest && usable && latest.end !== usable.end) warnings.push(`The newer Environment Canada wind picks ${latest.end ? `runway ${latest.end}` : 'no runway within limits'}, but the latest report picks ${usable.end ? `runway ${usable.end}` : 'none'}. The wind may be changing.`);
  if (to.towered) warnings.push(`${to.ident} is listed with a control tower. While the tower is open, follow ATC. This uncontrolled-aerodrome join applies only when it is closed.`);
  for (const c of d.context) if (c.flightCategory === 'IFR' || c.flightCategory === 'LIFR') warnings.push(`${c.station}, ${Math.round(c.stationDistanceNm ?? 0)} NM from ${to.ident}, is reporting ${c.flightCategory === 'LIFR' ? 'low IFR' : 'IFR'} conditions: visibility ${c.visibility ?? 'not reported'}, cloud ${c.cloud ?? 'not reported'}.`);
  const v = variationEastDeg((from.lat + to.lat) / 2, (from.lon + to.lon) / 2, cruiseFt, new Date(d.etaMs));
  const cw = cruisingAltitudeWarning(cruiseFt, trueToMagneticDeg(flight.midTrackTrueDeg, v), Math.max(from.elevationFt, to.elevationFt));
  if (cw) warnings.push(cw);
  if (cruiseFt < alt.transitFt) warnings.push(`Cruise altitude is below ${ft(alt.transitFt)} ft, the height for arriving clear above the circuit.`);
  if (!flight.windUsed) warnings.push(`Winds aloft not available at this altitude and time. Departure time assumes still air${d.aloftDetail ? ` (${d.aloftDetail})` : ''}.`);
  if (flight.departureMs < nowMs) warnings.push('To make this ETA you would already have had to leave.');
  if (flight.distanceNm < 2 * s.circuitDistancesNm.inboundPoint) warnings.push('Short flight: the circuit join starts soon after departure, so the route shown is only a guide.');

  let level = 3;
  const lower = (to: number, why: string) => { level = Math.min(level, to); reasons.push(why); };
  if (basis === 'both-agree' && ref?.end) reasons.push('Observation and forecast agree');
  if (basis === 'disagree') lower(1, 'Observation and forecast disagree');
  if (basis === 'forecast-only') lower(1, 'Forecast only');
  if (basis === 'observation-only') lower(1, 'Observation only, no forecast');
  if (basis === 'manual') lower(1, 'What-if wind');
  if (ref?.light) lower(2, 'Light wind');
  if (ref?.variable) lower(1, 'Variable direction');
  if (ref?.closeCall) lower(2, 'Close call between runways');
  if (latest && usable && latest.end !== usable.end && basis !== 'manual') lower(1, 'Newer station wind differs');
  if (basis === 'both-agree' && d.etaMs - d.observation!.obsTimeMs > 3 * 3600e3) lower(2, 'ETA is over 3 hours after the observation');
  const confidence = !ref || !ref.end ? 'None' : (['Low', 'Medium', 'High'] as const)[level - 1];
  const reference = primaryFrom === 'manual' ? manualWind : primaryFrom === 'observed' ? d.observation!.wind : primaryFrom === 'forecast' ? d.forecast!.wind : null;
  return { basis, observed, forecast, manual, latest, observationAgeMin: ageMin, stale, primaryEnd: ref?.end ?? null, primaryFrom, confidence, confidenceReasons: reasons, warnings, flight, alt, ends,
    reference, referenceAssessment: ref, referenceLabel: primaryFrom === 'manual' ? 'what-if wind' : primaryFrom === 'observed' ? 'observed wind' : primaryFrom === 'forecast' ? 'forecast wind at ETA' : 'no wind' };
}
