import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  LayoutChangeEvent,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { BluetoothNoticeBanner } from '../components/BluetoothNoticeBanner';
import { DropdownField } from '../components/DropdownField';
import { FrequencyResponseChart } from '../components/FrequencyResponseChart';
import { PrecisionSlider } from '../components/PrecisionSlider';
import { SegmentedControl } from '../components/SegmentedControl';
import { SlideUpSheet } from '../components/SlideUpSheet';
import { TopHeader } from '../components/TopHeader';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  EditPencilIcon,
  ResetIcon,
  SlidersIcon,
  SnapshotIcon,
  SnowflakeIcon,
} from '../components/VectorIcons';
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

const RTA_OWNER = 'rta';
const UI_FRAME_THROTTLE_MS = 55; // ~18 FPS React state push while DSP runs at full audio rate
const SINE_PRESETS_HZ = [40, 63, 125, 250, 500, 1000, 2500, 8000];

export const RtaScreen: React.FC = () => {
  const {
    colors,
    micPermissionGranted,
    requestMicPermission,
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
  const [sineSheetOpen, setSineSheetOpen] = useState(false);
  const [genExpanded, setGenExpanded] = useState(false);
  const [isSlidingVol, setIsSlidingVol] = useState(false);
  const [isFrozen, setIsFrozen] = useState(false);
  const [snapshotBands, setSnapshotBands] = useState<FrequencyCurvePoint[]>([]);
  const [frame, setFrame] = useState<RtaSpectrumFrame | null>(null);
  const [isUnprocessedCapture, setIsUnprocessedCapture] = useState<boolean | null>(
    null,
  );
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [sineInputText, setSineInputText] = useState('1000');
  const [chartHeight, setChartHeight] = useState(250);
  const [resumeEpoch, setResumeEpoch] = useState(0);

  const processorRef = useRef(new RtaRealtimeProcessor(8192));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const frozenRef = useRef(isFrozen);
  frozenRef.current = isFrozen;
  const calRef = useRef(activeMicCalibration);
  calRef.current = activeMicCalibration;
  const lastUiPushMsRef = useRef(0);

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
          prev.generatorType !== 'off'
            ? { ...prev, generatorType: 'off' }
            : prev,
        );
      }
      prevAppState = nextState;
    });
    return () => sub.remove();
  }, []);

  // Start / stop live microphone capture when tab is focused using owner token ('rta')
  useEffect(() => {
    if (!isFocused) {
      DSPAudioEngine.stopLiveCapture(RTA_OWNER);
      DSPAudioEngine.stopSignalGenerator(RTA_OWNER);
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
        const capInfo = await DSPAudioEngine.startLiveCapture(2048, RTA_OWNER);
        if (!active) {
          DSPAudioEngine.stopLiveCapture(RTA_OWNER);
          return;
        }
        setIsUnprocessedCapture(Boolean(capInfo?.isUnprocessed));

        frameSub = DSPAudioEngine.onAudioFrame(ev => {
          if (!active || frozenRef.current) return;
          const pcm = decodeBase64ToFloat32(ev.pcmBase64);
          const s = settingsRef.current;
          const cal = calRef.current;

          // Run DSP FFT & octave averaging at full native audio frame rate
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

          // Throttle React UI state updates to ~18 FPS (>= 55 ms)
          if (computed) {
            const nowMs = Date.now();
            if (nowMs - lastUiPushMsRef.current >= UI_FRAME_THROTTLE_MS) {
              lastUiPushMsRef.current = nowMs;
              setFrame(computed);
            }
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
          setCaptureError(
            err?.message ?? 'Failed to start real-time RTA stream.',
          );
        }
      }
    })();

    return () => {
      active = false;
      frameSub?.remove();
      errSub?.remove();
      DSPAudioEngine.stopLiveCapture(RTA_OWNER);
      DSPAudioEngine.stopSignalGenerator(RTA_OWNER);
    };
  }, [isFocused, micPermissionGranted, requestMicPermission, resumeEpoch]);

  const applyGenerator = useCallback(
    async (type: GeneratorSignalType, freqHz: number, vol: number) => {
      setSettings(prev => ({
        ...prev,
        generatorType: type,
        generatorSineHz: freqHz,
        generatorVolume: vol,
      }));
      if (type !== 'off') {
        setGenExpanded(true);
      }
      try {
        if (type === 'off') {
          await DSPAudioEngine.stopSignalGenerator(RTA_OWNER);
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
    setFrame(prev =>
      prev
        ? {
            ...prev,
            peakHold: prev.bands.map(b => ({ ...b })),
          }
        : prev,
    );
  };

  const formatPeakFreq = (hz: number) => {
    if (hz >= 1000) return `${(hz / 1000).toFixed(2)} kHz`;
    return `${hz.toFixed(1)} Hz`;
  };

  const modeSubline = useMemo(() => {
    const resStr =
      settings.octaveResolution === 'raw'
        ? 'FFT'
        : `${settings.octaveResolution} OCT`;
    const wtStr = `${settings.weighting}-WT`;
    const avgStr =
      settings.averaging === 'exponential'
        ? 'EXP'
        : settings.averaging === 'infinite'
        ? 'INF'
        : settings.averaging.toUpperCase();
    const targetMeta = TARGET_CURVE_OPTIONS.find(
      t => t.id === settings.targetOverlay,
    );
    const targetStr = targetMeta ? targetMeta.shortLabel.toUpperCase() : 'NO TARGET';
    const androidSrcStr =
      Platform.OS === 'android' && isUnprocessedCapture !== null
        ? ` · ${isUnprocessedCapture ? 'RAW' : 'VOICE-PROC'}`
        : '';
    return `${resStr} · ${wtStr} · ${avgStr} · ${targetStr}${androidSrcStr}`;
  }, [settings, isUnprocessedCapture]);

  const targetOverlayDropdownOptions = useMemo(
    () => [
      { value: 'off' as const, label: 'Off (No Target Overlay)' },
      ...TARGET_CURVE_OPTIONS.map(t => ({
        value: t.id as TargetCurveId | 'off',
        label: t.label,
        subtitle: t.description,
      })),
    ],
    [],
  );

  const onChartContainerLayout = (e: LayoutChangeEvent) => {
    const h = Math.floor(e.nativeEvent.layout.height);
    if (h >= 150 && Math.abs(h - chartHeight) > 4) {
      setChartHeight(h);
    }
  };

  const commitSineInput = () => {
    const n = Number(sineInputText);
    if (Number.isFinite(n) && n >= 20 && n <= 20000) {
      const rounded = Math.round(n);
      setSineInputText(String(rounded));
      applyGenerator(
        settings.generatorType,
        rounded,
        settings.generatorVolume,
      );
    } else {
      setSineInputText(String(settings.generatorSineHz));
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <TopHeader title="Real-Time Analyzer" />

      <View style={styles.btPadding}>
        <BluetoothNoticeBanner />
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

      {/* Top Telemetry Strip */}
      <View
        style={[
          styles.telemetryStrip,
          { borderBottomColor: colors.border },
        ]}
      >
        <View>
          <Text style={[styles.microLabel, { color: colors.textMuted }]}>
            PEAK FREQUENCY
          </Text>
          <Text style={[styles.peakFreqVal, { color: colors.text }]}>
            {frame ? formatPeakFreq(frame.peakFreqHz) : '-- Hz'}
          </Text>
        </View>

        <View style={styles.rightMetricCol}>
          <Text style={[styles.microLabel, { color: colors.textMuted }]}>
            PEAK LEVEL
          </Text>
          <Text style={[styles.peakLevelVal, { color: colors.accentBlue }]}>
            {frame ? `${frame.peakLevelDb.toFixed(1)} dB` : '-- dB'}
          </Text>
        </View>
      </View>

      {/* Active Mode Subline & Legend */}
      <View style={styles.sublineRow}>
        <Text
          style={[styles.modeSublineText, { color: colors.textMuted }]}
          numberOfLines={1}
        >
          {modeSubline}
        </Text>

        <View style={styles.inlineLegend}>
          <View style={styles.legendChip}>
            <View
              style={[
                styles.legendDash,
                { backgroundColor: colors.accentBlue },
              ]}
            />
            <Text style={[styles.legendText, { color: colors.accentBlue }]}>
              LIVE
            </Text>
          </View>
          {settings.targetOverlay !== 'off' ? (
            <View style={styles.legendChip}>
              <View
                style={[
                  styles.legendDash,
                  { backgroundColor: colors.emerald },
                ]}
              />
              <Text style={[styles.legendText, { color: colors.emerald }]}>
                TARGET
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Viewport-Locked Edge-to-Edge Spectrum Chart */}
      <View style={styles.chartFlexArea} onLayout={onChartContainerLayout}>
        <FrequencyResponseChart
          height={chartHeight}
          minDb={30}
          maxDb={100}
          borderless
          hideLegend
          rtaMode={{
            style: settings.displayStyle,
            liveBands: frame?.bands ?? [],
            peakFreqHz: frame?.peakFreqHz,
            peakHold:
              settings.peakHold !== 'off' ? frame?.peakHold : undefined,
            snapshot: snapshotBands.length > 0 ? snapshotBands : undefined,
            target: targetCurveOverlay,
          }}
          emptyMessage={
            captureError
              ? 'No real microphone stream active.'
              : 'Capturing real-time 8192-point FFT spectrum...'
          }
        />
      </View>

      {/* 4-Button Pill Toolbar (FREEZE, SNAP, CLEAR, SETTINGS) */}
      <View style={styles.toolbarRow}>
        <TouchableOpacity
          onPress={() => setIsFrozen(f => !f)}
          activeOpacity={0.8}
          style={[
            styles.toolPill,
            {
              backgroundColor: isFrozen ? colors.primary : colors.surface,
              borderColor: isFrozen ? colors.primary : colors.borderStrong,
            },
          ]}
        >
          <SnowflakeIcon
            size={13}
            color={isFrozen ? colors.onPrimary : colors.textSecondary}
          />
          <Text
            style={[
              styles.toolPillText,
              { color: isFrozen ? colors.onPrimary : colors.text },
            ]}
          >
            FREEZE
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleSnapshotToggle}
          activeOpacity={0.8}
          style={[
            styles.toolPill,
            {
              backgroundColor:
                snapshotBands.length > 0
                  ? colors.accentBlueMuted
                  : colors.surface,
              borderColor:
                snapshotBands.length > 0
                  ? colors.accentBlue
                  : colors.borderStrong,
            },
          ]}
        >
          <SnapshotIcon
            size={13}
            color={
              snapshotBands.length > 0
                ? colors.accentBlue
                : colors.textSecondary
            }
          />
          <Text
            style={[
              styles.toolPillText,
              {
                color:
                  snapshotBands.length > 0 ? colors.accentBlue : colors.text,
              },
            ]}
          >
            SNAP
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleClearPeak}
          activeOpacity={0.8}
          style={[
            styles.toolPill,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <ResetIcon size={13} color={colors.textSecondary} />
          <Text style={[styles.toolPillText, { color: colors.text }]}>
            CLEAR
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setSheetOpen(true)}
          activeOpacity={0.8}
          style={[
            styles.toolPill,
            {
              backgroundColor: colors.surface,
              borderColor: colors.primary,
            },
          ]}
        >
          <SlidersIcon size={13} color={colors.primary} />
          <Text style={[styles.toolPillText, { color: colors.primary }]}>
            SETTINGS
          </Text>
        </TouchableOpacity>
      </View>

      {/* Compact Collapsible Test Signal Generator Footer */}
      <View
        style={[
          styles.generatorFooter,
          { borderTopColor: colors.border },
        ]}
      >
        <TouchableOpacity
          onPress={() => setGenExpanded(e => !e)}
          activeOpacity={0.8}
          style={styles.genCollapsedHeader}
        >
          <View style={styles.genHeaderLeft}>
            <Text style={[styles.microLabel, { color: colors.textMuted }]}>
              TEST SIGNAL GENERATOR
            </Text>
            <View
              style={[
                styles.genStatusPill,
                {
                  backgroundColor:
                    settings.generatorType !== 'off'
                      ? colors.primaryMuted
                      : colors.surface,
                  borderColor:
                    settings.generatorType !== 'off'
                      ? colors.primary
                      : colors.borderStrong,
                },
              ]}
            >
              <Text
                style={[
                  styles.genStatusText,
                  {
                    color:
                      settings.generatorType !== 'off'
                        ? colors.primary
                        : colors.textMuted,
                  },
                ]}
              >
                {settings.generatorType === 'off'
                  ? 'OFF'
                  : settings.generatorType === 'sine'
                  ? `${settings.generatorSineHz} HZ`
                  : settings.generatorType.toUpperCase()}
              </Text>
            </View>
          </View>

          {genExpanded ? (
            <ChevronUpIcon size={15} color={colors.textMuted} />
          ) : (
            <ChevronDownIcon size={15} color={colors.textMuted} />
          )}
        </TouchableOpacity>

        {genExpanded ? (
          <View style={styles.genExpandedBody}>
            <SegmentedControl<GeneratorSignalType>
              value={settings.generatorType}
              onChange={gType =>
                applyGenerator(
                  gType,
                  settings.generatorSineHz,
                  settings.generatorVolume,
                )
              }
              options={[
                { value: 'off', label: 'OFF' },
                { value: 'pink', label: 'PINK' },
                { value: 'white', label: 'WHITE' },
                { value: 'sine', label: 'SINE' },
              ]}
            />

            {settings.generatorType === 'sine' ? (
              <View style={styles.sineCompactRow}>
                <Text
                  style={[styles.microLabel, { color: colors.textMuted }]}
                >
                  SINE FREQUENCY
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setSineInputText(String(settings.generatorSineHz));
                    setSineSheetOpen(true);
                  }}
                  activeOpacity={0.8}
                  style={[
                    styles.sinePillBtn,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.borderStrong,
                    },
                  ]}
                >
                  <Text
                    style={[styles.sinePillText, { color: colors.primary }]}
                  >
                    {settings.generatorSineHz} Hz
                  </Text>
                  <EditPencilIcon size={12} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            ) : null}

            <View style={styles.volRowHeader}>
              <Text style={[styles.microLabel, { color: colors.textMuted }]}>
                OUTPUT LEVEL
              </Text>
              <Text style={[styles.volPctText, { color: colors.primary }]}>
                {Math.round(settings.generatorVolume * 100)}%
              </Text>
            </View>

            <PrecisionSlider
              min={0.05}
              max={1.0}
              step={0.05}
              value={settings.generatorVolume}
              onSlidingStateChange={setIsSlidingVol}
              onChange={vol =>
                applyGenerator(
                  settings.generatorType,
                  settings.generatorSineHz,
                  vol,
                )
              }
            />
          </View>
        ) : null}
      </View>

      {/* RTA Settings Slide-Up Sheet */}
      <SlideUpSheet
        visible={sheetOpen}
        title="RTA Settings"
        subtitle="SPECTRUM ANALYZER PARAMETERS"
        onClose={() => setSheetOpen(false)}
        scrollEnabled={!isSlidingVol}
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
        <Text style={[styles.sheetSectionLabel, { color: colors.textMuted }]}>
          RESOLUTION
        </Text>
        <SegmentedControl<OctaveResolution>
          value={settings.octaveResolution}
          onChange={octaveResolution =>
            setSettings(p => ({ ...p, octaveResolution }))
          }
          options={[
            { value: '1/3', label: '1/3' },
            { value: '1/6', label: '1/6' },
            { value: '1/12', label: '1/12' },
            { value: '1/24', label: '1/24' },
            { value: 'raw', label: 'FFT' },
          ]}
        />

        <Text style={[styles.sheetSectionLabel, { color: colors.textMuted }]}>
          WEIGHTING
        </Text>
        <SegmentedControl<WeightingMode>
          value={settings.weighting}
          onChange={weighting => setSettings(p => ({ ...p, weighting }))}
          options={[
            { value: 'Z', label: 'Z (FLAT)' },
            { value: 'A', label: 'A-WT' },
            { value: 'C', label: 'C-WT' },
          ]}
        />

        <Text style={[styles.sheetSectionLabel, { color: colors.textMuted }]}>
          AVERAGING
        </Text>
        <SegmentedControl<RtaAveragingMode>
          value={settings.averaging}
          onChange={averaging => setSettings(p => ({ ...p, averaging }))}
          options={[
            { value: 'fast', label: 'FAST' },
            { value: 'slow', label: 'SLOW' },
            { value: 'exponential', label: 'EXP' },
            { value: 'infinite', label: 'INF' },
          ]}
        />

        {/* Separate Full-Width Row for PEAK HOLD + Clear Action */}
        <View style={styles.sheetRowHeader}>
          <Text
            style={[
              styles.sheetSectionLabel,
              { color: colors.textMuted, marginTop: 0, marginBottom: 0 },
            ]}
          >
            PEAK HOLD
          </Text>
          <TouchableOpacity
            onPress={handleClearPeak}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.clearInlineBtn}
          >
            <ResetIcon size={12} color={colors.primary} />
            <Text style={[styles.clearInlineText, { color: colors.primary }]}>
              CLEAR PEAKS
            </Text>
          </TouchableOpacity>
        </View>
        <SegmentedControl<RtaPeakHoldMode>
          value={settings.peakHold}
          onChange={peakHold => setSettings(p => ({ ...p, peakHold }))}
          options={[
            { value: 'off', label: 'OFF' },
            { value: 'timed', label: '3S' },
            { value: 'infinite', label: 'INF' },
          ]}
        />

        {/* Separate Full-Width Row for DISPLAY STYLE */}
        <Text style={[styles.sheetSectionLabel, { color: colors.textMuted }]}>
          DISPLAY STYLE
        </Text>
        <SegmentedControl<RtaDisplayStyle>
          value={settings.displayStyle}
          onChange={displayStyle =>
            setSettings(p => ({ ...p, displayStyle }))
          }
          options={[
            { value: 'bars', label: 'BARS' },
            { value: 'line', label: 'LINE' },
            { value: 'area', label: 'FILL' },
          ]}
        />

        <Text style={[styles.sheetSectionLabel, { color: colors.textMuted }]}>
          TARGET CURVE OVERLAY
        </Text>
        <DropdownField<TargetCurveId | 'off'>
          value={settings.targetOverlay}
          options={targetOverlayDropdownOptions}
          onSelect={targetOverlay =>
            setSettings(p => ({ ...p, targetOverlay }))
          }
          modalTitle="RTA Target Curve Overlay"
        />
      </SlideUpSheet>

      {/* Sine Frequency Picker Slide-Up Sheet (keeps chart uncrushed on 6.1" screens) */}
      <SlideUpSheet
        visible={sineSheetOpen}
        title="Sine Generator Frequency"
        subtitle="20 HZ – 20,000 HZ PURE TONE"
        onClose={() => setSineSheetOpen(false)}
        footer={
          <TouchableOpacity
            onPress={() => {
              commitSineInput();
              setSineSheetOpen(false);
            }}
            activeOpacity={0.85}
            style={[styles.applyBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.applyBtnText, { color: colors.onPrimary }]}>
              Apply Frequency
            </Text>
          </TouchableOpacity>
        }
      >
        <View style={styles.sineInputRow}>
          <Text style={[styles.microLabel, { color: colors.textMuted }]}>
            CUSTOM FREQUENCY (HZ)
          </Text>
          <TextInput
            value={sineInputText}
            onChangeText={setSineInputText}
            onSubmitEditing={() => {
              commitSineInput();
              setSineSheetOpen(false);
            }}
            keyboardType="numeric"
            style={[
              styles.sineInput,
              {
                color: colors.text,
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.borderStrong,
              },
            ]}
          />
        </View>

        <Text
          style={[
            styles.sheetSectionLabel,
            { color: colors.textMuted, marginTop: 10 },
          ]}
        >
          QUICK PRESETS
        </Text>
        <View style={styles.sinePresetsRow}>
          {SINE_PRESETS_HZ.map(hz => {
            const active = settings.generatorSineHz === hz;
            return (
              <TouchableOpacity
                key={`sp-${hz}`}
                onPress={() => {
                  setSineInputText(String(hz));
                  applyGenerator('sine', hz, settings.generatorVolume);
                  setSineSheetOpen(false);
                }}
                style={[
                  styles.sineChip,
                  {
                    backgroundColor: active
                      ? colors.primary
                      : colors.surfaceElevated,
                    borderColor: active ? colors.primary : colors.borderStrong,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sineChipText,
                    {
                      color: active ? colors.onPrimary : colors.text,
                    },
                  ]}
                >
                  {hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </SlideUpSheet>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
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
  telemetryStrip: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rightMetricCol: {
    alignItems: 'flex-end',
  },
  microLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  peakFreqVal: {
    fontFamily: FONTS.bold,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.8,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  peakLevelVal: {
    fontFamily: FONTS.bold,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.8,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  sublineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 8,
  },
  modeSublineText: {
    flex: 1,
    fontFamily: FONTS.semiBold,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  inlineLegend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  legendChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendDash: {
    width: 8,
    height: 2.5,
    borderRadius: 1.5,
  },
  legendText: {
    fontFamily: FONTS.bold,
    fontSize: 9.5,
    letterSpacing: 0.6,
  },
  chartFlexArea: {
    flex: 1,
    minHeight: 160,
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  toolPill: {
    flex: 1,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
  },
  toolPillText: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.6,
  },
  generatorFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  genCollapsedHeader: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  genHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  genStatusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
  },
  genStatusText: {
    fontFamily: FONTS.bold,
    fontSize: 9.5,
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  genExpandedBody: {
    paddingBottom: 6,
  },
  sineCompactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  sinePillBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  sinePillText: {
    fontFamily: FONTS.bold,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  sineInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sineInput: {
    width: 112,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    textAlign: 'center',
    fontFamily: FONTS.semiBold,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  sinePresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sineChip: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sineChipText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  volRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    marginBottom: -4,
  },
  volPctText: {
    fontFamily: FONTS.bold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  sheetSectionLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
    marginTop: 14,
    marginBottom: 7,
  },
  sheetRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 7,
  },
  clearInlineBtn: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 4,
  },
  clearInlineText: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.7,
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
