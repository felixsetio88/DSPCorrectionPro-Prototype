import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DSPAudioEngine } from '../native/DSPAudioEngine';
import { parseCalibrationFile } from '../dsp/calibration';
import { DEFAULT_CUSTOM_TARGET_POINTS } from '../dsp/targetCurves';
import {
  DEFAULT_GLOBAL_PREFERENCES,
  deleteHistoryItem,
  loadCustomTargetPoints,
  loadGlobalPreferences,
  loadHistoryItems,
  loadMicCalibrations,
  loadThemePreference,
  renameHistoryItem,
  saveCustomTargetPoints,
  saveGlobalPreferences,
  saveMicCalibrationProfile,
  saveThemePreference,
  upsertHistoryItem,
} from '../services/storage';
import { getThemeColors, ThemeColors } from '../theme';
import {
  AudioRouteInfo,
  CustomTargetPoint,
  GlobalPreferences,
  HistoryItem,
  MicCalibrationProfile,
  ThemeMode,
} from '../types';

interface AppContextValue {
  themeMode: ThemeMode;
  colors: ThemeColors;
  toggleTheme: () => void;
  setThemeMode: (mode: ThemeMode) => void;

  preferences: GlobalPreferences;
  updatePreferences: (patch: Partial<GlobalPreferences>) => Promise<void>;

  globalSettingsOpen: boolean;
  openGlobalSettings: () => void;
  closeGlobalSettings: () => void;

  micPermissionGranted: boolean | null;
  requestMicPermission: () => Promise<boolean>;

  routeInfo: AudioRouteInfo | null;
  routeError: string | null;
  refreshAudioRoutes: () => Promise<void>;
  selectMicrophone: (deviceId: string | null) => Promise<void>;

  micCalibrations: Record<string, MicCalibrationProfile>;
  activeMicCalibration: MicCalibrationProfile | null;
  importCalibrationForActiveMic: () => Promise<{ ok: boolean; message: string }>;
  clearCalibrationFileForActiveMic: () => Promise<void>;
  updateSplOffsetForActiveMic: (offsetDb: number) => Promise<void>;

  customTargetPoints: CustomTargetPoint[];
  updateCustomTargetPoints: (points: CustomTargetPoint[]) => Promise<void>;

  historyItems: HistoryItem[];
  saveToHistory: (item: HistoryItem) => Promise<void>;
  renameHistory: (id: string, newName: string) => Promise<void>;
  removeHistory: (id: string) => Promise<void>;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function getStableMicKey(route: AudioRouteInfo | null): {
  micId: string;
  micName: string;
} {
  if (!route) {
    return { micId: 'default_internal', micName: 'Internal Microphone' };
  }
  const matched = route.inputs.find(i => i.id === route.selectedInputId);
  const category = matched?.category ?? 'internal';
  const name = route.selectedInputName || matched?.name || 'Internal Microphone';
  const normalizedKey = `${category}::${name.toLowerCase().replace(/\s+/g, '_')}`;
  return { micId: normalizedKey, micName: name };
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [themeMode, setThemeModeState] = useState<ThemeMode>('dark');
  const [preferences, setPreferences] = useState<GlobalPreferences>(
    DEFAULT_GLOBAL_PREFERENCES,
  );
  const [globalSettingsOpen, setGlobalSettingsOpen] = useState(false);

  const [micPermissionGranted, setMicPermissionGranted] = useState<boolean | null>(
    null,
  );
  const [routeInfo, setRouteInfo] = useState<AudioRouteInfo | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [micCalibrations, setMicCalibrations] = useState<
    Record<string, MicCalibrationProfile>
  >({});
  const [customTargetPoints, setCustomTargetPoints] = useState<CustomTargetPoint[]>(
    DEFAULT_CUSTOM_TARGET_POINTS,
  );
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);

  const routeInfoRef = useRef<AudioRouteInfo | null>(null);
  routeInfoRef.current = routeInfo;
  const micCalibrationsRef = useRef<Record<string, MicCalibrationProfile>>({});
  micCalibrationsRef.current = micCalibrations;
  const preferencesRef = useRef<GlobalPreferences>(DEFAULT_GLOBAL_PREFERENCES);
  preferencesRef.current = preferences;

