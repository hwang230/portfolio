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

export function getInitialPhase(): DayPhase {
  try {
    const params = new URLSearchParams(window.location.search);
    const override = params.get('time')?.toLowerCase();
    if (
      override === 'dawn' ||
      override === 'day' ||
      override === 'dusk' ||
      override === 'night'
    ) {
      return override;
    }
  } catch {
    // ignore URL errors
  }

  const h = new Date().getHours();
  if (h >= 5 && h < 8) return 'dawn';
  if (h >= 8 && h < 17) return 'day';
  if (h >= 17 && h < 20) return 'dusk';
  return 'night';
}

export function nextPhase(current: DayPhase): DayPhase {
  const idx = PHASE_ORDER.indexOf(current);
  return PHASE_ORDER[(idx + 1) % PHASE_ORDER.length];
}
