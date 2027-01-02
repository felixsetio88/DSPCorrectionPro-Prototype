import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SegmentedControl } from '../../components/SegmentedControl';
import { WaveformIcon } from '../../components/VectorIcons';
import { useApp } from '../../context/AppContext';
import { FONTS } from '../../theme';
import {
  ChannelTimingMeasurement,
  SpeakerChannelId,
} from '../../types';
import { HairlineDivider, SetupStickyFooter } from './SetupSharedUI';

interface ManualDistanceViewProps {
  manualInputs: Record<SpeakerChannelId, string>;
  onChangeManualInput: (ch: SpeakerChannelId, val: string) => void;
  rearEnabled: boolean;
  onToggleRearEnabled: (enabled: boolean) => void;
  hasSubwoofer: boolean;
  computedChannels: Partial<Record<SpeakerChannelId, ChannelTimingMeasurement>>;
  isComplete: boolean;
  onSwitchToAcoustic: () => void;
  onBack: () => void;
  onJumpToCabinReview: () => void;
}

export const ManualDistanceView: React.FC<ManualDistanceViewProps> = ({
  manualInputs,
  onChangeManualInput,
  rearEnabled,
  onToggleRearEnabled,
  hasSubwoofer,
  computedChannels,
  isComplete,
  onSwitchToAcoustic,
  onBack,
  onJumpToCabinReview,
}) => {
  const { colors, preferences } = useApp();
  const unit = preferences.distanceUnit;
  const unitUpper = unit.toUpperCase();

  const placeholders: Record<SpeakerChannelId, string> =
    unit === 'in'
      ? {
          FL: 'e.g. 33.5',
          FR: 'e.g. 52.0',
          RL: 'e.g. 57.0',
          RR: 'e.g. 68.5',
          SUB: 'e.g. 84.0',
        }
      : {
          FL: 'e.g. 85',
          FR: 'e.g. 132',
          RL: 'e.g. 145',
          RR: 'e.g. 174',
          SUB: 'e.g. 215',
        };

  const fields: Array<{
    id: SpeakerChannelId;
    title: string;
    show: boolean;
  }> = [
    { id: 'FL', title: 'Front Left (FL)', show: true },
    { id: 'FR', title: 'Front Right (FR)', show: true },
    { id: 'RL', title: 'Rear Left (RL)', show: rearEnabled },
    { id: 'RR', title: 'Rear Right (RR)', show: rearEnabled },
    { id: 'SUB', title: 'Subwoofer (SUB)', show: hasSubwoofer },
  ];

  return (
    <View style={styles.flexOne}>
      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.topSwitchRow}>
          <View style={styles.flexOne}>
            <Text style={[styles.microHeader, { color: colors.primary }]}>
              MANUAL DISTANCE ENTRY ({unitUpper})
            </Text>
            <Text style={[styles.subText, { color: colors.textSecondary }]}>
              Measure physical distance from each speaker grille to driver’s
              ear.
            </Text>
          </View>
          <TouchableOpacity
            onPress={onSwitchToAcoustic}
            activeOpacity={0.8}
            style={[
              styles.acousticBtn,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <WaveformIcon size={13} color={colors.primary} />
            <Text style={[styles.acousticBtnText, { color: colors.primary }]}>
              ACOUSTIC MIC
            </Text>
          </TouchableOpacity>
        </View>

        <HairlineDivider spacing={14} />

        {/* Rear Speakers Toggle */}
        <View style={styles.rearToggleRow}>
          <View style={styles.flexOne}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>
              Rear Speakers Active
            </Text>
            <Text style={[styles.rowSub, { color: colors.textMuted }]}>
              Disable for 2-way front-stage systems
            </Text>
          </View>
          <SegmentedControl<'yes' | 'no'>
            compact
            value={rearEnabled ? 'yes' : 'no'}
            onChange={v => onToggleRearEnabled(v === 'yes')}
            options={[
              { value: 'yes', label: 'YES' },
              { value: 'no', label: 'SKIP' },
            ]}
          />
        </View>

        <HairlineDivider spacing={14} />

        {/* Speaker Distance Inputs (Never pre-filled with placeholder numbers) */}
        <Text
          style={[
            styles.microHeader,
            { color: colors.textMuted, marginBottom: 10 },
          ]}
        >
          SPEAKER TO EAR DISTANCES ({unitUpper})
        </Text>

        {fields
          .filter(f => f.show)
          .map(f => {
            const computed = computedChannels[f.id];
            return (
              <View key={f.id} style={styles.inputRow}>
                <View style={styles.labelCol}>
                  <Text style={[styles.chLabel, { color: colors.text }]}>
                    {f.title}
                  </Text>
                  <Text style={[styles.chDelayPreview, { color: colors.textMuted }]}>
                    {computed
                      ? `Delay: +${computed.delayToAddMs.toFixed(2)} ms`
                      : 'Enter distance'}
                  </Text>
                </View>

                <View
                  style={[
                    styles.inputBox,
                    {
                      backgroundColor: colors.surface,
                      borderColor: computed
                        ? colors.borderStrong
                        : colors.border,
                    },
                  ]}
                >
                  <TextInput
                    value={manualInputs[f.id]}
                    onChangeText={txt => onChangeManualInput(f.id, txt)}
                    placeholder={placeholders[f.id]}
                    placeholderTextColor={colors.textMuted}
                    keyboardType="decimal-pad"
                    style={[styles.textInput, { color: colors.text }]}
                  />
                  <Text style={[styles.unitSuffix, { color: colors.textMuted }]}>
                    {unit}
                  </Text>
                </View>
              </View>
            );
          })}
      </ScrollView>

      <SetupStickyFooter
        onBack={onBack}
        onPrimary={onJumpToCabinReview}
        primaryLabel="Review Cabin Delays"
        primaryDisabled={!isComplete}
        primaryIcon="arrow"
      />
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
    paddingBottom: 24,
  },
  topSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  microHeader: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  subText: {
    fontFamily: FONTS.regular,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
  },
  acousticBtn: {
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: 19,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  acousticBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.6,
  },
  rearToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowTitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 14,
  },
  rowSub: {
    fontFamily: FONTS.regular,
    fontSize: 11.5,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 10,
  },
  labelCol: {
    flex: 1,
  },
  chLabel: {
    fontFamily: FONTS.medium,
    fontSize: 13.5,
  },
  chDelayPreview: {
    fontFamily: FONTS.regular,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  inputBox: {
    width: 136,
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  textInput: {
    flex: 1,
    fontFamily: FONTS.semiBold,
    fontSize: 14,
    paddingVertical: 8,
    fontVariant: ['tabular-nums'],
  },
  unitSuffix: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    marginLeft: 6,
  },
});
