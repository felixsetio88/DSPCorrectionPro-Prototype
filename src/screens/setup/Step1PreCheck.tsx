import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { DropdownField } from '../../components/DropdownField';
import { PrecisionSlider } from '../../components/PrecisionSlider';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SlideUpSheet } from '../../components/SlideUpSheet';
import { TargetCurvePreview } from '../../components/TargetCurvePreview';
import {
  CheckCircleIcon,
  EditPencilIcon,
  RefreshIcon,
} from '../../components/VectorIcons';
import { useApp } from '../../context/AppContext';
import {
  DEFAULT_CUSTOM_TARGET_POINTS,
  TARGET_CURVE_OPTIONS,
} from '../../dsp/targetCurves';
import { FONTS } from '../../theme';
import {
  CustomTargetPoint,
  EqPresetId,
  TargetCurveId,
} from '../../types';
import {
  HairlineDivider,
  SetupStickyFooter,
  TactileCheckboxRow,
} from './SetupSharedUI';
import { formatCompactHz } from './types';

interface Step1PreCheckProps {
  hasSubwoofer: boolean;
  onChangeHasSubwoofer: (val: boolean) => void;
  targetCurveId: TargetCurveId;
  onChangeTargetCurve: (id: TargetCurveId) => void;
  eqPresetId: EqPresetId;
  eqFreqsHz: number[];
  onChangeEqPreset: (preset: EqPresetId) => void;
  onApplyCustomEqFreqs: (freqs: number[]) => void;
  confirmedFlatDsp: boolean;
  onToggleConfirmedFlatDsp: () => void;
  onContinue: () => void;
}

const EQ_PRESET_OPTIONS: Array<{ value: EqPresetId; label: string }> = [
  { value: '8', label: '8-Band Graphic EQ' },
  { value: '10', label: '10-Band Graphic EQ' },
  { value: '13', label: '13-Band Graphic EQ' },
  { value: '15', label: '15-Band Graphic EQ' },
  { value: '31', label: '31-Band Graphic EQ' },
  { value: 'custom', label: 'Custom Band Centers' },
];

