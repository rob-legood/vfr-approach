import fs from 'node:fs';
import type { Airport, Settings, Wind, Runway, PlanData, Observation } from '../shared/types.ts';
import { getAirport } from '../server/airports.ts';
export const settings: Settings = JSON.parse(fs.readFileSync(new URL('./data/settings.json', import.meta.url), 'utf8'));
export const fixture = (n: string) => fs.readFileSync(new URL(`../fixtures/raw/${n}`, import.meta.url), 'utf8');
export const NOW = Date.UTC(2026, 11, 23, 20, 4);
// Fixed copies, so editing your own config and airport data never breaks the tests.
const airports = new URL('./data/airports.json', import.meta.url);
export const cygd = (): Airport => getAirport('CYGD', new Date(NOW), airports);
export const cykf = (): Airport => getAirport('CYKF', new Date(NOW), airports);
export const wind = (directionTrueDeg: number | 'VRB', speedKt: number, gustKt: number | null = null): Wind => ({ directionTrueDeg, speedKt, gustKt });
export const candidates = (a: Airport, simple: string[] = ['32', '10']) => a.runways.flatMap((r: Runway) => r.ends.map(end => ({ runway: r, end, simpleJoin: simple.includes(end.ident) })));
export const observation = (w: Wind | null, ageMin = 10): Observation => ({ station: 'CWGD', stationDistanceNm: 0.1, source: 'test', obsTimeMs: NOW - ageMin * 60e3, wind: w, raw: '', cloud: null, visibility: null, altimeter: null });
export const planData = (o: Observation | null, f: Wind | null, extra: Partial<PlanData> = {}): PlanData => ({
  from: cykf(), to: cygd(), etaMs: NOW + 45 * 60e3, fetchedAtMs: NOW, settings, observation: o, observationAttempts: [], latestStationWind: null,
  forecast: f && { model: 'test', validTimeMs: NOW, gustHourMs: NOW, wind: f }, forecastDetail: 'none', aloft: [], aloftDetail: '', context: [], contextDetail: '', tafs: [], tafDetail: '', ...extra });
