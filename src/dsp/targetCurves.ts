import {
  CrossoverRecommendation,
  CustomTargetPoint,
  EqPresetId,
  FrequencyCurvePoint,
  TargetCurveId,
} from '../types';

export interface TargetCurveMeta {
  id: TargetCurveId;
  label: string;
  shortLabel: string;
  description: string;
}

export const TARGET_CURVE_OPTIONS: TargetCurveMeta[] = [
  {
    id: 'harman',
    label: 'Harman Target (Default)',
    shortLabel: 'Harman',
    description: '+6.5 dB low-bass shelf, neutral mids, smooth -3 dB HF roll-off',
  },
  {
    id: 'audiofrog',
    label: 'Audiofrog Car Target',
    shortLabel: 'Audiofrog',
    description: '+7.5 dB sub shelf (20–50 Hz), flat 160 Hz–3 kHz, smooth HF taper',
  },
  {
    id: 'bk',
    label: 'B&K House Curve',
    shortLabel: 'B&K',
    description: 'Gentle steady-state downward tilt from 30 Hz to 20 kHz',
  },
  {
    id: 'flat',
    label: 'Flat / Studio Reference',
    shortLabel: 'Flat',
    description: '0 dB reference across 20 Hz – 20 kHz',
  },
  {
    id: 'sql',
    label: 'SQL / Warm Vocal',
    shortLabel: 'SQL Warm',
    description: '+9 dB deep sub impact, warm lower-mids, relaxed upper treble',
  },
  {
    id: 'dynamic',
    label: 'Dynamic / V-Shape',
    shortLabel: 'Dynamic',
    description: 'Punchy bass, clean midrange pocket, crisp high-frequency air',
  },
  {
    id: 'custom',
    label: 'Custom Target Curve',
    shortLabel: 'Custom',
    description: 'User-defined 10-band octave target curve',
  },
];

export const DEFAULT_CUSTOM_TARGET_POINTS: CustomTargetPoint[] = [
  { freqHz: 31.5, db: 6.0 },
  { freqHz: 63, db: 4.5 },
  { freqHz: 125, db: 1.5 },
  { freqHz: 250, db: 0.0 },
  { freqHz: 500, db: 0.0 },
  { freqHz: 1000, db: 0.0 },
  { freqHz: 2000, db: 0.0 },
  { freqHz: 4000, db: -1.0 },
  { freqHz: 8000, db: -2.0 },
  { freqHz: 16000, db: -3.5 },
];

function smoothCosineStep(f: number, f0: number, f1: number): number {
  if (f <= f0) return 0;
  if (f >= f1) return 1;
  const t = (Math.log10(f) - Math.log10(f0)) / (Math.log10(f1) - Math.log10(f0));
  return 0.5 * (1 - Math.cos(Math.PI * t));
}

function interpolateCustomPoints(
  points: CustomTargetPoint[],
  freqHz: number,
): number {
  const sorted = [...points].sort((a, b) => a.freqHz - b.freqHz);
  if (sorted.length === 0) return 0;
  if (freqHz <= sorted[0].freqHz) return sorted[0].db;
  const last = sorted[sorted.length - 1];
  if (freqHz >= last.freqHz) return last.db;

  for (let i = 0; i < sorted.length - 1; i++) {
    const p0 = sorted[i];
    const p1 = sorted[i + 1];
    if (freqHz >= p0.freqHz && freqHz <= p1.freqHz) {
      const s = smoothCosineStep(freqHz, p0.freqHz, p1.freqHz);
      return p0.db + s * (p1.db - p0.db);
    }
  }
  return 0;
}

/**
 * Evaluates relative target response (in dB, normalized near 0 dB at 1 kHz) at frequency fHz.
 */
