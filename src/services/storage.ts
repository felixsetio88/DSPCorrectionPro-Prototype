import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CustomTargetPoint,
  DistanceUnit,
  GlobalPreferences,
  HistoryItem,
  MicCalibrationProfile,
  ThemeMode,
} from '../types';
import { DEFAULT_CUSTOM_TARGET_POINTS } from '../dsp/targetCurves';

const KEYS = {
  THEME: '@dsppro/theme_v1',
  MIC_CALIBRATIONS: '@dsppro/mic_calibrations_v1',
  HISTORY: '@dsppro/history_v1',
  CUSTOM_TARGET: '@dsppro/custom_target_v1',
  PREFERENCES: '@dsppro/preferences_v1',
};

export const DEFAULT_GLOBAL_PREFERENCES: GlobalPreferences = {
  driverSide: 'LHD',
  distanceUnit: 'cm',
  temperatureUnit: 'C',
  ambientTempC: 20,
};

// Serialize read-modify-write storage mutations so rapid UI steppers or concurrent saves never race
let storageWriteChain: Promise<any> = Promise.resolve();

function enqueueStorageMutation<T>(fn: () => Promise<T>): Promise<T> {
  const next = storageWriteChain.then(fn, fn);
  storageWriteChain = next.catch(() => undefined);
  return next;
}

export async function loadThemePreference(): Promise<ThemeMode> {
  try {
    const val = await AsyncStorage.getItem(KEYS.THEME);
    return val === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export async function saveThemePreference(mode: ThemeMode): Promise<void> {
  return enqueueStorageMutation(async () => {
    await AsyncStorage.setItem(KEYS.THEME, mode);
  });
}

export async function loadGlobalPreferences(): Promise<GlobalPreferences> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.PREFERENCES);
    if (!raw) return DEFAULT_GLOBAL_PREFERENCES;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEFAULT_GLOBAL_PREFERENCES;
    return {
      driverSide: parsed.driverSide === 'RHD' ? 'RHD' : 'LHD',
      distanceUnit: parsed.distanceUnit === 'in' ? 'in' : 'cm',
      temperatureUnit: parsed.temperatureUnit === 'F' ? 'F' : 'C',
      ambientTempC:
        typeof parsed.ambientTempC === 'number' &&
        Number.isFinite(parsed.ambientTempC)
          ? Math.max(-20, Math.min(60, parsed.ambientTempC))
          : 20,
    };
  } catch {
    return DEFAULT_GLOBAL_PREFERENCES;
  }
}

export async function saveGlobalPreferences(
  prefs: GlobalPreferences,
): Promise<void> {
  return enqueueStorageMutation(async () => {
    await AsyncStorage.setItem(KEYS.PREFERENCES, JSON.stringify(prefs));
  });
}

export function formatDistanceFromCm(
  cm: number,
  unit: DistanceUnit,
  decimals = 1,
): string {
  const val = unit === 'in' ? cm / 2.54 : cm;
  return `${val.toFixed(decimals)} ${unit}`;
}

export function cmToUnitValue(cm: number, unit: DistanceUnit): number {
  return unit === 'in' ? cm / 2.54 : cm;
}

export function unitValueToCm(val: number, unit: DistanceUnit): number {
  return unit === 'in' ? val * 2.54 : val;
}

export function celsiusToFahrenheit(c: number): number {
  return (c * 9) / 5 + 32;
}

export function fahrenheitToCelsius(f: number): number {
  return ((f - 32) * 5) / 9;
}

export async function loadMicCalibrations(): Promise<
  Record<string, MicCalibrationProfile>
> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.MIC_CALIBRATIONS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function saveMicCalibrationProfile(
  profile: MicCalibrationProfile,
): Promise<Record<string, MicCalibrationProfile>> {
  return enqueueStorageMutation(async () => {
    const existing = await loadMicCalibrations();
    const updated = {
      ...existing,
      [profile.micId]: profile,
    };
    await AsyncStorage.setItem(KEYS.MIC_CALIBRATIONS, JSON.stringify(updated));
    return updated;
  });
}

export async function loadHistoryItems(): Promise<HistoryItem[]> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.HISTORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function upsertHistoryItem(
  item: HistoryItem,
): Promise<HistoryItem[]> {
  return enqueueStorageMutation(async () => {
    const existing = await loadHistoryItems();
    const idx = existing.findIndex(x => x.id === item.id);
    let next: HistoryItem[];
    if (idx >= 0) {
      next = [...existing];
      next[idx] = item;
    } else {
      next = [item, ...existing];
    }
    await AsyncStorage.setItem(KEYS.HISTORY, JSON.stringify(next));
    return next;
  });
}

export async function renameHistoryItem(
  id: string,
  newName: string,
): Promise<HistoryItem[]> {
  return enqueueStorageMutation(async () => {
    const existing = await loadHistoryItems();
    const trimmed = newName.trim();
    if (!trimmed) return existing;
    const next = existing.map(item =>
      item.id === id ? { ...item, name: trimmed } : item,
    );
    await AsyncStorage.setItem(KEYS.HISTORY, JSON.stringify(next));
    return next;
  });
}

export async function deleteHistoryItem(id: string): Promise<HistoryItem[]> {
  return enqueueStorageMutation(async () => {
    const existing = await loadHistoryItems();
    const next = existing.filter(item => item.id !== id);
    await AsyncStorage.setItem(KEYS.HISTORY, JSON.stringify(next));
    return next;
  });
}

export async function loadCustomTargetPoints(): Promise<CustomTargetPoint[]> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.CUSTOM_TARGET);
    if (!raw) return DEFAULT_CUSTOM_TARGET_POINTS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length >= 2
      ? parsed
      : DEFAULT_CUSTOM_TARGET_POINTS;
  } catch {
    return DEFAULT_CUSTOM_TARGET_POINTS;
  }
}

export async function saveCustomTargetPoints(
  points: CustomTargetPoint[],
): Promise<void> {
  return enqueueStorageMutation(async () => {
    await AsyncStorage.setItem(KEYS.CUSTOM_TARGET, JSON.stringify(points));
  });
}
