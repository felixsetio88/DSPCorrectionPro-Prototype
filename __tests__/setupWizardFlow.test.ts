jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import {
  formatBandHzWithUnit,
  formatCompactHz,
  getSetupStepSequence,
  isTimingCaptureStep,
  resolveEqAfterCurveState,
} from '../src/screens/setup/types';
import {
  celsiusToFahrenheit,
  cmToUnitValue,
  fahrenheitToCelsius,
  formatDistanceFromCm,
  loadGlobalPreferences,
  saveGlobalPreferences,
  unitValueToCm,
} from '../src/services/storage';
import { DARK_COLORS, getThemeColors, LIGHT_COLORS } from '../src/theme';
import { EqPassRecord } from '../src/types';

describe('Refactored Easy Auto Setup Flow & Stitch Theme Tokens', () => {
  test('Dynamic step sequence uses 8 steps with subwoofer and 7 steps without subwoofer', () => {
    const withSub = getSetupStepSequence(true);
    expect(withSub).toHaveLength(8);
    expect(withSub.map(s => s.id)).toEqual([
      'precheck',
      'crossover_level',
      'ta_front',
      'ta_rear',
      'ta_sub',
      'ta_review',
      'eq',
      'report',
    ]);

    const withoutSub = getSetupStepSequence(false);
    expect(withoutSub).toHaveLength(7);
    expect(withoutSub.map(s => s.id)).toEqual([
      'precheck',
      'crossover_level',
      'ta_front',
      'ta_rear',
      'ta_review',
      'eq',
      'report',
    ]);
  });

  test('Timing session active steps match Front, Rear, and Sub acoustic steps only', () => {
    expect(isTimingCaptureStep('ta_front')).toBe(true);
    expect(isTimingCaptureStep('ta_rear')).toBe(true);
    expect(isTimingCaptureStep('ta_sub')).toBe(true);
    expect(isTimingCaptureStep('ta_review')).toBe(false);
    expect(isTimingCaptureStep('eq')).toBe(false);
  });

  test('Distance and temperature unit conversions and global preferences persistence work accurately', async () => {
    expect(formatDistanceFromCm(25.4, 'cm', 1)).toBe('25.4 cm');
    expect(formatDistanceFromCm(25.4, 'in', 1)).toBe('10.0 in');
    expect(unitValueToCm(cmToUnitValue(132.5, 'in'), 'in')).toBeCloseTo(132.5, 5);
    expect(celsiusToFahrenheit(20)).toBeCloseTo(68, 5);
    expect(fahrenheitToCelsius(68)).toBeCloseTo(20, 5);

    await saveGlobalPreferences({
      driverSide: 'RHD',
      distanceUnit: 'in',
      temperatureUnit: 'F',
      ambientTempC: 24,
    });
    const loaded = await loadGlobalPreferences();
    expect(loaded).toEqual({
      driverSide: 'RHD',
      distanceUnit: 'in',
      temperatureUnit: 'F',
      ambientTempC: 24,
    });
  });

  test('Frequency label helpers format ISO EQ bands cleanly', () => {
    expect(formatCompactHz(80)).toBe('80');
    expect(formatCompactHz(1250)).toBe('1.25k');
    expect(formatCompactHz(12500)).toBe('12.5k');
    expect(formatBandHzWithUnit(315)).toBe('315 Hz');
    expect(formatBandHzWithUnit(2000)).toBe('2 kHz');
    expect(formatBandHzWithUnit(3150)).toBe('3.15k');
  });

  test('Theme palettes match Google Stitch matte-obsidian and light instrument tokens', () => {
    expect(getThemeColors('dark').bg).toBe('#0A0A0C');
    expect(DARK_COLORS.primary).toBe('#F59E0B');
    expect(DARK_COLORS.emerald).toBe('#22C55E');
    expect(DARK_COLORS.accentBlue).toBe('#38BDF8');
    expect(LIGHT_COLORS.mode).toBe('light');
  });

  test('Regression: Multi-pass EQ only marks Actual After when verification sweep ran or latest pass deltas are all 0.0 dB', () => {
    const makePass = (
      passNumber: number,
      deltaGainDb: number,
      measuredDb: number,
      projectedDb: number,
    ): EqPassRecord => ({
      passNumber,
      measuredCurve: [{ freqHz: 1000, db: measuredDb }],
      projectedAfterCurve: [{ freqHz: 1000, db: projectedDb }],
      targetCurveAligned: [{ freqHz: 1000, db: 75 }],
      cumulativeBands: [{ freqHz: 1000, gainDb: -2.0 }],
      incrementalBands: [{ freqHz: 1000, gainDb: deltaGainDb }],
      rmsErrorBeforeDb: 2.5,
      rmsErrorProjectedDb: 0.6,
      subLevelSuggestion: null,
      snrDb: 35,
      measuredAt: new Date().toISOString(),
    });

    const pass1 = makePass(1, -2.0, 77, 75);
    const pass2WithUnappliedDeltas = makePass(2, -1.0, 76, 75);
    const pass2ZeroDeltas = makePass(2, 0.0, 75.1, 75.1);

    // Pass 2 with non-zero unapplied deltas MUST be labeled Projected After (not Actual After!)
    const unverifiedPass2 = resolveEqAfterCurveState(
      [pass1, pass2WithUnappliedDeltas],
      null,
    );
    expect(unverifiedPass2.usedActualAfterMeasurement).toBe(false);
    expect(unverifiedPass2.afterLabel).toBe('Projected After');
    expect(unverifiedPass2.afterCurve).toEqual(
      pass2WithUnappliedDeltas.projectedAfterCurve,
    );

    // Pass 2 where all incremental deltas are 0.0 dB truly reflects finalEqBands -> Actual After
    const convergedPass2 = resolveEqAfterCurveState(
      [pass1, pass2ZeroDeltas],
      null,
    );
    expect(convergedPass2.usedActualAfterMeasurement).toBe(true);
    expect(convergedPass2.afterLabel).toBe('Actual After');
    expect(convergedPass2.afterCurve).toEqual(pass2ZeroDeltas.measuredCurve);

    // Explicit post-EQ verification sweep ALWAYS yields Actual After with verifyAfterCurve
    const verifiedCurve = [{ freqHz: 1000, db: 74.9 }];
    const verifiedState = resolveEqAfterCurveState(
      [pass1, pass2WithUnappliedDeltas],
      verifiedCurve,
    );
    expect(verifiedState.usedActualAfterMeasurement).toBe(true);
    expect(verifiedState.afterLabel).toBe('Actual After');
    expect(verifiedState.afterCurve).toEqual(verifiedCurve);
  });
});