export function evaluateTargetCurveDb(
  curveId: TargetCurveId,
  fHz: number,
  customPoints: CustomTargetPoint[] = DEFAULT_CUSTOM_TARGET_POINTS,
): number {
  const f = Math.max(15, Math.min(22000, fHz));

  switch (curveId) {
    case 'flat':
      return 0.0;

    case 'harman': {
      // +6.5 dB shelf below 45 Hz tapering smoothly to 0 dB by 180 Hz; gentle -3.2 dB roll-off from 2 kHz to 20 kHz
      const bassShelf = 6.5 * (1 - smoothCosineStep(f, 40, 190));
      const hfTilt = -3.4 * smoothCosineStep(f, 1800, 20000);
      return bassShelf + hfTilt;
    }

    case 'audiofrog': {
      // +7.5 dB flat 20-50 Hz, cosine transition 50-160 Hz to 0 dB, flat 160-3000 Hz, -5 dB at 20 kHz
      const bass = 7.5 * (1 - smoothCosineStep(f, 50, 160));
      const treble = -5.0 * smoothCosineStep(f, 3000, 20000);
      return bass + treble;
    }

    case 'bk': {
      // B&K steady-state curve: +3.6 dB at 30 Hz, 0 dB at 1 kHz, -4.2 dB at 18 kHz
      const octFrom1k = Math.log2(f / 1000);
      if (f < 40) {
        return 3.6;
      }
      return Math.max(-5.0, Math.min(3.6, -0.82 * octFrom1k));
    }

    case 'sql': {
      // +9.0 dB deep bass (<60 Hz -> 180 Hz), +1.5 dB warm vocal body (160-500 Hz), -3.2 dB smooth treble
      const subBoost = 9.0 * (1 - smoothCosineStep(f, 55, 185));
      const vocalWarmth =
        1.5 *
        Math.exp(-Math.pow(Math.log2(f / 260) / 0.85, 2));
      const smoothHighs = -3.2 * smoothCosineStep(f, 2500, 18000);
      return subBoost + vocalWarmth + smoothHighs;
    }

    case 'dynamic': {
      // +7.5 dB punchy bass, -1.5 dB pocket @ 750 Hz, +2.8 dB air @ 9 kHz
      const bass = 7.5 * (1 - smoothCosineStep(f, 50, 175));
      const midDip = -1.5 * Math.exp(-Math.pow(Math.log2(f / 750) / 0.9, 2));
      const airPeak = 2.8 * Math.exp(-Math.pow(Math.log2(f / 9500) / 1.1, 2));
      return bass + midDip + airPeak;
    }

    case 'custom':
      return interpolateCustomPoints(customPoints, f);
  }
}

export function buildTargetCurvePoints(
  curveId: TargetCurveId,
  freqsHz: number[] | Float64Array,
  referenceOffsetDb = 0,
  customPoints: CustomTargetPoint[] = DEFAULT_CUSTOM_TARGET_POINTS,
): FrequencyCurvePoint[] {
  const out: FrequencyCurvePoint[] = [];
  for (let i = 0; i < freqsHz.length; i++) {
    const f = freqsHz[i];
    out.push({
      freqHz: f,
      db: evaluateTargetCurveDb(curveId, f, customPoints) + referenceOffsetDb,
    });
  }
  return out;
}

export const EQ_PRESET_FREQUENCIES: Record<Exclude<EqPresetId, 'custom'>, number[]> = {
  '8': [50, 100, 200, 400, 800, 1600, 4000, 10000],
  '10': [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
  '13': [50, 80, 125, 200, 315, 500, 800, 1250, 2000, 3150, 5000, 8000, 12500],
  '15': [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000],
  '31': [
    20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160,
    200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
    2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
  ],
};

export function getDefaultEqFrequencies(preset: EqPresetId): number[] {
  if (preset === 'custom') {
    return [50, 80, 125, 250, 500, 1000, 2500, 6300, 12500];
  }
  return [...EQ_PRESET_FREQUENCIES[preset]];
}

/**
 * Computes starting car-audio crossover recommendations based on subwoofer installation.
 */
export function computeRecommendedCrossovers(
  hasSubwoofer: boolean,
): CrossoverRecommendation {
  if (hasSubwoofer) {
    return {
      hasSubwoofer: true,
      frontRearHpfHz: 80,
      frontRearSlopeDbOct: 24,
      subLpfHz: 80,
      subSlopeDbOct: 24,
    };
  }
  return {
    hasSubwoofer: false,
    frontRearHpfHz: 50,
    frontRearSlopeDbOct: 12,
    subLpfHz: null,
    subSlopeDbOct: null,
  };
}
