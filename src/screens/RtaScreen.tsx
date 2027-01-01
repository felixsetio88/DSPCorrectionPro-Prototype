import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { FrequencyResponseChart } from '../components/FrequencyResponseChart';
import { SlideUpSheet } from '../components/SlideUpSheet';
import { TopHeader } from '../components/TopHeader';
import { useApp } from '../context/AppContext';
import { decodeBase64ToFloat32 } from '../dsp/fft';
import { RtaRealtimeProcessor, RtaSpectrumFrame } from '../dsp/rtaProcessor';
import {
  buildTargetCurvePoints,
  TARGET_CURVE_OPTIONS,
} from '../dsp/targetCurves';
import { DSPAudioEngine } from '../native/DSPAudioEngine';
import { FONTS } from '../theme';
import {
  FrequencyCurvePoint,
  GeneratorSignalType,
  OctaveResolution,
  RtaAveragingMode,
  RtaDisplayStyle,
  RtaPeakHoldMode,
  RtaSettings,
  TargetCurveId,
  WeightingMode,
} from '../types';

const RTA_OWNER = 'rta-screen';
const SINE_PRESETS_HZ = [40, 63, 80, 125, 250, 500, 1000, 2500, 6300, 12000];

export const RtaScreen: React.FC = () => {
  const {
    colors,
    micPermissionGranted,
    requestMicPermission,
    routeInfo,
    activeMicCalibration,
    customTargetPoints,
  } = useApp();
  const isFocused = useIsFocused();

  const [settings, setSettings] = useState<RtaSettings>({
    octaveResolution: '1/6',
    weighting: 'Z',
    averaging: 'exponential',
    peakHold: 'timed',
    targetOverlay: 'harman',
    displayStyle: 'bars',
    generatorType: 'off',
    generatorSineHz: 1000,
    generatorVolume: 0.45,
  });

  const [sheetOpen, setSheetOpen] = useState(false);
  const [isFrozen, setIsFrozen] = useState(false);
  const [snapshotBands, setSnapshotBands] = useState<FrequencyCurvePoint[]>([]);
  const [frame, setFrame] = useState<RtaSpectrumFrame | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isUnprocessedStream, setIsUnprocessedStream] = useState<boolean>(true);
  const [sineInputText, setSineInputText] = useState('1000');
  const [resumeEpoch, setResumeEpoch] = useState(0);

  const processorRef = useRef(new RtaRealtimeProcessor(8192));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const frozenRef = useRef(isFrozen);
  frozenRef.current = isFrozen;
  const calRef = useRef(activeMicCalibration);
  calRef.current = activeMicCalibration;

  // Automatically recover capture when returning to foreground from background or phone call
  useEffect(() => {
    let prevAppState = AppState.currentState;
    const sub = AppState.addEventListener('change', nextState => {
      if (
        (prevAppState === 'background' || prevAppState === 'inactive') &&
        nextState === 'active'
      ) {
        setResumeEpoch(n => n + 1);
      } else if (nextState === 'background') {
        setSettings(prev =>
          prev.generatorType !== 'off' ? { ...prev, generatorType: 'off' } : prev,
        );
      }
      prevAppState = nextState;
    });
    return () => sub.remove();
  }, []);

  // Start / stop live microphone capture when tab is focused using owner token
  useEffect(() => {
    if (!isFocused) {
      DSPAudioEngine.releaseLiveCapture(RTA_OWNER);
      DSPAudioEngine.releaseSignalGenerator(RTA_OWNER);
      setSettings(prev =>
        prev.generatorType !== 'off' ? { ...prev, generatorType: 'off' } : prev,
      );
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
          'Microphone permission denied. Enable microphone access in OS Settings to run real-time RTA.',
        );
        return;
      }

      try {
        setCaptureError(null);
        const startInfo = await DSPAudioEngine.acquireLiveCapture(RTA_OWNER, 2048);
        if (!active) {
          DSPAudioEngine.releaseLiveCapture(RTA_OWNER);
          return;
        }
        setIsUnprocessedStream(startInfo.isUnprocessed);

        frameSub = DSPAudioEngine.onAudioFrame(ev => {
          if (!active || frozenRef.current) return;
          const pcm = decodeBase64ToFloat32(ev.pcmBase64);
          const s = settingsRef.current;
          const cal = calRef.current;

          const computed = processorRef.current.pushSamplesAndCompute(
            pcm,
            ev.sampleRate,
            ev.timestampMs,
            {
              resolution: s.octaveResolution,
              weighting: s.weighting,
              averaging: s.averaging,
              peakHold: s.peakHold,
              micCalPoints: cal?.points,
              splOffsetDb: cal?.splOffsetDb ?? 0,
            },
          );
          if (computed) {
            setFrame(computed);
          }
        });

        errSub = DSPAudioEngine.onAudioError(e => {
          if (active) {
            setCaptureError(e.message);
            setSettings(prev =>
              prev.generatorType !== 'off'
                ? { ...prev, generatorType: 'off' }
                : prev,
            );
          }
        });
      } catch (err: any) {
        if (active) {
          setCaptureError(err?.message ?? 'Failed to start real-time RTA stream.');
        }
      }
    })();

    return () => {
      active = false;
      frameSub?.remove();
      errSub?.remove();
      DSPAudioEngine.releaseLiveCapture(RTA_OWNER);
      DSPAudioEngine.releaseSignalGenerator(RTA_OWNER);
    };
  }, [isFocused, micPermissionGranted, requestMicPermission, resumeEpoch]);

  // Manage built-in test signal generator via serialized owner-scoped bridge (eliminates rapid-tap state desync)
  const applyGenerator = useCallback(
    async (
      type: GeneratorSignalType,
      freqHz: number,
      vol: number,
    ) => {
      setSettings(prev => ({
        ...prev,
        generatorType: type,
        generatorSineHz: freqHz,
        generatorVolume: vol,
      }));
      try {
        if (type === 'off') {
          await DSPAudioEngine.releaseSignalGenerator(RTA_OWNER);
        } else {
          await DSPAudioEngine.setOwnedSignalGenerator(RTA_OWNER, {
            type,
            frequencyHz: freqHz,
            volume: vol,
            channel: 'stereo',
          });
        }
      } catch (err: any) {
        setSettings(prev => ({ ...prev, generatorType: 'off' }));
        setCaptureError(err?.message ?? 'Signal generator error');
      }
    },
    [],
  );

  const targetCurveOverlay = useMemo(() => {
    if (!frame || settings.targetOverlay === 'off' || frame.bands.length < 2) {
      return undefined;
    }
    const freqs = frame.bands.map(b => b.freqHz);
    return buildTargetCurvePoints(
      settings.targetOverlay,
      freqs,
      frame.midrangeRefDb,
      customTargetPoints,
    );
  }, [frame, settings.targetOverlay, customTargetPoints]);

  const handleSnapshotToggle = () => {
    if (snapshotBands.length > 0) {
      setSnapshotBands([]);
    } else if (frame && frame.bands.length > 0) {
      setSnapshotBands(frame.bands.map(b => ({ ...b })));
    }
  };

  const handleClearPeak = () => {
    processorRef.current.clearPeakHold();
    processorRef.current.resetAveraging();
  };

  const formatPeakFreq = (hz: number) =>
    hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${Math.round(hz)} Hz`;

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <TopHeader
        title="Real-Time Analyzer"
        subtitle={
          routeInfo
            ? `${(routeInfo.sampleRate / 1000).toFixed(1)} kHz • ${settings.octaveResolution}`
            : undefined
        }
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

        {!isUnprocessedStream && !captureError ? (
          <View
            style={[
              styles.noticeBox,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.noticeText, { color: colors.textSecondary }]}>
              Device lacks Android UNPROCESSED mic path — using flat VOICE_RECOGNITION capture.
            </Text>
          </View>
        ) : null}

        {/* Readout Strip */}
        <View style={styles.metricsRow}>
          <View
            style={[
              styles.metricCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              Peak Band
            </Text>
            <Text style={[styles.metricVal, { color: colors.primary }]}>
              {frame ? formatPeakFreq(frame.peakFreqHz) : '-- Hz'}
            </Text>
          </View>

          <View
            style={[
              styles.metricCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              Peak Level
            </Text>
            <Text style={[styles.metricVal, { color: colors.text }]}>
              {frame
                ? `${frame.peakLevelDb.toFixed(1)} dB${
                    settings.weighting === 'Z' ? 'Z' : settings.weighting
                  }`
                : '-- dB'}
            </Text>
          </View>

          <View
            style={[
              styles.metricCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              Generator
            </Text>
            <Text
              style={[
                styles.metricVal,
                {
                  color:
                    settings.generatorType !== 'off'
                      ? colors.warning
                      : colors.textMuted,
                },
              ]}
            >
              {settings.generatorType === 'off'
                ? 'Off'
                : settings.generatorType === 'sine'
                ? `${settings.generatorSineHz} Hz`
                : settings.generatorType.toUpperCase()}
            </Text>
          </View>
        </View>

        {/* Live RTA Spectrum Graph */}
        <FrequencyResponseChart
          height={295}
          minDb={20}
          maxDb={105}
          rtaMode={{
            style: settings.displayStyle,
            liveBands: frame?.bands ?? [],
            peakHold:
              settings.peakHold !== 'off' ? frame?.peakHold : undefined,
            snapshot: snapshotBands.length > 0 ? snapshotBands : undefined,
            target: targetCurveOverlay,
          }}
          emptyMessage={
            captureError
              ? 'No real audio stream active.'
              : 'Capturing initial 8192-sample FFT window...'
          }
        />

        {/* Quick Toolbar */}
        <View style={styles.toolbarRow}>
          <TouchableOpacity
            onPress={() => setIsFrozen(f => !f)}
            style={[
              styles.toolBtn,
              {
                backgroundColor: isFrozen ? colors.warning : colors.surface,
                borderColor: isFrozen ? colors.warning : colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.toolBtnText,
                { color: isFrozen ? '#090D14' : colors.text },
              ]}
            >
              {isFrozen ? 'Unfreeze' : 'Freeze'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleSnapshotToggle}
            style={[
              styles.toolBtn,
              {
                backgroundColor:
                  snapshotBands.length > 0
                    ? colors.accentBlue
                    : colors.surface,
                borderColor:
                  snapshotBands.length > 0 ? colors.accentBlue : colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.toolBtnText,
                { color: snapshotBands.length > 0 ? '#061018' : colors.text },
              ]}
            >
              {snapshotBands.length > 0 ? 'Clear Snap' : 'Snapshot'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleClearPeak}
            style={[
              styles.toolBtn,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.toolBtnText, { color: colors.textSecondary }]}>
              Clear Peak
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setSheetOpen(true)}
            style={[
              styles.toolBtnPrimary,
              { backgroundColor: colors.primary },
            ]}
          >
            <Text style={styles.toolBtnPrimaryText}>Settings</Text>
          </TouchableOpacity>
        </View>

        {/* Compact Generator Quick Bar */}
        <View
          style={[
            styles.genCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.genHeader}>
            <Text style={[styles.genTitle, { color: colors.text }]}>
              Test Signal Generator
            </Text>
            <Text style={[styles.genVolLabel, { color: colors.textSecondary }]}>
              Vol {Math.round(settings.generatorVolume * 100)}%
            </Text>
          </View>
          <View style={styles.pillGroup}>
            {(['off', 'pink', 'white', 'sine'] as GeneratorSignalType[]).map(
              gType => {
                const active = settings.generatorType === gType;
                return (
                  <TouchableOpacity
                    key={gType}
                    onPress={() =>
                      applyGenerator(
                        gType,
                        settings.generatorSineHz,
                        settings.generatorVolume,
                      )
                    }
                    style={[
                      styles.choicePill,
                      {
                        backgroundColor: active
                          ? colors.primary
                          : colors.surfaceMuted,
                        borderColor: active ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.choiceText,
                        { color: active ? '#04120E' : colors.textSecondary },
                      ]}
                    >
                      {gType === 'off'
                        ? 'Off'
                        : gType === 'pink'
                        ? 'Pink'
                        : gType === 'white'
                        ? 'White'
                        : 'Sine'}
                    </Text>
                  </TouchableOpacity>
                );
              },
            )}
          </View>
        </View>
      </ScrollView>

      {/* Slide-Up RTA Settings & Generator Sheet */}
      <SlideUpSheet
        visible={sheetOpen}
        title="RTA & Signal Settings"
        onClose={() => setSheetOpen(false)}
      >
        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
          Octave Resolution
        </Text>
        <View style={styles.pillWrap}>
          {(['1/3', '1/6', '1/12', '1/24', 'raw'] as OctaveResolution[]).map(
            res => {
              const sel = settings.octaveResolution === res;
              return (
                <TouchableOpacity
                  key={res}
                  onPress={() =>
                    setSettings(p => ({ ...p, octaveResolution: res }))
                  }
                  style={[
                    styles.sheetPill,
                    {
                      backgroundColor: sel ? colors.primary : colors.surfaceMuted,
                      borderColor: sel ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.sheetPillText,
                      { color: sel ? '#04120E' : colors.text },
                    ]}
                  >
                    {res === 'raw' ? 'Raw FFT' : `${res} Oct`}
                  </Text>
                </TouchableOpacity>
              );
            },
          )}
        </View>

        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
          Frequency Weighting
        </Text>
        <View style={styles.pillWrap}>
          {(
            [
              { id: 'Z', label: 'Z (Flat)' },
              { id: 'A', label: 'A-Weight' },
              { id: 'C', label: 'C-Weight' },
            ] as Array<{ id: WeightingMode; label: string }>
          ).map(w => {
            const sel = settings.weighting === w.id;
            return (
              <TouchableOpacity
                key={w.id}
                onPress={() => setSettings(p => ({ ...p, weighting: w.id }))}
                style={[
                  styles.sheetPill,
                  {
                    backgroundColor: sel ? colors.primary : colors.surfaceMuted,
                    borderColor: sel ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sheetPillText,
                    { color: sel ? '#04120E' : colors.text },
                  ]}
                >
                  {w.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
          Averaging / Decay
        </Text>
        <View style={styles.pillWrap}>
          {(
            ['fast', 'slow', 'exponential', 'infinite'] as RtaAveragingMode[]
          ).map(avg => {
            const sel = settings.averaging === avg;
            return (
              <TouchableOpacity
                key={avg}
                onPress={() => {
                  processorRef.current.resetAveraging();
                  setSettings(p => ({ ...p, averaging: avg }));
                }}
                style={[
                  styles.sheetPill,
                  {
                    backgroundColor: sel ? colors.primary : colors.surfaceMuted,
                    borderColor: sel ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sheetPillText,
                    { color: sel ? '#04120E' : colors.text },
                  ]}
                >
                  {avg.charAt(0).toUpperCase() + avg.slice(1)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
          Peak Hold
        </Text>
        <View style={styles.pillWrap}>
          {(['off', 'timed', 'infinite'] as RtaPeakHoldMode[]).map(pk => {
            const sel = settings.peakHold === pk;
            return (
              <TouchableOpacity
                key={pk}
                onPress={() => setSettings(p => ({ ...p, peakHold: pk }))}
                style={[
                  styles.sheetPill,
                  {
                    backgroundColor: sel ? colors.primary : colors.surfaceMuted,
                    borderColor: sel ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sheetPillText,
                    { color: sel ? '#04120E' : colors.text },
                  ]}
                >
                  {pk === 'off'
                    ? 'Off'
                    : pk === 'timed'
                    ? 'Timed Decay'
                    : 'Infinite'}
                </Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            onPress={handleClearPeak}
            style={[
              styles.sheetPill,
              {
                backgroundColor: colors.surface,
                borderColor: colors.danger,
              },
            ]}
          >
            <Text style={[styles.sheetPillText, { color: colors.danger }]}>
              Clear
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
          Display Style
        </Text>
        <View style={styles.pillWrap}>
          {(
            [
              { id: 'bars', label: 'Bars' },
              { id: 'line', label: 'Line' },
              { id: 'area', label: 'Filled Area' },
            ] as Array<{ id: RtaDisplayStyle; label: string }>
          ).map(st => {
            const sel = settings.displayStyle === st.id;
            return (
              <TouchableOpacity
                key={st.id}
                onPress={() => setSettings(p => ({ ...p, displayStyle: st.id }))}
                style={[
                  styles.sheetPill,
                  {
                    backgroundColor: sel ? colors.primary : colors.surfaceMuted,
                    borderColor: sel ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sheetPillText,
                    { color: sel ? '#04120E' : colors.text },
                  ]}
                >
                  {st.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
          Target Curve Overlay
        </Text>
        <View style={styles.pillWrap}>
          <TouchableOpacity
            onPress={() => setSettings(p => ({ ...p, targetOverlay: 'off' }))}
            style={[
              styles.sheetPill,
              {
                backgroundColor:
                  settings.targetOverlay === 'off'
                    ? colors.primary
                    : colors.surfaceMuted,
                borderColor:
                  settings.targetOverlay === 'off'
                    ? colors.primary
                    : colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.sheetPillText,
                {
                  color:
                    settings.targetOverlay === 'off' ? '#04120E' : colors.text,
                },
              ]}
            >
              Off
            </Text>
          </TouchableOpacity>
          {TARGET_CURVE_OPTIONS.map(tc => {
            const sel = settings.targetOverlay === (tc.id as TargetCurveId);
            return (
              <TouchableOpacity
                key={tc.id}
                onPress={() =>
                  setSettings(p => ({ ...p, targetOverlay: tc.id }))
                }
                style={[
                  styles.sheetPill,
                  {
                    backgroundColor: sel ? colors.primary : colors.surfaceMuted,
                    borderColor: sel ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sheetPillText,
                    { color: sel ? '#04120E' : colors.text },
                  ]}
                >
                  {tc.shortLabel}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
          Signal Generator & Volume ({Math.round(settings.generatorVolume * 100)}%)
        </Text>
        <View style={styles.pillWrap}>
          {[0.15, 0.3, 0.45, 0.65, 0.85, 1.0].map(v => {
            const sel = Math.abs(settings.generatorVolume - v) < 0.04;
            return (
              <TouchableOpacity
                key={`vol-${v}`}
                onPress={() =>
                  applyGenerator(
                    settings.generatorType,
                    settings.generatorSineHz,
                    v,
                  )
                }
                style={[
                  styles.sheetPill,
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
                    styles.sheetPillText,
                    { color: sel ? '#041218' : colors.text },
                  ]}
                >
                  {Math.round(v * 100)}%
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
          Sine Wave Frequency (Hz)
        </Text>
        <View style={styles.sineInputRow}>
          <TextInput
            value={sineInputText}
            onChangeText={setSineInputText}
            keyboardType="numeric"
            placeholder="20 - 20000"
            placeholderTextColor={colors.textMuted}
            style={[
              styles.sineInput,
              {
                color: colors.text,
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.border,
              },
            ]}
          />
          <TouchableOpacity
            onPress={() => {
              const parsed = Math.max(
                20,
                Math.min(20000, Number(sineInputText) || 1000),
              );
              setSineInputText(String(parsed));
              applyGenerator(
                settings.generatorType === 'off' ? 'sine' : settings.generatorType,
                parsed,
                settings.generatorVolume,
              );
            }}
            style={[styles.applyBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.applyBtnText}>Play Hz</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.pillWrap}>
          {SINE_PRESETS_HZ.map(hz => (
            <TouchableOpacity
              key={`sine-${hz}`}
              onPress={() => {
                setSineInputText(String(hz));
                applyGenerator('sine', hz, settings.generatorVolume);
              }}
              style={[
                styles.sheetPill,
                {
                  backgroundColor:
                    settings.generatorType === 'sine' &&
                    settings.generatorSineHz === hz
                      ? colors.warning
                      : colors.surfaceMuted,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.sheetPillText,
                  {
                    color:
                      settings.generatorType === 'sine' &&
                      settings.generatorSineHz === hz
                        ? '#090D14'
                        : colors.textSecondary,
                  },
                ]}
              >
                {hz >= 1000 ? `${hz / 1000}k` : `${hz}`}
              </Text>
            </TouchableOpacity>
          ))}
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
  noticeBox: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  noticeText: {
    fontFamily: FONTS.regular,
    fontSize: 11,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  metricCard: {
    flex: 1,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  metricLabel: {
    fontFamily: FONTS.medium,
    fontSize: 10.5,
  },
  metricVal: {
    fontFamily: FONTS.bold,
    fontSize: 13.5,
    marginTop: 2,
  },
  toolbarRow: {
    flexDirection: 'row',
    gap: 8,
  },
  toolBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  toolBtnPrimary: {
    flex: 1.1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolBtnPrimaryText: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    color: '#04120E',
  },
  genCard: {
    borderRadius: 15,
    borderWidth: 1,
    padding: 12,
  },
  genHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  genTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 13,
  },
  genVolLabel: {
    fontFamily: FONTS.medium,
    fontSize: 12,
  },
  pillGroup: {
    flexDirection: 'row',
    gap: 8,
  },
  choicePill: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 7,
    alignItems: 'center',
  },
  choiceText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
  sectionHeading: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    marginTop: 12,
    marginBottom: 6,
  },
  pillWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sheetPill: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  sheetPillText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
  },
  sineInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  sineInput: {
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
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  applyBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 12.5,
    color: '#04120E',
  },
});