  const refreshAudioRoutes = useCallback(async () => {
    if (!DSPAudioEngine.isAvailable()) {
      setRouteError(
        'Native audio engine unavailable. Run on a real iOS/Android build for hardware capture.',
      );
      return;
    }
    try {
      const info = await DSPAudioEngine.getAudioRouteInfo();
      routeInfoRef.current = info;
      setRouteInfo(info);
      setRouteError(null);
    } catch (err: any) {
      setRouteError(err?.message ?? 'Unable to query hardware audio route.');
    }
  }, []);

  const requestMicPermission = useCallback(async (): Promise<boolean> => {
    if (!DSPAudioEngine.isAvailable()) {
      setMicPermissionGranted(false);
      return false;
    }
    try {
      const granted = await DSPAudioEngine.requestMicrophonePermission();
      setMicPermissionGranted(granted);
      if (granted) {
        await refreshAudioRoutes();
      }
      return granted;
    } catch {
      setMicPermissionGranted(false);
      return false;
    }
  }, [refreshAudioRoutes]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [savedTheme, savedPrefs, savedCals, savedHistory, savedCustom] =
        await Promise.all([
          loadThemePreference(),
          loadGlobalPreferences(),
          loadMicCalibrations(),
          loadHistoryItems(),
          loadCustomTargetPoints(),
        ]);
      if (!mounted) return;
      setThemeModeState(savedTheme);
      preferencesRef.current = savedPrefs;
      setPreferences(savedPrefs);
      micCalibrationsRef.current = savedCals;
      setMicCalibrations(savedCals);
      setHistoryItems(savedHistory);
      setCustomTargetPoints(savedCustom);
      await refreshAudioRoutes();
    })();

    const sub = DSPAudioEngine.onAudioRouteChanged(info => {
      if (mounted) {
        routeInfoRef.current = info;
        setRouteInfo(info);
        setRouteError(null);
      }
    });

    return () => {
      mounted = false;
      sub?.remove();
    };
  }, [refreshAudioRoutes]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    saveThemePreference(mode);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeModeState(prev => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      saveThemePreference(next);
      return next;
    });
  }, []);

  const updatePreferences = useCallback(
    async (patch: Partial<GlobalPreferences>) => {
      const next: GlobalPreferences = {
        ...preferencesRef.current,
        ...patch,
      };
      preferencesRef.current = next;
      setPreferences(next);
      await saveGlobalPreferences(next);
    },
    [],
  );

  const openGlobalSettings = useCallback(() => setGlobalSettingsOpen(true), []);
  const closeGlobalSettings = useCallback(() => setGlobalSettingsOpen(false), []);

  const selectMicrophone = useCallback(async (deviceId: string | null) => {
    try {
      const updated = await DSPAudioEngine.selectInputDevice(deviceId);
      routeInfoRef.current = updated;
      setRouteInfo(updated);
      setRouteError(null);
    } catch (err: any) {
      setRouteError(err?.message ?? 'Failed to switch input microphone.');
    }
  }, []);

  const activeMicCalibration = useMemo(() => {
    const { micId } = getStableMicKey(routeInfo);
    return micCalibrations[micId] ?? null;
  }, [micCalibrations, routeInfo]);

  const importCalibrationForActiveMic = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    try {
      const picked = await DSPAudioEngine.pickCalibrationFile();
      if (picked.cancelled || !picked.content) {
        return { ok: false, message: 'Cancelled' };
      }
      const parsed = parseCalibrationFile(picked.content);
      const { micId, micName } = getStableMicKey(routeInfoRef.current);
      const prev = micCalibrationsRef.current[micId];

      // Preserve any existing manual splOffsetDb set by the user unless none was set
      const hasExistingManualOffset =
        prev !== undefined &&
        prev.splOffsetDb !== 0 &&
        prev.splOffsetDb !== prev.fileSensitivityDb;

      const resolvedSplOffsetDb = hasExistingManualOffset
        ? prev.splOffsetDb
        : parsed.fileSensitivityDb !== null
        ? parsed.fileSensitivityDb
        : prev?.splOffsetDb ?? 0;

      const profile: MicCalibrationProfile = {
        micId,
        micName,
        splOffsetDb: resolvedSplOffsetDb,
        fileSensitivityDb: parsed.fileSensitivityDb,
        calFileName: picked.fileName ?? 'calibration.cal',
        points: parsed.points,
        updatedAt: new Date().toISOString(),
      };

      micCalibrationsRef.current = {
        ...micCalibrationsRef.current,
        [micId]: profile,
      };
      setMicCalibrations(micCalibrationsRef.current);
      const updatedAll = await saveMicCalibrationProfile(profile);
      micCalibrationsRef.current = updatedAll;
      setMicCalibrations(updatedAll);
      return {
        ok: true,
        message: `Loaded ${parsed.points.length} points from ${profile.calFileName}`,
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message ?? 'Failed to parse calibration file.',
      };
    }
  }, []);

  const clearCalibrationFileForActiveMic = useCallback(async () => {
    const { micId, micName } = getStableMicKey(routeInfoRef.current);
    const prev = micCalibrationsRef.current[micId];
    const profile: MicCalibrationProfile = {
      micId,
      micName,
      splOffsetDb: prev?.splOffsetDb ?? 0,
      fileSensitivityDb: null,
      calFileName: null,
      points: [],
      updatedAt: new Date().toISOString(),
    };
    micCalibrationsRef.current = {
      ...micCalibrationsRef.current,
      [micId]: profile,
    };
    setMicCalibrations(micCalibrationsRef.current);
    const updatedAll = await saveMicCalibrationProfile(profile);
    micCalibrationsRef.current = updatedAll;
    setMicCalibrations(updatedAll);
  }, []);

  const updateSplOffsetForActiveMic = useCallback(
    async (offsetDb: number) => {
      const { micId, micName } = getStableMicKey(routeInfoRef.current);
      const prev = micCalibrationsRef.current[micId];
      const clamped = Math.max(-60, Math.min(60, Number(offsetDb.toFixed(1))));
      const profile: MicCalibrationProfile = {
        micId,
        micName,
        splOffsetDb: clamped,
        fileSensitivityDb: prev?.fileSensitivityDb ?? null,
        calFileName: prev?.calFileName ?? null,
        points: prev?.points ?? [],
        updatedAt: new Date().toISOString(),
      };
      micCalibrationsRef.current = {
        ...micCalibrationsRef.current,
        [micId]: profile,
      };
      setMicCalibrations(micCalibrationsRef.current);
      const updatedAll = await saveMicCalibrationProfile(profile);
      micCalibrationsRef.current = updatedAll;
      setMicCalibrations(updatedAll);
    },
    [],
  );

  const updateCustomTargetPoints = useCallback(
    async (points: CustomTargetPoint[]) => {
      setCustomTargetPoints(points);
      await saveCustomTargetPoints(points);
    },
    [],
  );

  const saveToHistory = useCallback(async (item: HistoryItem) => {
    const next = await upsertHistoryItem(item);
    setHistoryItems(next);
  }, []);

  const renameHistory = useCallback(async (id: string, newName: string) => {
    const next = await renameHistoryItem(id, newName);
    setHistoryItems(next);
  }, []);

  const removeHistory = useCallback(async (id: string) => {
    const next = await deleteHistoryItem(id);
    setHistoryItems(next);
  }, []);

  const colors = useMemo(() => getThemeColors(themeMode), [themeMode]);

  const value = useMemo<AppContextValue>(
    () => ({
      themeMode,
      colors,
      toggleTheme,
      setThemeMode,
      preferences,
      updatePreferences,
      globalSettingsOpen,
      openGlobalSettings,
      closeGlobalSettings,
      micPermissionGranted,
      requestMicPermission,
      routeInfo,
      routeError,
      refreshAudioRoutes,
      selectMicrophone,
      micCalibrations,
      activeMicCalibration,
      importCalibrationForActiveMic,
      clearCalibrationFileForActiveMic,
      updateSplOffsetForActiveMic,
      customTargetPoints,
      updateCustomTargetPoints,
      historyItems,
      saveToHistory,
      renameHistory,
      removeHistory,
    }),
    [
      themeMode,
      colors,
      toggleTheme,
      setThemeMode,
      preferences,
      updatePreferences,
      globalSettingsOpen,
      openGlobalSettings,
      closeGlobalSettings,
      micPermissionGranted,
      requestMicPermission,
      routeInfo,
      routeError,
      refreshAudioRoutes,
      selectMicrophone,
      micCalibrations,
      activeMicCalibration,
      importCalibrationForActiveMic,
      clearCalibrationFileForActiveMic,
      updateSplOffsetForActiveMic,
      customTargetPoints,
      updateCustomTargetPoints,
      historyItems,
      saveToHistory,
      renameHistory,
      removeHistory,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
