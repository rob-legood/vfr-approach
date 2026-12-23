import { describe, expect, it } from 'vitest';
import { buildReport, sayAltitude, sayDigits } from '../shared/report.ts';
import { aloftAt, cruisingAltitudeWarning, estimateFlight, windTriangle } from '../shared/nav.ts';
import { NOW, observation, planData, wind } from './helpers.ts';
const W32 = wind(310, 13, 18), W14 = wind(140, 14, 20);
const rep = (o: Parameters<typeof planData>[0], f: Parameters<typeof planData>[1], m: Parameters<typeof buildReport>[2] = null, x = {}) => buildReport(planData(o, f, x), 4500, m, NOW);
describe('combining observation and forecast', () => {
  it('agree', () => { const w = wind(320, 13, 18), r = rep(observation(w), w); expect(r.basis).toBe('both-agree'); expect(r.primaryEnd).toBe('32'); expect(r.confidence).toBe('High'); });
  it('disagree shows both, low confidence', () => { const r = rep(observation(W14), W32); expect(r.basis).toBe('disagree'); expect([r.observed!.end, r.forecast!.end]).toEqual(['14', '32']); expect(r.confidence).toBe('Low'); });
  it('one suitable and one not is a disagreement', () => expect(rep(observation(wind(40, 30, 35)), W32).basis).toBe('disagree'));
  it('stale over 90 minutes is forecast-only with a warning', () => { const r = rep(observation(W14, 91), W32); expect(r.basis).toBe('forecast-only'); expect(r.primaryEnd).toBe('32'); expect(r.warnings.join()).toMatch(/91 minutes old.*forecast-only/); expect(rep(observation(W32, 90), W32).basis).toBe('both-agree'); });
  it('missing observation, or a station with no wind, is forecast-only', () => { expect(rep(null, W32).basis).toBe('forecast-only'); expect(rep(null, W32).warnings.join()).toMatch(/No wind observation/); expect(rep(observation(null), W32).warnings.join()).toMatch(/did not report a usable wind/); });
  it('no forecast is observation-only', () => { const r = rep(observation(W32), null); expect(r.basis).toBe('observation-only'); expect(r.confidence).toBe('Low'); });
  it('nothing at all makes no recommendation', () => { const r = rep(null, null); expect(r.basis).toBe('no-wind'); expect(r.primaryEnd).toBeNull(); expect(r.confidence).toBe('None'); });
  it('stale observation and no forecast makes no recommendation', () => expect(rep(observation(W32, 200), null).primaryEnd).toBeNull());
  it('no suitable runway makes no recommendation', () => { const r = rep(observation(wind(40, 30, 35)), wind(40, 30, 35)); expect(r.primaryEnd).toBeNull(); expect(r.confidence).toBe('None'); });
  it('manual wind overrides and is labelled', () => { const r = rep(observation(W14), W14, W32); expect(r.basis).toBe('manual'); expect(r.primaryEnd).toBe('32'); });
  it('warns when the newer station wind picks another runway', () => expect(rep(observation(W14, 60), W14, null, { latestStationWind: observation(W32, 2) }).warnings.join()).toMatch(/newer Environment Canada wind picks runway 32/));
  it('warns about IFR at nearby stations', () => expect(rep(observation(W14), W14, null, { context: [{ ...observation(W14), station: 'CYKF', stationDistanceNm: 60, flightCategory: 'LIFR' }] }).warnings.join()).toMatch(/CYKF.*low IFR/));
});
describe('steps and radio', () => {
  const p = rep(observation(W14), W14).ends.find(e => e.end.ident === '14')!, text = p.steps.map(s => `${s.title}: ${s.detail}`).join('\n');
  it('magnetic headings and altitudes', () => { expect(text).toMatch(/Cross midfield, level: 047° at 1,700 ft/); expect(text).toMatch(/downwind: 317°/); expect(text).toMatch(/base: 227°/); expect(text).toMatch(/final: 137°/); expect(text).toMatch(/2,300 down to 1,700/); });
  it('downwind join is secondary and conditional', () => expect(p.alternative).toMatch(/^Only when there is clearly no conflict/));
  it('calls from before the area to clear', () => { expect(p.radio.map(r => r.when.split(' ')[0])).toEqual(['About', 'Joining', 'Downwind', 'Final', 'Clear']); expect(p.radio[0].when).toMatch(/About 14 NM/); expect(p.radio[0].text).toMatch(/^Goderich traffic.*one four miles east-southeast/); });
  it('spoken numbers', () => { expect(sayAltitude(4500)).toBe('four thousand five hundred'); expect(sayAltitude(1700)).toBe('one thousand seven hundred'); expect(sayDigits('09L')).toBe('zero niner left'); });
});
describe('flight time', () => {
  it('headwind slows, crosswind crabs into wind', () => { expect(windTriangle(360, 100, { directionTrueDeg: 360, speedKt: 20 })!.groundspeedKt).toBeCloseTo(80); const x = windTriangle(360, 100, { directionTrueDeg: 270, speedKt: 20 })!; expect(x.headingTrueDeg).toBeCloseTo(348.46, 1); expect(x.groundspeedKt).toBeCloseTo(97.98, 1); expect(windTriangle(0, 50, { directionTrueDeg: 90, speedKt: 60 })).toBeNull(); });
  const pt = { position: [0, 0] as [number, number], hours: [{ timeMs: NOW, levels: [{ heightFt: 2000, directionTrueDeg: 350, speedKt: 10 }, { heightFt: 4000, directionTrueDeg: 10, speedKt: 10 }] }] };
  it('interpolates through north; unknown above the top level or at another time', () => { const w = aloftAt(pt, NOW, 3000)!; expect(Math.min(w.directionTrueDeg, 360 - w.directionTrueDeg)).toBeCloseTo(0, 5); expect(aloftAt(pt, NOW, 9000)).toBeNull(); expect(aloftAt(pt, NOW + 5 * 3600e3, 3000)).toBeNull(); });
  it('works back from ETA, or still air when winds are missing', () => { const e = estimateFlight([43, -80], [44, -80], 100, 3000, [pt], NOW); expect(e.windUsed).toBe(true); expect(e.groundspeedKt).toBeLessThan(91); expect(e.departureMs).toBeCloseTo(NOW - e.minutes * 60e3); const s = estimateFlight([43, -80], [44, -80], 100, 3000, [], NOW); expect(s.windUsed).toBe(false); expect(s.groundspeedKt).toBeCloseTo(100); });
  it('VFR cruising altitudes', () => { expect(cruisingAltitudeWarning(4500, 296, 1000)).toBeNull(); expect(cruisingAltitudeWarning(5500, 296, 1000)).toMatch(/even/); expect(cruisingAltitudeWarning(5500, 90, 1000)).toBeNull(); expect(cruisingAltitudeWarning(3000, 90, 1000)).toBeNull(); });
});
