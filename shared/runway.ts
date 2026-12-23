import type { Runway, RunwayEnd, Settings, Wind } from './types.ts';

export interface Components { headwindKt: number; crosswindKt: number; crosswindFrom: 'left' | 'right' | 'either' | 'none' }
/** All angles TRUE. Negative headwind is a tailwind. VRB is worst case: full tailwind and full crosswind. */
export function windComponents(headingTrueDeg: number, directionTrueDeg: number | 'VRB', speedKt: number): Components {
  if (speedKt === 0) return { headwindKt: 0, crosswindKt: 0, crosswindFrom: 'none' };
  if (directionTrueDeg === 'VRB') return { headwindKt: -speedKt, crosswindKt: speedKt, crosswindFrom: 'either' };
  const a = ((directionTrueDeg - headingTrueDeg) * Math.PI) / 180;
  const x = speedKt * Math.sin(a);
  return { headwindKt: speedKt * Math.cos(a), crosswindKt: Math.abs(x), crosswindFrom: Math.abs(x) < 0.05 ? 'none' : x > 0 ? 'right' : 'left' };
}

export interface EndCandidate { runway: Runway; end: RunwayEnd; simpleJoin: boolean }
export interface EndEvaluation extends EndCandidate { steady: Components; gust: Components; reasons: string[]; rank: number | null }
export interface Assessment {
  status: 'recommended' | 'none-suitable';
  end: string | null; light: boolean; variable: boolean; closeCall: boolean; closeCallWith: string[];
  messages: string[]; evaluations: EndEvaluation[];
}
const TOLERANCE_KT = 0.05; // stops rounding noise in a pure crosswind counting as a tailwind
const kt = (n: number) => n.toFixed(1).replace(/\.0$/, '');

export function isLightWind(wind: Wind, underKt: number) { return Math.max(wind.speedKt, wind.gustKt ?? 0) < underKt; }

export function rejectionReasons(c: EndCandidate, wind: Wind, limits: Settings['limits'], ignoreWindLimits = false): string[] {
  const out: string[] = [];
  if (limits.pavedOnly && !c.runway.paved) out.push(`not paved (${c.runway.surface})`);
  if (c.runway.lengthFt === null) out.push('length not listed');
  else if (c.runway.lengthFt < limits.minRunwayLengthFt) out.push(`${c.runway.lengthFt.toLocaleString('en-CA')} ft long, minimum ${limits.minRunwayLengthFt.toLocaleString('en-CA')}`);
  if (ignoreWindLimits) return out;
  const g = Math.max(wind.gustKt ?? 0, wind.speedKt);
  const c1 = windComponents(c.end.headingTrueDeg, wind.directionTrueDeg, g); // a gust scales both components up
  const worst = wind.directionTrueDeg === 'VRB' ? 'worst-case ' : '';
  const gusty = g > wind.speedKt ? 'gust ' : '';
  if (-c1.headwindKt > limits.maxTailwindKt + TOLERANCE_KT) out.push(`${worst}${gusty}tailwind ${kt(-c1.headwindKt)} kt, limit ${limits.maxTailwindKt}`);
  if (c1.crosswindKt > limits.maxCrosswindKt + TOLERANCE_KT) out.push(`${worst}${gusty}crosswind ${kt(c1.crosswindKt)} kt, limit ${limits.maxCrosswindKt}`);
  if (g - wind.speedKt > limits.maxGustSpreadKt + TOLERANCE_KT) out.push(`gust spread ${kt(g - wind.speedKt)} kt, limit ${limits.maxGustSpreadKt}`);
  return out;
}

export function selectRunway(candidates: EndCandidate[], wind: Wind, settings: Settings): Assessment {
  const { limits, selection } = settings;
  const light = isLightWind(wind, selection.lightWindUnderKt);
  const variable = wind.directionTrueDeg === 'VRB' && wind.speedKt > 0;
  const messages: string[] = [];
  // Light VRB: worst case against a 0 kt tailwind limit would reject every runway, so the
  // wind limits are not applied. Agreed with the pilot; steady light tailwinds still reject.
  const ignoreWindLimits = light && variable;
  const evaluations: EndEvaluation[] = candidates.map(c => ({
    ...c, steady: windComponents(c.end.headingTrueDeg, wind.directionTrueDeg, wind.speedKt),
    gust: windComponents(c.end.headingTrueDeg, wind.directionTrueDeg, Math.max(wind.gustKt ?? 0, wind.speedKt)),
    reasons: rejectionReasons(c, wind, limits, ignoreWindLimits), rank: null,
  }));
  const ok = evaluations.filter(e => e.reasons.length === 0);
  const len = (e: EndEvaluation) => e.runway.lengthFt ?? 0;
  let closeCall = false, closeCallWith: string[] = [];
  if (light) {
    messages.push(wind.speedKt === 0 ? 'Calm: wind does not decide the runway. Longest runway with the simplest join shown.' : `Light wind, under ${selection.lightWindUnderKt} kt: wind does not decide the runway. Longest runway with the simplest join shown.`);
    ok.sort((a, b) => len(b) - len(a) || Number(b.simpleJoin) - Number(a.simpleJoin) || b.steady.headwindKt - a.steady.headwindKt);
  } else {
    ok.sort((a, b) => b.steady.headwindKt - a.steady.headwindKt);
    const near = ok.filter(e => ok[0].steady.headwindKt - e.steady.headwindKt <= selection.closeCallWithinKt);
    if (near.length > 1) {
      closeCall = true;
      near.sort((a, b) => len(b) - len(a) || b.steady.headwindKt - a.steady.headwindKt);
      ok.splice(0, near.length, ...near);
      closeCallWith = near.slice(1).map(e => e.end.ident);
      messages.push(`Close call: ${near.map(e => e.end.ident).join(' and ')} are within ${selection.closeCallWithinKt} kt of headwind. The longer runway is preferred.`);
    }
  }
  if (variable) messages.push(ignoreWindLimits ? 'Variable light wind: a tailwind on any runway is possible. Wind limits were not applied.' : 'Variable wind: worst-case tailwind and crosswind assumed.');
  if (wind.variableTrueDeg) messages.push(`Direction varying ${wind.variableTrueDeg.map(d => String(d).padStart(3, '0')).join('° to ')}° true. The figures use the mean direction.`);
  ok.forEach((e, i) => { e.rank = i + 1; });
  if (!ok.length) messages.push('No runway meets your limits in this wind.');
  return { status: ok.length ? 'recommended' : 'none-suitable', end: ok[0]?.end.ident ?? null, light, variable, closeCall, closeCallWith, messages, evaluations };
}
