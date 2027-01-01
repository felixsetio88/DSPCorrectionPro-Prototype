import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { BluetoothNoticeBanner } from '../components/BluetoothNoticeBanner';
import { SplArcGauge } from '../components/LevelMeter';
import { SlideUpSheet } from '../components/SlideUpSheet';
import { TopHeader } from '../components/TopHeader';
import { useApp } from '../context/AppContext';
import { interpolateMicSensitivityDb } from '../dsp/calibration';
import { decodeBase64ToFloat32 } from '../dsp/fft';
import {
  NOMINAL_DBFS_TO_SPL_OFFSET_DB,
  SplFrameReading,
  SplRealtimeProcessor,
} from '../dsp/weighting';
import { DSPAudioEngine } from '../native/DSPAudioEngine';
import { FONTS } from '../theme';
import {
  SplResponseMode,
  SplSavedReading,
  SplSettings,
  WeightingMode,
} from '../types';

const SPL_OWNER = 'spl-screen';

export const SplScreen: React.FC = () => {
  const {
    colors,
    micPermissionGranted,
    requestMicPermission,
    routeInfo,
    selectMicrophone,
    activeMicCalibration,
    importCalibrationForActiveMic,
    updateSplOffsetForActiveMic,
    saveToHistory,
  } = useApp();
  const isFocused = useIsFocused();

  const [settings, setSettings] = useState<SplSettings>({
    weighting: 'A',
    response: 'fast',
    peakHoldEnabled: true,
  });

  const [reading, setReading] = useState<SplFrameReading | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [offsetInput, setOffsetInput] = useState('0.0');
  const [refSplInput, setRefSplInput] = useState('94.0');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [resumeEpoch, setResumeEpoch] = useState(0);

  const processorRef = useRef(new SplRealtimeProcessor(48000, 'A', 'fast'));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const calRef = useRef(activeMicCalibration);
  calRef.current = activeMicCalibration;
  const latestOffsetRef = useRef<number>(activeMicCalibration?.splOffsetDb ?? 0);
  const savedNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const off = activeMicCalibration?.splOffsetDb ?? 0;
    latestOffsetRef.current = off;
    setOffsetInput(String(off));
  }, [activeMicCalibration?.micId, activeMicCalibration?.splOffsetDb]);

  // Reset min/max/Leq stats whenever the active hardware microphone changes
  useEffect(() => {
    processorRef.current.resetStats();
  }, [routeInfo?.selectedInputId]);

  useEffect(() => {
    let prevAppState = AppState.currentState;
    const sub = AppState.addEventListener('change', nextState => {
      if (
        (prevAppState === 'background' || prevAppState === 'inactive') &&
        nextState === 'active'
      ) {
        setResumeEpoch(n => n + 1);
      }
      prevAppState = nextState;
    });
    return () => {
      sub.remove();
      if (savedNoticeTimerRef.current) {
        clearTimeout(savedNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isFocused) {
      DSPAudioEngine.releaseLiveCapture(SPL_OWNER);
      return;
    }

    let active = true;
    let frameSub: { remove: () => void } | null = null;
    let errSub: { remove: () => void } | null = null;

    (async () => {
      const permitted =
        micPermissionGranted === true ? true : await requestMicPermission();
      if (!active) return;
      if (!permitted) {
        setCaptureError(
          'Microphone permission denied. Grant microphone access to measure live SPL.',
        );
        return;
      }

      try {
        setCaptureError(null);
        const info = await DSPAudioEngine.acquireLiveCapture(SPL_OWNER, 2048);
        if (!active) {
          DSPAudioEngine.releaseLiveCapture(SPL_OWNER);
          return;
        }
        processorRef.current.configure(
          info.sampleRate,
          settingsRef.current.weighting,
          settingsRef.current.response,
        );

        frameSub = DSPAudioEngine.onAudioFrame(ev => {
          if (!active) return;
          const pcm = decodeBase64ToFloat32(ev.pcmBase64);
          const s = settingsRef.current;
          const cal = calRef.current;

          processorRef.current.configure(
            ev.sampleRate,
            s.weighting,
            s.response,
          );

          const cal1kDeviation = interpolateMicSensitivityDb(cal?.points, 1000);
          const userOffset = cal?.splOffsetDb ?? 0;
          const totalOffset =
            NOMINAL_DBFS_TO_SPL_OFFSET_DB + userOffset - cal1kDeviation;

          const frameRes = processorRef.current.processBlock(pcm, totalOffset);
          setReading(frameRes);
        });

        errSub = DSPAudioEngine.onAudioError(e => {
          if (active) setCaptureError(e.message);
        });
      } catch (err: any) {
        if (active) {
          setCaptureError(err?.message ?? 'Failed to start SPL capture.');
        }
      }
    })();

    return () => {
      active = false;
      frameSub?.remove();
      errSub?.remove();
      DSPAudioEngine.releaseLiveCapture(SPL_OWNER);
    };
  }, [isFocused, micPermissionGranted, requestMicPermission, resumeEpoch]);

  const isMicCalibrated = Boolean(
    activeMicCalibration &&
      (activeMicCalibration.splOffsetDb !== 0 ||
        activeMicCalibration.points.length > 0),
  );

  const weightingLabel =
    settings.weighting === 'A'
      ? 'dBA'
      : settings.weighting === 'C'
      ? 'dBC'
      : 'dBZ';

  const handleResetStats = () => {
    processorRef.current.resetStats();
  };

  const handleSaveReading = async () => {
    if (!reading) return;
    const now = new Date();
    const item: SplSavedReading = {
      id: `spl_${now.getTime()}`,
      kind: 'spl_reading',
      name: `SPL Check (${reading.currentDb.toFixed(1)} ${weightingLabel})`,
      createdAt: now.toISOString(),
      micName: routeInfo?.selectedInputName ?? 'Internal Microphone',
      isCalibrated: isMicCalibrated,
      calibrationOffsetDb: activeMicCalibration?.splOffsetDb ?? 0,
      weighting: settings.weighting,
      response: settings.response,
      currentDb: Number(reading.currentDb.toFixed(1)),
      minDb: Number(reading.minDb.toFixed(1)),
      maxDb: Number(reading.maxDb.toFixed(1)),
      leqDb: Number(reading.leqDb.toFixed(1)),
      peakDb: Number(reading.peakDb.toFixed(1)),
    };
    await saveToHistory(item);
    setSavedNotice('Saved SPL reading to History');
    if (savedNoticeTimerRef.current) {
      clearTimeout(savedNoticeTimerRef.current);
    }
    savedNoticeTimerRef.current = setTimeout(() => setSavedNotice(null), 2600);
  };

  const adjustOffsetBy = async (delta: number) => {
    const next = Math.max(
      -60,
      Math.min(60, Number((latestOffsetRef.current + delta).toFixed(1))),
    );
    latestOffsetRef.current = next;
    setOffsetInput(String(next));
    await updateSplOffsetForActiveMic(next);
    processorRef.current.resetStats();
  };

  const handleMatchExternalMeter = async () => {
    const targetSpl = Number(refSplInput);
    if (!reading || !Number.isFinite(targetSpl) || targetSpl < 25 || targetSpl > 140) {
      Alert.alert(
        'Invalid Reference',
        'Enter a valid reference SPL between 25 and 140 dB while live audio is active.',
      );
      return;
    }
    const cal1kDeviation = interpolateMicSensitivityDb(
      activeMicCalibration?.points,
      1000,
    );
    // Match against weightedDbfs so live calibration aligns with external dBA/dBC/dBZ meter to 0.0 dB
    const unoffsetSpl =
      reading.weightedDbfs + NOMINAL_DBFS_TO_SPL_OFFSET_DB - cal1kDeviation;
    const requiredOffset = Number((targetSpl - unoffsetSpl).toFixed(1));
    latestOffsetRef.current = requiredOffset;
    setOffsetInput(String(requiredOffset));
    await updateSplOffsetForActiveMic(requiredOffset);
    processorRef.current.resetStats();
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <TopHeader
        title="SPL Meter"
        subtitle={`${weightingLabel} • ${settings.response.toUpperCase()}`}
      />
      <BluetoothNoticeBanner />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {captureError ? (
          <View
            style={[
              styles.errorBox,
              { backgroundColor: colors.dangerBg, borderColor: colors.danger },
            ]}
          >
            <Text style={[styles.errorText, { color: colors.danger }]}>
              {captureError}
            </Text>
          </View>
        ) : null}

        {/* Honest Calibration Status Pill */}
        <View
          style={[
            styles.calBanner,
            {
              backgroundColor: isMicCalibrated
                ? colors.successBg
                : colors.surface,
              borderColor: isMicCalibrated ? colors.success : colors.border,
            },
          ]}
        >
          <Text
            style={[
              styles.calBannerText,
              {
                color: isMicCalibrated ? colors.success : colors.textSecondary,
              },
            ]}
          >
            {isMicCalibrated
              ? `Calibrated Mic (${
                  (activeMicCalibration?.splOffsetDb ?? 0) >= 0 ? '+' : ''
                }${(activeMicCalibration?.splOffsetDb ?? 0).toFixed(1)} dB offset)`
              : 'Uncalibrated Absolute SPL — tap Settings to enter mic offset'}
          </Text>
        </View>

        {/* Main SPL Gauge */}
        <View
          style={[
            styles.gaugeCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <SplArcGauge
            splDb={reading?.currentDb ?? 0}
            weightingLabel={`${weightingLabel} • ${
              settings.response.charAt(0).toUpperCase() +
              settings.response.slice(1)
            }`}
            isClipping={reading?.isClipping ?? false}
            isActive={Boolean(reading && !captureError)}
          />

          {/* Quick Weighting & Response Switchers */}
          <View style={styles.quickPillsRow}>
            {(['A', 'C', 'Z'] as WeightingMode[]).map(w => {
              const sel = settings.weighting === w;
              return (
                <TouchableOpacity
                  key={w}
                  onPress={() => {
                    processorRef.current.resetStats();
                    setSettings(p => ({ ...p, weighting: w }));
                  }}
                  style={[
                    styles.quickPill,
                    {
                      backgroundColor: sel
                        ? colors.primary
                        : colors.surfaceMuted,
                      borderColor: sel ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickPillText,
                      { color: sel ? '#04120E' : colors.textSecondary },
                    ]}
                  >
                    dB{w}
                  </Text>
                </TouchableOpacity>
              );
            })}

            {(['fast', 'slow', 'impulse'] as SplResponseMode[]).map(r => {
              const sel = settings.response === r;
              return (
                <TouchableOpacity
                  key={r}
                  onPress={() => setSettings(p => ({ ...p, response: r }))}
                  style={[
                    styles.quickPill,
                    {
                      backgroundColor: sel
                        ? colors.accentBlue
                        : colors.surfaceMuted,
                      borderColor: sel ? colors.accentBlue : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickPillText,
                      { color: sel ? '#041018' : colors.textSecondary },
                    ]}
                  >
                    {r === 'impulse'
                      ? 'Imp'
                      : r.charAt(0).toUpperCase() + r.slice(1)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Min / Average (Leq) / Max / Peak Hold Cards */}
        <View style={styles.statsGrid}>
          <View
            style={[
              styles.statBox,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>
              MIN
            </Text>
            <Text style={[styles.statVal, { color: colors.text }]}>
              {reading ? `${reading.minDb.toFixed(1)}` : '--'}
            </Text>
          </View>

          <View
            style={[
              styles.statBox,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>
              AVG (Leq)
            </Text>
            <Text style={[styles.statVal, { color: colors.primary }]}>
              {reading ? `${reading.leqDb.toFixed(1)}` : '--'}
            </Text>
          </View>

          <View
            style={[
              styles.statBox,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>
              MAX
            </Text>
            <Text style={[styles.statVal, { color: colors.warning }]}>
              {reading ? `${reading.maxDb.toFixed(1)}` : '--'}
            </Text>
          </View>

          {settings.peakHoldEnabled ? (
            <View
              style={[
                styles.statBox,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.statLabel, { color: colors.textMuted }]}>
                PEAK HOLD
              </Text>
              <Text style={[styles.statVal, { color: colors.danger }]}>
                {reading ? `${reading.peakDb.toFixed(1)}` : '--'}
              </Text>
            </View>
          ) : null}
        </View>

        {savedNotice ? (
          <View
            style={[
              styles.savedToast,
              { backgroundColor: colors.successBg, borderColor: colors.success },
            ]}
          >
            <Text style={[styles.savedToastText, { color: colors.success }]}>
              {savedNotice}
            </Text>
          </View>
        ) : null}

        {/* Action Buttons */}
        <View style={styles.actionsRow}>
          <TouchableOpacity
            onPress={handleResetStats}
            style={[
              styles.secondaryBtn,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.secondaryBtnText, { color: colors.text }]}>
              Reset Stats
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleSaveReading}
            disabled={!reading}
            style={[
              styles.secondaryBtn,
              {
                backgroundColor: colors.surface,
                borderColor: colors.primary,
                opacity: reading ? 1 : 0.45,
              },
            ]}
          >
            <Text style={[styles.secondaryBtnText, { color: colors.primary }]}>
              Save to History
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setSheetOpen(true)}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.primaryBtnText}>Settings</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* Slide-Up SPL Calibration & Settings Sheet */}
      <SlideUpSheet
        visible={sheetOpen}
        title="SPL & Microphone Calibration"
        onClose={() => setSheetOpen(false)}
      >
        <Text style={[styles.sheetLabel, { color: colors.textSecondary }]}>
          Active Input Microphone
        </Text>
        <View style={styles.wrapRow}>
          {(routeInfo?.inputs ?? []).map(inp => {
            const sel = inp.id === routeInfo?.selectedInputId;
            return (
              <TouchableOpacity
                key={inp.id}
                onPress={() => selectMicrophone(inp.id)}
                style={[
                  styles.sheetChip,
                  {
                    backgroundColor: sel ? colors.primary : colors.surfaceMuted,
                    borderColor: sel ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sheetChipText,
                    { color: sel ? '#04120E' : colors.text },
                  ]}
                >
                  {inp.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.sheetLabel, { color: colors.textSecondary }]}>
          Calibration Offset for {routeInfo?.selectedInputName ?? 'Active Mic'} (dB)
        </Text>
        <View style={styles.stepperRow}>
          {[-5, -0.5, 0.5, 5].map(step => (
            <TouchableOpacity
              key={`step-${step}`}
              onPress={() => adjustOffsetBy(step)}
              style={[
                styles.stepBtn,
                {
                  backgroundColor: colors.surfaceMuted,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.stepBtnText, { color: colors.text }]}>
                {step > 0 ? `+${step}` : `${step}`} dB
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.inputActionRow}>
          <TextInput
            value={offsetInput}
            onChangeText={setOffsetInput}
            keyboardType="numbers-and-punctuation"
            style={[
              styles.inputBox,
              {
                color: colors.text,
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.border,
              },
            ]}
          />
          <TouchableOpacity
            onPress={() => {
              const val = Number(offsetInput);
              if (Number.isFinite(val)) {
                updateSplOffsetForActiveMic(val);
                processorRef.current.resetStats();
              }
            }}
            style={[styles.applyBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.applyBtnText}>Save Offset</Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.sheetLabel, { color: colors.textSecondary }]}>
          Match External Calibrator / Reference Meter (dB SPL)
        </Text>
        <View style={styles.inputActionRow}>
          <TextInput
            value={refSplInput}
            onChangeText={setRefSplInput}
            keyboardType="decimal-pad"
            placeholder="94.0"
            placeholderTextColor={colors.textMuted}
            style={[
              styles.inputBox,
              {
                color: colors.text,
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.border,
              },
            ]}
          />
          <TouchableOpacity
            onPress={handleMatchExternalMeter}
            style={[styles.applyBtn, { backgroundColor: colors.accentBlue }]}
          >
            <Text style={styles.applyBtnText}>Calibrate Live</Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.sheetLabel, { color: colors.textSecondary }]}>
          Calibration File (.cal / .txt) & Peak Hold
        </Text>
        <View style={styles.wrapRow}>
          <TouchableOpacity
            onPress={async () => {
              const res = await importCalibrationForActiveMic();
              if (!res.ok && res.message !== 'Cancelled') {
                Alert.alert('Calibration File', res.message);
              }
            }}
            style={[
              styles.sheetChip,
              {
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.primary,
              },
            ]}
          >
            <Text style={[styles.sheetChipText, { color: colors.primary }]}>
              {activeMicCalibration?.calFileName
                ? `File: ${activeMicCalibration.calFileName}`
                : 'Import .cal / .txt'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() =>
              setSettings(p => ({ ...p, peakHoldEnabled: !p.peakHoldEnabled }))
            }
            style={[
              styles.sheetChip,
              {
                backgroundColor: settings.peakHoldEnabled
                  ? colors.primary
                  : colors.surfaceMuted,
                borderColor: colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.sheetChipText,
                {
                  color: settings.peakHoldEnabled ? '#04120E' : colors.text,
                },
              ]}
            >
              Peak Hold: {settings.peakHoldEnabled ? 'On' : 'Off'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => processorRef.current.clearPeak()}
            style={[
              styles.sheetChip,
              {
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.danger,
              },
            ]}
          >
            <Text style={[styles.sheetChipText, { color: colors.danger }]}>
              Clear Peak
            </Text>
          </TouchableOpacity>
        </View>
      </SlideUpSheet>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    padding: 14,
    gap: 12,
    paddingBottom: 28,
  },
  errorBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  errorText: {
    fontFamily: FONTS.medium,
    fontSize: 12.5,
  },
  calBanner: {
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  calBannerText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
    textAlign: 'center',
  },
  gaugeCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  quickPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 7,
    marginTop: 14,
  },
  quickPill: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quickPillText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  statBox: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  statLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 0.3,
  },
  statVal: {
    fontFamily: FONTS.bold,
    fontSize: 17,
    marginTop: 2,
  },
  savedToast: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 7,
    alignItems: 'center',
  },
  savedToastText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  primaryBtn: {
    flex: 0.9,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    color: '#04120E',
  },
  sheetLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    marginTop: 12,
    marginBottom: 6,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sheetChip: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  sheetChipText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
  },
  stepperRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  stepBtn: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 7,
    alignItems: 'center',
  },
  stepBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  inputActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  inputBox: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: FONTS.medium,
    fontSize: 13,
  },
  applyBtn: {
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  applyBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    color: '#04120E',
  },
});
