jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import {
  formatBandHzWithUnit,
  formatCompactHz,
  getSetupStepSequence,
  isTimingCaptureStep,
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
});
