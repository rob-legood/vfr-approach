import { magvar } from 'magvar';
import { norm360 } from './geo.ts';
/** World Magnetic Model 2025 variation. EAST positive, so Ontario is negative (west). */
export const variationEastDeg = (lat: number, lon: number, elevationFt: number, when: Date): number => magvar(lat, lon, elevationFt * 0.0003048, when);
export const magneticToTrueDeg = (magneticDeg: number, variationEast: number) => norm360(magneticDeg + variationEast);
export const trueToMagneticDeg = (trueDeg: number, variationEast: number) => norm360(trueDeg - variationEast);
export const formatVariation = (v: number) => `${Math.abs(v).toFixed(1)}° ${v < 0 ? 'W' : 'E'}`;
