import { P } from '../engine/palette';

export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

const PHASE_ORDER: readonly DayPhase[] = ['dawn', 'day', 'dusk', 'night'];

export interface PhasePalette {
  phase: DayPhase;
  label: string;
  skyTop: string;
  skyBottom: string;
  cloudColor: string;
  celestial: 'sun-low' | 'sun-high' | 'sunset' | 'moon';
  stars: boolean;
  roomOverlay: string; // rgba overlay over room walls
  lampGlowAlpha: number;
  monitorGlowAlpha: number;
}

export const PHASE_CONFIG: Record<DayPhase, PhasePalette> = {
  dawn: {
    phase: 'dawn',
    label: 'DAWN',
    skyTop: P.plum,
    skyBottom: P.peach,
    cloudColor: P.pink,
    celestial: 'sun-low',
    stars: true,
    roomOverlay: 'rgba(126, 37, 83, 0.16)',
    lampGlowAlpha: 0.25,
    monitorGlowAlpha: 0.22,
  },
  day: {
    phase: 'day',
    label: 'DAY',
    skyTop: P.blue,
    skyBottom: P.white,
    cloudColor: P.white,
    celestial: 'sun-high',
    stars: false,
    roomOverlay: 'rgba(255, 241, 232, 0.04)',
    lampGlowAlpha: 0.08,
    monitorGlowAlpha: 0.12,
  },
  dusk: {
    phase: 'dusk',
    label: 'DUSK',
    skyTop: P.navy,
    skyBottom: P.orange,
    cloudColor: P.red,
    celestial: 'sunset',
    stars: true,
    roomOverlay: 'rgba(29, 43, 83, 0.24)',
    lampGlowAlpha: 0.35,
    monitorGlowAlpha: 0.30,
  },
  night: {
    phase: 'night',
    label: 'NIGHT',
    skyTop: P.black,
    skyBottom: P.navy,
    cloudColor: P.lavender,
    celestial: 'moon',
    stars: true,
    roomOverlay: 'rgba(0, 0, 0, 0.42)',
    lampGlowAlpha: 0.55,
    monitorGlowAlpha: 0.45,
  },
};

export function getPhaseOverride(search: string): DayPhase | null {
  const override = new URLSearchParams(search).get('time')?.toLowerCase();
  if (override === 'dawn' || override === 'day' || override === 'dusk' || override === 'night') {
    return override;
  }
  return null;
}

const RADIANS_PER_DEGREE = Math.PI / 180;
const MONTREAL_LATITUDE = 45.5019 * RADIANS_PER_DEGREE;
const MONTREAL_LONGITUDE = -73.5674;
const SUNRISE_ELEVATION = -0.833 * RADIANS_PER_DEGREE;
const CIVIL_TWILIGHT_ELEVATION = -6 * RADIANS_PER_DEGREE;
const MINUTES_PER_DAY = 24 * 60;
const HALF_DAY_MS = MINUTES_PER_DAY * 60_000 / 2;

// NOAA's approximate solar position equations, evaluated in UTC.
// https://gml.noaa.gov/grad/solcalc/solareqns.PDF
export function getMontrealPhase(timestamp: number): DayPhase {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const yearDuration = Date.UTC(year + 1, 0, 1) - yearStart;
  const fractionalYear = 2 * Math.PI * (timestamp - yearStart - HALF_DAY_MS) / yearDuration;

  const sinYear = Math.sin(fractionalYear);
  const cosYear = Math.cos(fractionalYear);
  const sinTwiceYear = Math.sin(2 * fractionalYear);
  const cosTwiceYear = Math.cos(2 * fractionalYear);
  const equationOfTime = 229.18 * (
    0.000075 + 0.001868 * cosYear - 0.032077 * sinYear
    - 0.014615 * cosTwiceYear - 0.040849 * sinTwiceYear
  );
  const declination = 0.006918 - 0.399912 * cosYear + 0.070257 * sinYear
    - 0.006758 * cosTwiceYear + 0.000907 * sinTwiceYear
    - 0.002697 * Math.cos(3 * fractionalYear) + 0.00148 * Math.sin(3 * fractionalYear);

  const utcMinutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const solarMinutes = (
    utcMinutes + equationOfTime + 4 * MONTREAL_LONGITUDE + MINUTES_PER_DAY
  ) % MINUTES_PER_DAY;
  const hourAngle = (solarMinutes / 4 - 180) * RADIANS_PER_DEGREE;
  const sinElevation = Math.sin(MONTREAL_LATITUDE) * Math.sin(declination)
    + Math.cos(MONTREAL_LATITUDE) * Math.cos(declination) * Math.cos(hourAngle);
  const elevation = Math.asin(sinElevation);

  if (elevation >= SUNRISE_ELEVATION) return 'day';
  if (elevation < CIVIL_TWILIGHT_ELEVATION) return 'night';
  return hourAngle < 0 ? 'dawn' : 'dusk';
}

export function nextPhase(current: DayPhase): DayPhase {
  const idx = PHASE_ORDER.indexOf(current);
  return PHASE_ORDER[(idx + 1) % PHASE_ORDER.length];
}
