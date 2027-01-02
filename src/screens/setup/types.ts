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
