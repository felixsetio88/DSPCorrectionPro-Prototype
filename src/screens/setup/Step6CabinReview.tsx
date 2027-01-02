import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  CabinMapDisplayMode,
  CarCabinDiagram,
} from '../../components/CarCabinDiagram';
import { CenteredFaderMiniIcon } from '../../components/FaderGraphic';
import { SegmentedControl } from '../../components/SegmentedControl';
import { EditPencilIcon } from '../../components/VectorIcons';
import { useApp } from '../../context/AppContext';
import { FONTS } from '../../theme';
import {
  ChannelTimingMeasurement,
  PolarityCheckResult,
  SpeakerChannelId,
} from '../../types';
import {
  HairlineDivider,
  SetupStickyFooter,
  TactileCheckboxRow,
} from './SetupSharedUI';

interface Step6CabinReviewProps {
  channels: Partial<Record<SpeakerChannelId, ChannelTimingMeasurement>>;
  hasSubwoofer: boolean;
  rearEnabled: boolean;
  polarityResult: PolarityCheckResult | null;
  manualDistanceMode: boolean;
  onEditManualDistances: () => void;
  faderResetConfirmed: boolean;
  onToggleFaderResetConfirmed: () => void;
  isComplete: boolean;
  onBack: () => void;
  onContinue: () => void;
}

export const Step6CabinReview: React.FC<Step6CabinReviewProps> = ({
  channels,
  hasSubwoofer,
  rearEnabled,
  polarityResult,
  manualDistanceMode,
  onEditManualDistances,
  faderResetConfirmed,
  onToggleFaderResetConfirmed,
  isComplete,
  onBack,
  onContinue,
}) => {
  const { colors, preferences } = useApp();
  const [mapMode, setMapMode] = useState<CabinMapDisplayMode>('ms');
  const distUpper = preferences.distanceUnit.toUpperCase();

  return (
    <View style={styles.flexOne}>
      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <Text style={[styles.microHeader, { color: colors.textMuted }]}>
            CABIN DELAY MAP
          </Text>
          <SegmentedControl<CabinMapDisplayMode>
            compact
            value={mapMode}
            onChange={setMapMode}
            options={[
              { value: 'ms', label: 'DELAY (MS)' },
              { value: 'dist', label: `DIST (${distUpper})` },
            ]}
          />
        </View>

        <CarCabinDiagram
          channels={channels}
          hasSubwoofer={hasSubwoofer}
          rearEnabled={rearEnabled}
          displayMode={mapMode}
          polarityPhase={polarityResult?.recommendedPhase ?? null}
        />

        {manualDistanceMode ? (
          <TouchableOpacity
            onPress={onEditManualDistances}
            style={styles.editManualBtn}
          >
            <EditPencilIcon size={12} color={colors.primary} />
            <Text style={[styles.editManualText, { color: colors.primary }]}>
              EDIT MANUAL DISTANCES
            </Text>
          </TouchableOpacity>
        ) : null}

        <View style={styles.resetNoticeRow}>
          <CenteredFaderMiniIcon />
          <Text style={[styles.resetNoticeText, { color: colors.textSecondary }]}>
            Reset Head Unit Fader and Balance to{' '}
            <Text style={{ fontFamily: FONTS.bold, color: colors.text }}>
              Center (0)
            </Text>{' '}
            before running EQ.
          </Text>
        </View>

        <HairlineDivider spacing={12} />

        <TactileCheckboxRow
          checked={faderResetConfirmed}
          onToggle={onToggleFaderResetConfirmed}
          label="Delays applied & Fader/Balance reset to Center"
        />
      </ScrollView>

      <SetupStickyFooter
        onBack={onBack}
        onPrimary={onContinue}
        primaryLabel="Continue"
        primaryDisabled={!isComplete || !faderResetConfirmed}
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
    paddingBottom: 20,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8,
  },
  microHeader: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  editManualBtn: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
    marginTop: 6,
  },
  editManualText: {
    fontFamily: FONTS.bold,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  resetNoticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 14,
  },
  resetNoticeText: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 12.5,
    lineHeight: 18,
  },
});
