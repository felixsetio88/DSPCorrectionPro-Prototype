import { EqPassRecord, FrequencyCurvePoint } from '../../types';

export type SetupStepId =
  | 'precheck'
  | 'crossover_level'
  | 'ta_front'
  | 'ta_rear'
  | 'ta_sub'
  | 'ta_review'
  | 'eq'
  | 'report';

export interface SetupStepMeta {
  id: SetupStepId;
  shortTitle: string;
}

export function getSetupStepSequence(hasSubwoofer: boolean): SetupStepMeta[] {
  const steps: SetupStepMeta[] = [
    { id: 'precheck', shortTitle: 'PRE-CHECK & SYSTEM' },
    { id: 'crossover_level', shortTitle: 'CROSSOVER & LEVEL' },
    { id: 'ta_front', shortTitle: 'FRONT SPEAKERS (FL & FR)' },
    { id: 'ta_rear', shortTitle: 'REAR SPEAKERS (RL & RR)' },
  ];

  if (hasSubwoofer) {
    steps.push({ id: 'ta_sub', shortTitle: 'SUBWOOFER & POLARITY' });
  }

  steps.push(
    { id: 'ta_review', shortTitle: 'CABIN TIMING REVIEW' },
    { id: 'eq', shortTitle: 'EQ CORRECTION' },
    { id: 'report', shortTitle: 'COMPLETE' },
  );

  return steps;
}

export function isTimingCaptureStep(stepId: SetupStepId): boolean {
  return stepId === 'ta_front' || stepId === 'ta_rear' || stepId === 'ta_sub';
}

export interface ResolvedEqAfterState {
  usedActualAfterMeasurement: boolean;
  afterCurve: FrequencyCurvePoint[];
  afterLabel: 'Actual After' | 'Projected After';
}

/**
 * Determines whether the final displayed/saved "After" curve truly represents an actual
 * post-EQ acoustic measurement matching the reported cumulativeBands:
 * - True ONLY if a dedicated post-adjustment verification sweep (`verifyAfterCurve`) ran, OR
 *   if every incremental adjustment delta in the latest pass is 0.0 dB (meaning the latest
 *   measuredCurve already reflects finalEqBands with zero unapplied changes).
 * - Otherwise, returns the projectedAfterCurve clearly labeled "Projected After".
 */
export function resolveEqAfterCurveState(
  eqPasses: EqPassRecord[],
  verifyAfterCurve: FrequencyCurvePoint[] | null,
): ResolvedEqAfterState {
  if (verifyAfterCurve && verifyAfterCurve.length > 0) {
    return {
      usedActualAfterMeasurement: true,
      afterCurve: verifyAfterCurve,
      afterLabel: 'Actual After',
    };
  }
  const latestPass = eqPasses.length > 0 ? eqPasses[eqPasses.length - 1] : null;
  if (!latestPass) {
    return {
      usedActualAfterMeasurement: false,
      afterCurve: [],
      afterLabel: 'Projected After',
    };
  }

  const hasZeroRemainingDeltas =
    latestPass.incrementalBands.length > 0 &&
    latestPass.incrementalBands.every(b => Math.abs(b.gainDb) <= 0.05);

  if (hasZeroRemainingDeltas) {
    return {
      usedActualAfterMeasurement: true,
      afterCurve: latestPass.measuredCurve,
      afterLabel: 'Actual After',
    };
  }

  return {
    usedActualAfterMeasurement: false,
    afterCurve: latestPass.projectedAfterCurve,
    afterLabel: 'Projected After',
  };
}

export function formatCompactHz(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    const str = Number.isInteger(k)
      ? `${k}`
      : Number(k.toFixed(2)).toString();
    return `${str}k`;
  }
  return Number.isInteger(hz) ? `${hz}` : `${Number(hz.toFixed(1))}`;
}

export function formatBandHzWithUnit(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    const str = Number.isInteger(k)
      ? `${k} kHz`
      : `${Number(k.toFixed(2))}k`;
    return str;
  }
  return `${Number.isInteger(hz) ? hz : Number(hz.toFixed(1))} Hz`;
}
