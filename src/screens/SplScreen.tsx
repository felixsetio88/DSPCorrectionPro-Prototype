import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { BluetoothNoticeBanner } from '../components/BluetoothNoticeBanner';
import { SplArcGauge } from '../components/LevelMeter';
import { PrecisionSlider } from '../components/PrecisionSlider';
import { SegmentedControl } from '../components/SegmentedControl';
import { SlideUpSheet } from '../components/SlideUpSheet';
import { TopHeader } from '../components/TopHeader';
import {
  EarWaveIcon,
  ResetIcon,
  SaveIcon,
  SlidersIcon,
} from '../components/VectorIcons';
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

const SPL_OWNER = 'spl';

export const SplScreen: React.FC = () => {
  const {
    colors,
    micPermissionGranted,
    requestMicPermission,
    routeInfo,
    activeMicCalibration,
    updateSplOffsetForActiveMic,
    saveToHistory,
  } = useApp();
  const isFocused = useIsFocused();

  const [settings, setSettings] = useState<SplSettings>({
    weighting: 'C',
    response: 'slow',
    peakHoldEnabled: true,
  });

  const [reading, setReading] = useState<SplFrameReading | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [isSlidingOffset, setIsSlidingOffset] = useState(false);
  const [offsetValue, setOffsetValue] = useState(0);
  const [refSplInput, setRefSplInput] = useState('94.0');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [resumeEpoch, setResumeEpoch] = useState(0);

  const processorRef = useRef(new SplRealtimeProcessor(48000, 'C', 'slow'));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const calRef = useRef(activeMicCalibration);
  calRef.current = activeMicCalibration;
  const latestOffsetRef = useRef<number>(
    activeMicCalibration?.splOffsetDb ?? 0,
  );
  const savedNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(() => {
    const off = activeMicCalibration?.splOffsetDb ?? 0;
    latestOffsetRef.current = off;
    setOffsetValue(off);
  }, [activeMicCalibration?.micId, activeMicCalibration?.splOffsetDb]);

  // Reset min/max/Leq stats whenever active hardware microphone changes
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
      DSPAudioEngine.stopLiveCapture(SPL_OWNER);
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
        const info = await DSPAudioEngine.startLiveCapture(2048, SPL_OWNER);
        if (!active) {
          DSPAudioEngine.stopLiveCapture(SPL_OWNER);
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

          const cal1kDeviation = interpolateMicSensitivityDb(
            cal?.points,
            1000,
          );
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
      DSPAudioEngine.stopLiveCapture(SPL_OWNER);
    };
  }, [isFocused, micPermissionGranted, requestMicPermission, resumeEpoch]);

  const isMicCalibrated = Boolean(
    activeMicCalibration &&
      (activeMicCalibration.splOffsetDb !== 0 ||
        activeMicCalibration.points.length > 0),
  );

  const weightingUnit =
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
      name: `Driver Ear — ${reading.leqDb.toFixed(1)} ${weightingUnit}`,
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
    setSavedNotice('Saved SPL log to History');
    if (savedNoticeTimerRef.current) {
      clearTimeout(savedNoticeTimerRef.current);
    }
    savedNoticeTimerRef.current = setTimeout(() => setSavedNotice(null), 2600);
  };

  const SPL_OFFSET_LIMIT_DB = 45;

  const clampSplOffset = (val: number) =>
    Math.max(
      -SPL_OFFSET_LIMIT_DB,
      Math.min(SPL_OFFSET_LIMIT_DB, Number(val.toFixed(1))),
    );

  const handleOffsetDragPreview = (nextVal: number) => {
    const clamped = clampSplOffset(nextVal);
    latestOffsetRef.current = clamped;
    setOffsetValue(clamped);
  };

  const commitOffsetValue = async (nextVal: number) => {
    const clamped = clampSplOffset(nextVal);
    latestOffsetRef.current = clamped;
    setOffsetValue(clamped);
    await updateSplOffsetForActiveMic(clamped);
    processorRef.current.resetStats();
  };

  const adjustOffsetBy = async (delta: number) => {
    const next = Number((latestOffsetRef.current + delta).toFixed(1));
    await commitOffsetValue(next);
  };

  const handleMatchExternalMeter = async () => {
    const targetSpl = Number(refSplInput);
    if (
      !reading ||
      !Number.isFinite(targetSpl) ||
      targetSpl < 25 ||
      targetSpl > 140
    ) {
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
    const unoffsetSpl =
      reading.weightedDbfs + NOMINAL_DBFS_TO_SPL_OFFSET_DB - cal1kDeviation;
    const requiredOffset = Number((targetSpl - unoffsetSpl).toFixed(1));
    await commitOffsetValue(requiredOffset);
  };

  const isLive = Boolean(reading && !captureError);
  const curSpl = reading?.currentDb ?? 0;
  const isClip = Boolean(reading?.isClipping);

  // Top-right acoustic status badge
  let badgeText = 'READY';
  let badgeColor = colors.textMuted;
  let badgeBg = colors.surface;
  if (isLive) {
    if (isClip || curSpl >= 102) {
      badgeText = isClip ? 'CLIPPING' : 'DANGER SPL';
      badgeColor = colors.danger;
      badgeBg = colors.dangerBg;
    } else if (curSpl >= 85) {
      badgeText = 'HIGH LEVEL';
      badgeColor = colors.primary;
      badgeBg = colors.warningBg;
    } else {
      badgeText = 'OPTIMAL';
      badgeColor = colors.emerald;
      badgeBg = colors.emeraldMuted;
    }
  }

  const formattedOffsetStr = `${offsetValue >= 0 ? '+' : ''}${offsetValue.toFixed(
    1,
  )} DB`;
  const topModePillText = `${weightingUnit.toUpperCase()} · ${settings.response.toUpperCase()} · ${formattedOffsetStr}`;

  const sliderClampedVal = clampSplOffset(offsetValue);

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <TopHeader title="SPL Meter" />

      <View style={styles.btPadding}>
        <BluetoothNoticeBanner inputOnly />
      </View>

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

      {/* Top Mode Pill (opens SPL Settings Sheet) + Status Badge */}
      <View style={styles.topPillsRow}>
        <TouchableOpacity
          onPress={() => setSheetOpen(true)}
          activeOpacity={0.8}
          style={[
            styles.modeConfigPill,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <SlidersIcon size={13} color={colors.primary} />
          <Text style={[styles.modeConfigText, { color: colors.text }]}>
            {topModePillText}
          </Text>
        </TouchableOpacity>

        <View
          style={[
            styles.levelBadge,
            {
              backgroundColor: badgeBg,
              borderColor: isLive ? badgeColor : colors.border,
            },
          ]}
        >
          <EarWaveIcon size={12} color={badgeColor} />
          <Text style={[styles.levelBadgeText, { color: badgeColor }]}>
            {badgeText}
          </Text>
        </View>
      </View>

      {/* Centered Precision Circular Arc Gauge */}
      <View style={styles.gaugeCenterContainer}>
        <SplArcGauge
          splDb={curSpl}
          weightingLabel={
            isLive
              ? `${weightingUnit.toUpperCase()} · LIVE`
              : `${weightingUnit.toUpperCase()} · PAUSED`
          }
          isClipping={isClip}
          isActive={isLive}
        />
        {savedNotice ? (
          <Text style={[styles.savedNoticeText, { color: colors.emerald }]}>
            {savedNotice}
          </Text>
        ) : null}
      </View>

      {/* 2x2 Hairline-Separated Metric Grid (MIN, MAX, AVG LEQ, PEAK HOLD) */}
      <View
        style={[
          styles.metricsGrid,
          {
            borderTopColor: colors.border,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <View
          style={[
            styles.metricsRow,
            { borderBottomColor: colors.border },
          ]}
        >
          <View
            style={[
              styles.metricCell,
              styles.metricCellLeft,
              { borderRightColor: colors.border },
            ]}
          >
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              MIN
            </Text>
            <Text style={[styles.metricVal, { color: colors.text }]}>
              {reading && reading.minDb > 0
                ? `${reading.minDb.toFixed(1)} ${weightingUnit}`
                : `-- ${weightingUnit}`}
            </Text>
          </View>

          <View style={styles.metricCell}>
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              MAX
            </Text>
            <Text style={[styles.metricVal, { color: colors.primary }]}>
              {reading && reading.maxDb > 0
                ? `${reading.maxDb.toFixed(1)} ${weightingUnit}`
                : `-- ${weightingUnit}`}
            </Text>
          </View>
        </View>

        <View style={styles.metricsRowNoBorder}>
          <View
            style={[
              styles.metricCell,
              styles.metricCellLeft,
              { borderRightColor: colors.border },
            ]}
          >
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              AVG (LEQ)
            </Text>
            <Text style={[styles.metricVal, { color: colors.accentBlue }]}>
              {reading
                ? `${reading.leqDb.toFixed(1)} ${weightingUnit}`
                : `-- ${weightingUnit}`}
            </Text>
          </View>

          <View style={styles.metricCell}>
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              PEAK HOLD
            </Text>
            <Text
              style={[
                styles.metricVal,
                {
                  color: settings.peakHoldEnabled
                    ? colors.text
                    : colors.textMuted,
                },
              ]}
            >
              {!settings.peakHoldEnabled
                ? 'Off'
                : reading
                ? `${reading.peakDb.toFixed(1)} ${weightingUnit}`
                : `-- ${weightingUnit}`}
            </Text>
          </View>
        </View>
      </View>

      {/* Bottom Action Bar: Reset + Save to History */}
      <View style={styles.bottomActionRow}>
        <TouchableOpacity
          onPress={handleResetStats}
          activeOpacity={0.8}
          style={[
            styles.resetBtn,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <ResetIcon size={15} color={colors.text} />
          <Text style={[styles.resetBtnText, { color: colors.text }]}>
            Reset
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleSaveReading}
          disabled={!reading}
          activeOpacity={0.85}
          style={[
            styles.saveBtn,
            {
              backgroundColor: reading
                ? colors.primary
                : colors.surfaceElevated,
            },
          ]}
        >
          <SaveIcon
            size={15}
            color={reading ? colors.onPrimary : colors.textMuted}
          />
          <Text
            style={[
              styles.saveBtnText,
              { color: reading ? colors.onPrimary : colors.textMuted },
            ]}
          >
            Save to History
          </Text>
        </TouchableOpacity>
      </View>

      {/* SPL Settings Slide-Up Sheet */}
      <SlideUpSheet
        visible={sheetOpen}
        title="SPL Settings"
        subtitle="WEIGHTING, BALLISTICS & CALIBRATION"
        onClose={() => setSheetOpen(false)}
        scrollEnabled={!isSlidingOffset}
        footer={
          <TouchableOpacity
            onPress={() => setSheetOpen(false)}
            activeOpacity={0.85}
            style={[styles.applyBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.applyBtnText, { color: colors.onPrimary }]}>
              Apply Settings
            </Text>
          </TouchableOpacity>
        }
      >
        <Text style={[styles.sheetLabel, { color: colors.textMuted }]}>
          FREQUENCY WEIGHTING
        </Text>
        <SegmentedControl<WeightingMode>
          value={settings.weighting}
          onChange={weighting => {
            processorRef.current.resetStats();
            setSettings(p => ({ ...p, weighting }));
          }}
          options={[
            { value: 'A', label: 'DBA' },
            { value: 'C', label: 'DBC' },
            { value: 'Z', label: 'DBZ (FLAT)' },
          ]}
        />

        <Text style={[styles.sheetLabel, { color: colors.textMuted }]}>
          RESPONSE SPEED
        </Text>
        <SegmentedControl<SplResponseMode>
          value={settings.response}
          onChange={response => setSettings(p => ({ ...p, response }))}
          options={[
            { value: 'fast', label: 'FAST' },
            { value: 'slow', label: 'SLOW' },
            { value: 'impulse', label: 'IMPULSE' },
          ]}
        />

        {/* Peak Hold Indicator Switch */}
        <View
          style={[
            styles.switchCard,
            {
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.flexOne}>
            <Text style={[styles.switchTitle, { color: colors.text }]}>
              Peak Hold Indicator
            </Text>
            <Text style={[styles.switchSub, { color: colors.textMuted }]}>
              Latch highest measured SPL until reset
            </Text>
          </View>
          <Switch
            value={settings.peakHoldEnabled}
            onValueChange={peakHoldEnabled =>
              setSettings(p => ({ ...p, peakHoldEnabled }))
            }
            trackColor={{
              false: colors.surface,
              true: colors.primary,
            }}
            thumbColor={colors.onPrimary}
          />
        </View>

        {/* Calibration Offset (-30.0 dB to +30.0 dB + -0.1 / +0.1 Fine-Step Buttons) */}
        <View style={styles.calHeaderRow}>
          <View style={styles.calTitleCluster}>
            <Text
              style={[
                styles.sheetLabel,
                { color: colors.textMuted, marginTop: 0, marginBottom: 0 },
              ]}
            >
              CALIBRATION OFFSET
            </Text>
            <View
              style={[
                styles.micChip,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[styles.micChipText, { color: colors.textSecondary }]}
                numberOfLines={1}
              >
                {routeInfo?.selectedInputName ?? 'Internal Mic'}
              </Text>
            </View>
          </View>

          <Text style={[styles.offsetBigVal, { color: colors.primary }]}>
            {offsetValue >= 0 ? `+${offsetValue.toFixed(1)}` : offsetValue.toFixed(1)}{' '}
            dB
          </Text>
        </View>

        <PrecisionSlider
          min={-SPL_OFFSET_LIMIT_DB}
          max={SPL_OFFSET_LIMIT_DB}
          step={0.1}
          value={sliderClampedVal}
          onChange={handleOffsetDragPreview}
          onChangeComplete={commitOffsetValue}
          onSlidingStateChange={setIsSlidingOffset}
          leftLabel="-45.0 dB"
          centerLabel="0.0 dB"
          rightLabel="+45.0 dB"
        />

        <View style={styles.fineStepRow}>
          <TouchableOpacity
            onPress={() => adjustOffsetBy(-0.1)}
            style={[
              styles.fineStepBtn,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <Text style={[styles.fineStepText, { color: colors.text }]}>
              -0.1 dB
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => commitOffsetValue(0)}
            style={[
              styles.fineStepBtn,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
              },
            ]}
          >
            <Text
              style={[styles.fineStepText, { color: colors.textSecondary }]}
            >
              0.0 dB
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => adjustOffsetBy(0.1)}
            style={[
              styles.fineStepBtn,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <Text style={[styles.fineStepText, { color: colors.text }]}>
              +0.1 dB
            </Text>
          </TouchableOpacity>
        </View>

        {/* Reference External SPL Calibrator Match */}
        <View style={styles.extCalRow}>
          <TextInput
            value={refSplInput}
            onChangeText={setRefSplInput}
            keyboardType="decimal-pad"
            placeholder="94.0"
            placeholderTextColor={colors.textMuted}
            style={[
              styles.extCalInput,
              {
                color: colors.text,
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
              },
            ]}
          />
          <TouchableOpacity
            onPress={handleMatchExternalMeter}
            style={[
              styles.extCalBtn,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <Text style={[styles.extCalBtnText, { color: colors.text }]}>
              Match Reference dB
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
  flexOne: {
    flex: 1,
  },
  btPadding: {
    paddingHorizontal: 16,
  },
  errorBox: {
    marginHorizontal: 16,
    marginTop: 6,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
  },
  topPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 8,
  },
  modeConfigPill: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  modeConfigText: {
    fontFamily: FONTS.bold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  levelBadge: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  levelBadgeText: {
    fontFamily: FONTS.bold,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  gaugeCenterContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedNoticeText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    marginTop: 4,
  },
  metricsGrid: {
    marginHorizontal: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  metricsRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  metricsRowNoBorder: {
    flexDirection: 'row',
  },
  metricCell: {
    flex: 1,
    paddingVertical: 14,
    paddingHorizontal: 12,
  },
  metricCellLeft: {
    paddingLeft: 4,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  metricLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  metricVal: {
    fontFamily: FONTS.bold,
    fontSize: 20,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  bottomActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  resetBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  resetBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 13.5,
  },
  saveBtn: {
    flex: 1.2,
    minHeight: 48,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  saveBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 13.5,
  },
  sheetLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
    marginTop: 14,
    marginBottom: 7,
  },
  switchCard: {
    minHeight: 58,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  switchTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 13.5,
  },
  switchSub: {
    fontFamily: FONTS.regular,
    fontSize: 11.5,
    marginTop: 1,
  },
  calHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
    marginBottom: 4,
    gap: 8,
  },
  calTitleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  micChip: {
    maxWidth: 130,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  micChipText: {
    fontFamily: FONTS.medium,
    fontSize: 10,
  },
  offsetBigVal: {
    fontFamily: FONTS.bold,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
  },
  fineStepRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  fineStepBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fineStepText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  extCalRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  extCalInput: {
    width: 84,
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    textAlign: 'center',
    fontFamily: FONTS.semiBold,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  extCalBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  extCalBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  applyBtn: {
    minHeight: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 14,
  },
});
