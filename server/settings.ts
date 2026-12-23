import fs from 'node:fs';
import type { Settings } from '../shared/types.ts';
/** Read on every request, so edits apply without a restart. Bad values stop the plan instead of being guessed. */
export function readSettings(): Settings {
  const s = JSON.parse(fs.readFileSync(new URL('../config/settings.json', import.meta.url), 'utf8')) as Settings;
  const check = (path: string, v: unknown, min: number) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < min) throw new Error(`config/settings.json: ${path} must be a number of at least ${min}`); };
  check('aircraft.cruiseTasKt', s.aircraft?.cruiseTasKt, 30); check('aircraft.descentRateFpm', s.aircraft?.descentRateFpm, 100);
  for (const k of ['maxCrosswindKt', 'maxTailwindKt', 'maxGustSpreadKt', 'minRunwayLengthFt'] as const) check(`limits.${k}`, s.limits?.[k], 0);
  for (const k of ['lightWindUnderKt', 'closeCallWithinKt', 'staleObservationMinutes'] as const) check(`selection.${k}`, s.selection?.[k], 0);
  for (const k of ['downwindOffset', 'basePastThreshold', 'descentPointOffset', 'routeAroundCrossing', 'inboundPoint'] as const) check(`circuitDistancesNm.${k}`, s.circuitDistancesNm?.[k], 0.1);
  if (typeof s.limits.pavedOnly !== 'boolean') throw new Error('config/settings.json: limits.pavedOnly must be true or false');
  if (s.circuitDistancesNm.descentPointOffset <= s.circuitDistancesNm.downwindOffset) throw new Error('config/settings.json: descentPointOffset must be larger than downwindOffset');
  return s;
}
