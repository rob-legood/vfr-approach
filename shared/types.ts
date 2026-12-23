export type LatLon = [number, number];
export interface Settings {
  aircraft: { type: string; callsign: string; cruiseTasKt: number; descentRateFpm: number };
  limits: { maxCrosswindKt: number; maxTailwindKt: number; maxGustSpreadKt: number; pavedOnly: boolean; minRunwayLengthFt: number };
  selection: { lightWindUnderKt: number; closeCallWithinKt: number; staleObservationMinutes: number };
  circuitDistancesNm: { downwindOffset: number; basePastThreshold: number; descentPointOffset: number; routeAroundCrossing: number; inboundPoint: number };
  defaults: { from: string; to: string; cruiseAltitudeFt: number };
  server: { port: number; weatherCacheSeconds: number; forecastCacheSeconds: number };
}
/** Direction is where the wind blows FROM, in degrees TRUE. */
export interface Wind { directionTrueDeg: number | 'VRB'; speedKt: number; gustKt: number | null; variableTrueDeg?: [number, number] }
export type CircuitDirection = 'left' | 'right';
export interface RunwayEnd {
  ident: string; headingTrueDeg: number; headingMagDeg: number; headingSource: string;
  threshold: LatLon; circuit: { direction: CircuitDirection; verified: boolean };
}
export interface Runway { lengthFt: number | null; widthFt: number | null; surface: string; paved: boolean; note?: string; approximatePosition: boolean; ends: [RunwayEnd, RunwayEnd] }
export interface Radio { frequencyMhz: number | null; callName: string; areaRadiusNm: number; areaTopFt: number | null; verified: boolean }
export interface Airport {
  ident: string; name: string; lat: number; lon: number; elevationFt: number; country: string;
  /** Signed, EAST positive: true = magnetic + variationEastDeg. West variation is negative. */
  variationEastDeg: number;
  towered: boolean; radio: Radio; circuitHeightFt: { aboveAerodrome: number; verified: boolean };
  runways: Runway[]; geometrySource: string; dataChecks: string[];
  observationStation: string | null; contextStations: string[]; tafStations: string[];
}
export interface Observation {
  station: string; stationDistanceNm: number | null; source: string; obsTimeMs: number; wind: Wind | null; raw: string;
  cloud: string | null; visibility: string | null; altimeter: string | null; flightCategory?: string | null;
}
export interface SourceAttempt { source: string; ok: boolean; detail: string }
export interface Forecast { model: string; validTimeMs: number; gustHourMs: number; wind: Wind }
export interface AloftLevel { heightFt: number; directionTrueDeg: number; speedKt: number }
export interface AloftPoint { position: LatLon; hours: { timeMs: number; levels: AloftLevel[] }[] }
export interface Taf { station: string; distanceNm: number; raw: string }
export interface PlanData {
  from: Airport; to: Airport; etaMs: number; fetchedAtMs: number; settings: Settings;
  observation: Observation | null; observationAttempts: SourceAttempt[]; latestStationWind: Observation | null;
  forecast: Forecast | null; forecastDetail: string; aloft: AloftPoint[]; aloftDetail: string;
  context: Observation[]; contextDetail: string; tafs: Taf[]; tafDetail: string;
}