export const Step1PreCheck: React.FC<Step1PreCheckProps> = ({
  hasSubwoofer,
  onChangeHasSubwoofer,
  targetCurveId,
  onChangeTargetCurve,
  eqPresetId,
  eqFreqsHz,
  onChangeEqPreset,
  onApplyCustomEqFreqs,
  confirmedFlatDsp,
  onToggleConfirmedFlatDsp,
  onContinue,
}) => {
  const {
    colors,
    routeInfo,
    routeError,
    refreshAudioRoutes,
    selectMicrophone,
    activeMicCalibration,
    importCalibrationForActiveMic,
    clearCalibrationFileForActiveMic,
    customTargetPoints,
    updateCustomTargetPoints,
  } = useApp();

  const scrollRef = useRef<ScrollView | null>(null);
  const [calMessage, setCalMessage] = useState<string | null>(null);
  const [editHzSheetOpen, setEditHzSheetOpen] = useState(false);
  const [hzEditorText, setHzEditorText] = useState('');
  const [customCurveSheetOpen, setCustomCurveSheetOpen] = useState(false);
  const [isSlidingCurve, setIsSlidingCurve] = useState(false);
  const [draftCustomPoints, setDraftCustomPoints] =
    useState<CustomTargetPoint[]>(customTargetPoints);
  const draftCustomPointsRef = useRef<CustomTargetPoint[]>(customTargetPoints);
  draftCustomPointsRef.current = draftCustomPoints;

  useEffect(() => {
    setDraftCustomPoints(customTargetPoints);
  }, [customTargetPoints]);

  const micOptions = useMemo(() => {
    const inputs = routeInfo?.inputs ?? [];
    if (inputs.length === 0) {
      return [
        {
          value: 'default',
          label: routeInfo?.selectedInputName ?? 'Internal Microphone',
          subtitle: 'Default hardware input',
        },
      ];
    }
    return inputs.map(inp => {
      const catLabel =
        inp.category === 'usb'
          ? 'USB Audio'
          : inp.category === 'wired'
          ? 'Wired Aux'
          : inp.category === 'bluetooth'
          ? 'Bluetooth'
          : 'Internal';
      return {
        value: inp.id,
        label: inp.name.includes('(') ? inp.name : `${inp.name} (${catLabel})`,
        subtitle:
          inp.category === 'bluetooth'
            ? 'Bluetooth active — wired AUX/USB recommended for timing'
            : undefined,
      };
    });
  }, [routeInfo]);

  const selectedMicId =
    routeInfo?.selectedInputId ?? micOptions[0]?.value ?? 'default';

  const targetDropdownOptions = useMemo(
    () =>
      TARGET_CURVE_OPTIONS.map(t => ({
        value: t.id,
        label: t.label,
        subtitle: t.description,
      })),
    [],
  );

  const openEditHzSheet = () => {
    setHzEditorText(eqFreqsHz.join(', '));
    setEditHzSheetOpen(true);
  };

  const applyEditedFrequencies = () => {
    const parsed = hzEditorText
      .split(/[\s,;]+/)
      .map(tok => Number(tok.trim()))
      .filter(n => Number.isFinite(n) && n >= 16 && n <= 20000);

    const uniqueSorted = Array.from(new Set(parsed)).sort((a, b) => a - b);
    if (uniqueSorted.length < 3 || uniqueSorted.length > 36) {
      Alert.alert(
        'Invalid Band List',
        'Enter between 3 and 36 valid center frequencies between 16 Hz and 20,000 Hz.',
      );
      return;
    }
    onApplyCustomEqFreqs(uniqueSorted);
    setEditHzSheetOpen(false);
  };

  const handleLoadCal = async () => {
    const res = await importCalibrationForActiveMic();
    if (res.message !== 'Cancelled') {
      setCalMessage(res.message);
    }
  };

  const handleCustomPointDrag = (idx: number, nextDb: number) => {
    setDraftCustomPoints(prev => {
      const next = prev.map((pt, i) => (i === idx ? { ...pt, db: nextDb } : pt));
      draftCustomPointsRef.current = next;
      return next;
    });
  };

  const handleCustomPointCommit = (idx: number, finalDb: number) => {
    const next = draftCustomPointsRef.current.map((pt, i) =>
      i === idx ? { ...pt, db: finalDb } : pt,
    );
    draftCustomPointsRef.current = next;
    setDraftCustomPoints(next);
    updateCustomTargetPoints(next);
  };

  return (
    <View style={styles.flexOne}>
      <ScrollView
        ref={scrollRef}
        style={styles.flexOne}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* 1. Subwoofer Installed */}
        <View style={styles.subToggleRow}>
          <View style={styles.subTextCol}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>
              Subwoofer Installed
            </Text>
            <Text style={[styles.rowSubtext, { color: colors.textMuted }]}>
              Enables LPF & phase alignment
            </Text>
          </View>
          <SegmentedControl<'yes' | 'no'>
            compact
            value={hasSubwoofer ? 'yes' : 'no'}
            onChange={v => onChangeHasSubwoofer(v === 'yes')}
            options={[
              { value: 'yes', label: 'YES' },
              { value: 'no', label: 'NO' },
            ]}
          />
        </View>

        <HairlineDivider spacing={14} />

        {/* 2. Microphone & Calibration */}
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.microHeader, { color: colors.textMuted }]}>
            MICROPHONE & CALIBRATION
          </Text>
          <TouchableOpacity
            onPress={refreshAudioRoutes}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.headerActionBtn}
          >
            <RefreshIcon size={13} color={colors.primary} />
            <Text style={[styles.headerActionText, { color: colors.primary }]}>
              REFRESH
            </Text>
          </TouchableOpacity>
        </View>

        <DropdownField
          value={selectedMicId}
          options={micOptions}
          onSelect={id => selectMicrophone(id)}
          modalTitle="Select Measurement Microphone"
        />

        <View
          style={[
            styles.calFileRow,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <View style={styles.calLeft}>
            <CheckCircleIcon
              size={15}
              color={
                activeMicCalibration?.calFileName
                  ? colors.emerald
                  : colors.textMuted
              }
            />
            <Text
              style={[
                styles.calFileText,
                {
                  color: activeMicCalibration?.calFileName
                    ? colors.text
                    : colors.textMuted,
                },
              ]}
              numberOfLines={1}
            >
              {activeMicCalibration?.calFileName ?? 'No calibration file'}
            </Text>
          </View>

          <View style={styles.calActions}>
            <TouchableOpacity onPress={handleLoadCal} style={styles.calBtnHit}>
              <Text style={[styles.calLoadLabel, { color: colors.text }]}>
                LOAD
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={async () => {
                await clearCalibrationFileForActiveMic();
                setCalMessage(null);
              }}
              disabled={!activeMicCalibration?.calFileName}
              style={styles.calBtnHit}
            >
              <Text
                style={[
                  styles.calClearLabel,
                  {
                    color: activeMicCalibration?.calFileName
                      ? colors.textMuted
                      : colors.borderStrong,
                  },
                ]}
              >
                CLEAR
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {calMessage ? (
          <Text style={[styles.calFeedback, { color: colors.emerald }]}>
            {calMessage}
          </Text>
        ) : null}
        {routeError ? (
          <Text style={[styles.calFeedback, { color: colors.danger }]}>
            {routeError}
          </Text>
        ) : null}

        <HairlineDivider spacing={14} />

        {/* 3. Target Curve + Live TargetCurvePreview */}
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.microHeader, { color: colors.textMuted }]}>
            TARGET CURVE
          </Text>
        </View>

        <DropdownField<TargetCurveId>
          value={targetCurveId}
          options={targetDropdownOptions}
          onSelect={id => onChangeTargetCurve(id)}
          modalTitle="Select Target House Curve"
        />

        <TargetCurvePreview
          targetCurveId={targetCurveId}
          customPoints={customTargetPoints}
          onEditCustom={() => setCustomCurveSheetOpen(true)}
        />

        <HairlineDivider spacing={14} />

        {/* 4. Head Unit EQ + Center Frequencies + EDIT HZ */}
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.microHeader, { color: colors.textMuted }]}>
            HEAD UNIT EQ
          </Text>
          <TouchableOpacity
            onPress={openEditHzSheet}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.headerActionBtn}
          >
            <EditPencilIcon size={12} color={colors.primary} />
            <Text style={[styles.headerActionText, { color: colors.primary }]}>
              EDIT HZ
            </Text>
          </TouchableOpacity>
        </View>

        <DropdownField<EqPresetId>
          value={eqPresetId}
          options={EQ_PRESET_OPTIONS}
          onSelect={preset => onChangeEqPreset(preset)}
          modalTitle="Head Unit EQ Band Count"
        />

        <View style={styles.freqPillGrid}>
          {eqFreqsHz.map(hz => (
            <View
              key={`hz-${hz}`}
              style={[
                styles.freqPill,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.freqPillText, { color: colors.text }]}>
                {formatCompactHz(hz)}
              </Text>
            </View>
          ))}
        </View>

        <HairlineDivider spacing={14} />

        {/* 5. Flat DSP Confirmation (Positioned directly above Continue) */}
        <TactileCheckboxRow
          checked={confirmedFlatDsp}
          onToggle={onToggleConfirmedFlatDsp}
          label="Head unit Time Alignment and EQ are set to Flat (0)"
        />
      </ScrollView>

      {!confirmedFlatDsp ? (
        <TouchableOpacity
          onPress={() => scrollRef.current?.scrollToEnd({ animated: true })}
          activeOpacity={0.75}
          style={[
            styles.confirmHintBar,
            { backgroundColor: colors.bg, borderTopColor: colors.border },
          ]}
        >
          <Text style={[styles.confirmHintText, { color: colors.textMuted }]}>
            Confirm head unit Time Alignment & EQ are set to Flat (0) above to
            continue.
          </Text>
        </TouchableOpacity>
      ) : null}

      <SetupStickyFooter
        onPrimary={onContinue}
        primaryLabel="Continue"
        primaryDisabled={!confirmedFlatDsp}
        primaryIcon="arrow"
      />

      {/* EDIT HZ Slide-Up Sheet */}
      <SlideUpSheet
        visible={editHzSheetOpen}
        title="Edit EQ Center Frequencies"
        subtitle="COMMA OR SPACE SEPARATED HZ VALUES"
        onClose={() => setEditHzSheetOpen(false)}
        footer={
          <TouchableOpacity
            onPress={applyEditedFrequencies}
            activeOpacity={0.85}
            style={[styles.sheetApplyBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.sheetApplyText, { color: colors.onPrimary }]}>
              Apply Frequencies
            </Text>
          </TouchableOpacity>
        }
      >
        <Text style={[styles.sheetHelp, { color: colors.textSecondary }]}>
          Customize center frequencies (16 Hz – 20,000 Hz) to match your head
          unit or external DSP bands:
        </Text>
        <TextInput
          value={hzEditorText}
          onChangeText={setHzEditorText}
          multiline
          placeholder="e.g. 50, 80, 125, 200, 315, 500, 800, 1250, 2000, 3150, 5000, 8000, 12500"
          placeholderTextColor={colors.textMuted}
          style={[
            styles.hzInput,
            {
              color: colors.text,
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.borderStrong,
            },
          ]}
        />
      </SlideUpSheet>

      {/* Custom Target Curve Editor Sheet */}
      <SlideUpSheet
        visible={customCurveSheetOpen}
        title="Custom Target Curve"
        subtitle="10-OCTAVE RELATIVE TARGET PROFILE (-12 TO +12 DB)"
        onClose={() => setCustomCurveSheetOpen(false)}
        scrollEnabled={!isSlidingCurve}
        footer={
          <View style={styles.customFooterRow}>
            <TouchableOpacity
              onPress={() => {
                setDraftCustomPoints(DEFAULT_CUSTOM_TARGET_POINTS);
                updateCustomTargetPoints(DEFAULT_CUSTOM_TARGET_POINTS);
              }}
              style={[
                styles.resetCurveBtn,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.borderStrong,
                },
              ]}
            >
              <Text style={[styles.resetCurveText, { color: colors.text }]}>
                Reset
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setCustomCurveSheetOpen(false)}
              style={[
                styles.sheetApplyBtn,
                { flex: 1, backgroundColor: colors.primary },
              ]}
            >
              <Text
                style={[styles.sheetApplyText, { color: colors.onPrimary }]}
              >
                Done
              </Text>
            </TouchableOpacity>
          </View>
        }
      >
        {draftCustomPoints.map((pt: CustomTargetPoint, idx: number) => (
          <View key={`cust-${pt.freqHz}`} style={styles.customBandRow}>
            <View style={styles.customBandHeader}>
              <Text style={[styles.customBandFreq, { color: colors.text }]}>
                {formatCompactHz(pt.freqHz)} Hz
              </Text>
              <Text
                style={[
                  styles.customBandVal,
                  {
                    color:
                      pt.db > 0.05
                        ? colors.emerald
                        : pt.db < -0.05
                        ? colors.danger
                        : colors.textMuted,
                  },
                ]}
              >
                {pt.db > 0 ? `+${pt.db.toFixed(1)}` : pt.db.toFixed(1)} dB
              </Text>
            </View>
            <PrecisionSlider
              min={-12}
              max={12}
              step={0.5}
              value={pt.db}
              onChange={val => handleCustomPointDrag(idx, val)}
              onChangeComplete={val => handleCustomPointCommit(idx, val)}
              onSlidingStateChange={setIsSlidingCurve}
            />
          </View>
        ))}
      </SlideUpSheet>
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 20,
  },
  subToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  subTextCol: {
    flex: 1,
  },
  rowTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 14.5,
  },
  rowSubtext: {
    fontFamily: FONTS.regular,
    fontSize: 11.5,
    marginTop: 1,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  microHeader: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  headerActionBtn: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 4,
  },
  headerActionText: {
    fontFamily: FONTS.bold,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  calFileRow: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  calLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  calFileText: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 12,
  },
  calActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  calBtnHit: {
    minHeight: 40,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calLoadLabel: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  calClearLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  calFeedback: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    marginTop: 5,
  },
  freqPillGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    marginTop: 10,
  },
  freqPill: {
    width: '18.2%',
    minWidth: 56,
    minHeight: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  freqPillText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  sheetHelp: {
    fontFamily: FONTS.regular,
    fontSize: 12.5,
    lineHeight: 18,
    marginBottom: 10,
  },
  hzInput: {
    minHeight: 90,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    fontFamily: FONTS.medium,
    fontSize: 13.5,
    textAlignVertical: 'top',
  },
  sheetApplyBtn: {
    minHeight: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  sheetApplyText: {
    fontFamily: FONTS.bold,
    fontSize: 14,
  },
  customFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  resetCurveBtn: {
    minHeight: 48,
    paddingHorizontal: 20,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetCurveText: {
    fontFamily: FONTS.semiBold,
    fontSize: 13.5,
  },
  customBandRow: {
    marginBottom: 6,
  },
  customBandHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: -4,
  },
  customBandFreq: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  customBandVal: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  confirmHintBar: {
    paddingHorizontal: 16,
    paddingTop: 7,
    paddingBottom: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  confirmHintText: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    textAlign: 'center',
  },
});
