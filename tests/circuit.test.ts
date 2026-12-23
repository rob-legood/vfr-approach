import { describe, expect, it } from 'vitest';
import { altitudes, pathPoints, planCircuit, toRunwayFrame } from '../shared/circuit.ts';
import { angleDiff, bearingTrueDeg, destination, interpolate } from '../shared/geo.ts';
import type { CircuitDirection, LatLon } from '../shared/types.ts';
import { cygd, cykf, settings } from './helpers.ts';
const D = settings.circuitDistancesNm, kf: LatLon = [cykf().lat, cykf().lon], ap = cygd();
function plan(id: string, direction: CircuitDirection = 'left', departure = kf) {
  const r = ap.runways.find(x => x.ends.some(e => e.ident === id))!, i = r.ends.findIndex(e => e.ident === id), end = r.ends[i];
  const p = planCircuit({ headingTrueDeg: end.headingTrueDeg, direction, departure, distances: D, thresholds: { landing: end.threshold, far: r.ends[1 - i].threshold } });
  return { ...p, h: end.headingTrueDeg, rel: (x: LatLon, dir = direction) => toRunwayFrame(x, p.points.midfield, end.headingTrueDeg, dir) };
}
describe('arriving from CYKF', () => {
  it('is about 107 true from Goderich', () => expect(bearingTrueDeg([ap.lat, ap.lon], kf)).toBeCloseTo(107, 0));
  it.each([['32', 'upwind'], ['10', 'upwind'], ['14', 'circuit'], ['28', 'circuit']])('left-hand %s puts me on the %s side', (id, side) => { const p = plan(id); expect(p.arrivalSide).toBe(side); expect(p.routeAround).toBe(side === 'circuit'); });
  it.each([['32', 'circuit'], ['10', 'circuit'], ['14', 'upwind'], ['28', 'upwind']])('right-hand %s mirrors to the %s side', (id, side) => expect(plan(id, 'right').arrivalSide).toBe(side));
  it.each([['14', 'southwest', 'departure'], ['28', 'north', 'final approach']])('%s goes around to the %s, crossing %s', (id, side, x) => { const p = plan(id); expect(p.upwindCompass).toBe(side); expect(p.crosses).toBe(x); });
});
describe('leg directions', () => {
  it('left: cross is heading - 90, base heading + 90', () => { const p = plan('14'); expect(angleDiff(p.tracksTrueDeg.cross, p.h - 90)).toBeCloseTo(0); expect(angleDiff(p.tracksTrueDeg.base, p.h + 90)).toBeCloseTo(0); expect(Math.abs(angleDiff(p.tracksTrueDeg.downwind, p.h))).toBeCloseTo(180); });
  it('right is the mirror', () => { const p = plan('14', 'right'); expect(angleDiff(p.tracksTrueDeg.cross, p.h + 90)).toBeCloseTo(0); expect(angleDiff(p.tracksTrueDeg.base, p.h - 90)).toBeCloseTo(0); });
  it.each(['left', 'right'] as const)('drawn %s legs match stated tracks', dir => { for (const id of ['14', '32', '10', '28']) { const p = plan(id, dir), q = p.points, t = p.tracksTrueDeg;
    for (const [a, b, x] of [[q.descent, q.downwindStart, t.cross], [q.downwindStart, q.baseStart, t.downwind], [q.baseStart, q.finalStart, t.base], [q.finalStart, q.threshold, t.final]] as [LatLon, LatLon, number][]) expect(Math.abs(angleDiff(bearingTrueDeg(a, b), x))).toBeLessThan(1); } });
  it('left and right plans are mirror images about the centreline', () => { const l = plan('32'), r = plan('32', 'right'); for (const k of ['descent', 'downwindStart', 'baseStart'] as const) { const a = l.rel(l.points[k], 'left'), b = r.rel(r.points[k], 'left'); expect(a.along).toBeCloseTo(b.along, 3); expect(a.circuitSide).toBeCloseTo(-b.circuitSide, 3); } });
});
describe('stays clear of the circuit from any direction', () => {
  it.each(['left', 'right'] as const)('%s-hand, every 10 degrees, all four paved ends', dir => {
    for (const id of ['14', '32', '10', '28']) for (let b = 0; b < 360; b += 10) {
      const p = plan(id, dir, destination([ap.lat, ap.lon], b, 60)), path = [p.points.inbound, ...p.points.around, p.points.descent];
      for (let i = 1; i < path.length; i++) for (let f = 0; f <= 1; f += 0.02) {
        const r = p.rel(interpolate(path[i - 1], path[i], f));
        const inCircuit = r.circuitSide > -0.5 && r.circuitSide < D.downwindOffset + 0.5 && Math.abs(r.along) < 2;
        expect(inCircuit, `${id} ${dir} from ${b}: ${r.along.toFixed(1)}, ${r.circuitSide.toFixed(1)}`).toBe(false);
        if (p.routeAround && Math.abs(r.circuitSide) < 0.05) expect(Math.abs(r.along)).toBeGreaterThan(D.routeAroundCrossing - 0.1);
      }
      expect(p.rel(p.points.descent).circuitSide).toBeCloseTo(-D.descentPointOffset, 1);
    }
  });
  it('path ends at the landing threshold', () => expect(pathPoints(plan('28')).at(-1)).toEqual([43.7639154, -81.7030075]));
});
it('altitudes: 1,709 shown as 1,700; transit at least 500 above', () => expect(altitudes(709, 1000)).toEqual({ circuitExactFt: 1709, circuitFt: 1700, transitFt: 2300 }));
