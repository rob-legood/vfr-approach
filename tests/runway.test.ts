import { describe, expect, it } from 'vitest';
import { magneticToTrueDeg, trueToMagneticDeg, variationEastDeg } from '../shared/magnetic.ts';
import { angleDiff, formatHeading } from '../shared/geo.ts';
import { selectRunway, windComponents } from '../shared/runway.ts';
import { candidates, cygd, NOW, settings, wind } from './helpers.ts';
const pick = (w: Parameters<typeof selectRunway>[1], s = settings) => selectRunway(candidates(cygd()), w, s);
const why = (r: ReturnType<typeof pick>, id: string) => r.evaluations.find(e => e.end.ident === id)!.reasons.join('; ');

describe('true and magnetic', () => {
  it('137 magnetic with 9 W is 128 true, and back', () => { expect(magneticToTrueDeg(137, -9)).toBe(128); expect(trueToMagneticDeg(128, -9)).toBe(137); });
  it('wraps through north', () => { expect(magneticToTrueDeg(4, -9)).toBe(355); expect(trueToMagneticDeg(355, -9)).toBe(4); expect(formatHeading(359.7)).toBe('360'); expect(formatHeading(0)).toBe('360'); expect(angleDiff(5, 355)).toBe(10); });
  it('model gives 8 to 9 degrees west at Goderich', () => { const v = variationEastDeg(43.767, -81.711, 709, new Date(NOW)); expect(v).toBeLessThan(-8); expect(v).toBeGreaterThan(-9); });
});
describe('wind components', () => {
  it('30 degrees off', () => { const c = windComponents(360, 30, 20); expect(c.headwindKt).toBeCloseTo(17.32, 2); expect(c.crosswindKt).toBeCloseTo(10, 5); expect(c.crosswindFrom).toBe('right'); });
  it('wraps at 360', () => { const c = windComponents(350, 10, 10); expect(c.headwindKt).toBeCloseTo(9.397, 3); expect(c.crosswindFrom).toBe('right'); expect(windComponents(10, 350, 10).crosswindFrom).toBe('left'); expect(windComponents(0, 360, 10).headwindKt).toBeCloseTo(10); });
  it('tailwind is negative headwind', () => expect(windComponents(90, 270, 10).headwindKt).toBeCloseTo(-10));
  it('VRB is worst case both ways', () => expect(windComponents(90, 'VRB', 8)).toEqual({ headwindKt: -8, crosswindKt: 8, crosswindFrom: 'either' }));
});
describe('runway selection', () => {
  it('310 true at 13G18 selects 32', () => { const r = pick(wind(310, 13, 18)); expect(r.end).toBe('32'); /* 28 is 2.99 kt behind, so by the 3 kt rule this is a close call */ expect(r.closeCallWith).toEqual(['28']); });
  it('saved Goderich wind selects 14 and rejects 10 on gust crosswind', () => { const r = pick(wind(140, 14, 20)); expect(r.end).toBe('14'); expect(why(r, '10')).toMatch(/gust crosswind 15\.\d kt, limit 15/); expect(why(r, '32')).toMatch(/tailwind/); });
  it('rejects turf and short runways with both reasons', () => expect(why(pick(wind(50, 10)), '05')).toMatch(/not paved.*1,871 ft long/));
  it('gust spread over the limit rejects every end; exactly at the limit does not', () => { const r = pick(wind(310, 10, 21)); expect(r.status).toBe('none-suitable'); expect(why(r, '32')).toMatch(/gust spread 11 kt, limit 10/); expect(pick(wind(310, 10, 20)).end).toBe('32'); });
  it('gust tailwind counts even when steady wind is legal', () => { const s = structuredClone(settings); s.limits.maxTailwindKt = 5; expect(why(pick(wind(128, 4, 9), s), '32')).toMatch(/gust tailwind/); });
  it('close call within 3 kt prefers the longer runway', () => {
    const r = pick(wind(286, 12)); const h = (id: string) => r.evaluations.find(e => e.end.ident === id)!.steady.headwindKt;
    expect(h('28')).toBeGreaterThan(h('32')); expect(r.closeCall).toBe(true); expect(r.end).toBe('32'); expect(r.closeCallWith).toEqual(['28']); });
  it('beyond 3 kt the better headwind wins despite length', () => { const r = pick(wind(265, 14)); expect(r.closeCall).toBe(false); expect(r.end).toBe('28'); });
  it('calm: wind does not decide; longest with simplest join', () => { const r = pick(wind(0, 0)); expect(r.light).toBe(true); expect(r.end).toBe('32'); expect(r.messages.join()).toMatch(/does not decide/); });
  it('light steady tailwind still rejects', () => { const r = pick(wind(128, 3)); expect(r.light).toBe(true); expect(r.end).toBe('14'); expect(why(r, '32')).toMatch(/tailwind/); });
  it('light steady with a big gust is not light', () => expect(pick(wind(310, 4, 12)).light).toBe(false));
  it('VRB under 5 kt is light with a caution', () => { const r = pick(wind('VRB', 3)); expect(r.end).toBe('32'); expect(r.messages.join()).toMatch(/limits were not applied/); expect(why(r, '05')).toMatch(/not paved/); });
  it('VRB from 5 kt assumes the worst, so nothing fits a 0 kt tailwind limit', () => { const r = pick(wind('VRB', 5)); expect(r.status).toBe('none-suitable'); expect(r.end).toBeNull(); expect(why(r, '32')).toMatch(/worst-case tailwind 5 kt/); });
  it('no suitable runway is said clearly', () => { const r = pick(wind(40, 30, 35)); expect(r.end).toBeNull(); expect(r.messages).toContain('No runway meets your limits in this wind.'); });
});
