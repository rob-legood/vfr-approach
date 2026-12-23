import type { CircuitDirection, LatLon, Settings } from './types.ts';
import { bearingTrueDeg, compass8, destination, distanceNm, norm360 } from './geo.ts';

/**
 * Joining procedure: Transport Canada AIM (TP 14371), RAC 4.5.2(a), "Joining the Circuit".
 * Full text read: October 2009 edition only (hosted by the FAA). tc.canada.ca refuses automated
 * requests, so the CURRENT EDITION IS UNVERIFIED; paragraph letters may have moved.
 *  (ii)/(v) approach from the upwind side; cross the runway in level flight at 1,000 ft AAE or the
 *           published circuit altitude; joining on downwind is an alternative only once there is
 *           "without any doubt" no conflict with other traffic
 *  (iii)    cross over the airport at least 500 ft above circuit altitude
 *  (iv)     make all descents on the upwind side or well clear of the circuit
 */
export const AIM_CITATION = 'TC AIM RAC 4.5.2(a) (2009 text; current edition unverified)';

export interface CircuitInput {
  headingTrueDeg: number; direction: CircuitDirection; thresholds: { landing: LatLon; far: LatLon };
  departure: LatLon; distances: Settings['circuitDistancesNm'];
}
export interface CircuitPlan {
  arrivalSide: 'upwind' | 'circuit'; routeAround: boolean; crosses: 'final approach' | 'departure' | null;
  upwindCompass: string; upwindSideTrueDeg: number; nearCentreline: boolean;
  points: { inbound: LatLon; around: LatLon[]; descent: LatLon; circuitHeight: LatLon; midfield: LatLon; downwindStart: LatLon; baseStart: LatLon; finalStart: LatLon; threshold: LatLon };
  tracksTrueDeg: { inbound: number; toDescent: number; cross: number; downwind: number; base: number; final: number };
}
/** Position relative to the runway: along = landing direction, circuitSide = towards the downwind leg. */
export function toRunwayFrame(p: LatLon, centre: LatLon, headingTrueDeg: number, direction: CircuitDirection) {
  const d = distanceNm(centre, p), a = ((bearingTrueDeg(centre, p) - headingTrueDeg) * Math.PI) / 180;
  return { along: d * Math.cos(a), circuitSide: d * Math.sin(a) * (direction === 'left' ? -1 : 1) };
}
export function planCircuit(input: CircuitInput): CircuitPlan {
  const { headingTrueDeg: h, direction, thresholds, departure, distances: D } = input;
  const s = direction === 'left' ? -1 : 1; // turn sign: left = -90
  const centre: LatLon = [(thresholds.landing[0] + thresholds.far[0]) / 2, (thresholds.landing[1] + thresholds.far[1]) / 2];
  const half = distanceNm(thresholds.landing, thresholds.far) / 2;
  const at = (along: number, side: number): LatLon =>
    destination(centre, h + (Math.atan2(side * s, along) * 180) / Math.PI, Math.hypot(along, side));
  // The point where circuit planning takes over, on the actual inbound track.
  const legNm = distanceNm(departure, centre);
  const inbound = destination(centre, bearingTrueDeg(centre, departure), Math.min(D.inboundPoint, legNm * 0.6));
  const rel = toRunwayFrame(inbound, centre, h, direction);
  const routeAround = rel.circuitSide > 0;
  const end = rel.along >= 0 ? 1 : -1; // go around the nearer end
  const around: LatLon[] = [];
  if (routeAround) {
    const exit = { along: end * D.routeAroundCrossing, side: -D.descentPointOffset };
    const f = rel.circuitSide / (rel.circuitSide - exit.side);
    const crossingAlong = rel.along + (exit.along - rel.along) * f;
    // Arriving abeam: go out first, so the centreline is still crossed well clear of the circuit.
    if (Math.abs(crossingAlong) < D.routeAroundCrossing - 1e-6) around.push(at(exit.along, D.descentPointOffset));
    around.push(at(exit.along, exit.side));
  }
  const baseAlong = -(half + D.basePastThreshold);
  const descent = at(0, -D.descentPointOffset);
  const before = around.at(-1) ?? inbound;
  return {
    arrivalSide: routeAround ? 'circuit' : 'upwind', routeAround,
    crosses: routeAround ? (end > 0 ? 'departure' : 'final approach') : null,
    upwindSideTrueDeg: norm360(h - s * 90), upwindCompass: compass8(h - s * 90),
    nearCentreline: Math.abs(rel.circuitSide) < Math.hypot(rel.along, rel.circuitSide) * Math.sin((10 * Math.PI) / 180),
    points: {
      inbound, around, descent, circuitHeight: at(0, -Math.min(D.downwindOffset, D.descentPointOffset)), midfield: centre,
      downwindStart: at(0, D.downwindOffset), baseStart: at(baseAlong, D.downwindOffset), finalStart: at(baseAlong, 0), threshold: thresholds.landing,
    },
    tracksTrueDeg: {
      inbound: bearingTrueDeg(interpolateMid(departure, inbound), inbound), toDescent: bearingTrueDeg(before, descent),
      cross: norm360(h + s * 90), downwind: norm360(h + 180), base: norm360(h - s * 90), final: norm360(h),
    },
  };
}
const interpolateMid = (a: LatLon, b: LatLon): LatLon => destination(a, bearingTrueDeg(a, b), distanceNm(a, b) / 2);
export function pathPoints(p: CircuitPlan): LatLon[] {
  const q = p.points;
  return [q.inbound, ...q.around, q.descent, q.downwindStart, q.baseStart, q.finalStart, q.threshold];
}
/** Circuit altitude to the nearest 100 ft; transit altitude at least 500 ft above it, rounded UP. */
export function altitudes(elevationFt: number, circuitHeightFt: number) {
  const exact = elevationFt + circuitHeightFt;
  return { circuitExactFt: exact, circuitFt: Math.round(exact / 100) * 100, transitFt: Math.ceil((exact + 500) / 100) * 100 };
}
