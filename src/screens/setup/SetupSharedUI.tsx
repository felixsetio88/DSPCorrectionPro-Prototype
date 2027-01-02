import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
} from '../../components/VectorIcons';
import { useApp } from '../../context/AppContext';
import { FONTS } from '../../theme';
import { EqBandSetting } from '../../types';
import { formatBandHzWithUnit, formatCompactHz } from './types';

interface SetupProgressHeaderProps {
  stepNumber: number;
  totalSteps: number;
  shortTitle: string;
  isComplete?: boolean;
}

export const SetupProgressHeader: React.FC<SetupProgressHeaderProps> = ({
  stepNumber,
  totalSteps,
  shortTitle,
  isComplete = false,
}) => {
  const { colors } = useApp();
  const pct = Math.max(0, Math.min(1, stepNumber / Math.max(1, totalSteps)));

  return (
    <View style={styles.progressContainer}>
      <View style={styles.progressLabelsRow}>
        <Text
          style={[
            styles.stepTitleText,
            { color: isComplete ? colors.emerald : colors.textMuted },
          ]}
          numberOfLines={1}
        >
          STEP {stepNumber} OF {totalSteps} · {shortTitle}
        </Text>
        <Text style={[styles.stepFractionText, { color: colors.primary }]}>
          {stepNumber} / {totalSteps}
        </Text>
      </View>

      <View
        style={[
          styles.progressTrack,
          { backgroundColor: colors.surfaceElevated },
        ]}
      >
        <View
          style={[
            styles.progressFill,
            {
              width: `${(pct * 100).toFixed(1)}%` as any,
              backgroundColor: colors.primary,
            },
          ]}
        />
      </View>
    </View>
  );
};

interface SetupStickyFooterProps {
  onBack?: () => void;
  backLabel?: string;
  backIcon?: React.ReactNode;
  backDisabled?: boolean;
  onPrimary: () => void;
  primaryLabel: string;
  primaryDisabled?: boolean;
  primaryLoading?: boolean;
  primaryIcon?: 'arrow' | 'check' | 'custom' | 'none';
  customPrimaryIcon?: React.ReactNode;
}

export const SetupStickyFooter: React.FC<SetupStickyFooterProps> = ({
  onBack,
  backLabel = 'Back',
  backIcon,
  backDisabled = false,
  onPrimary,
  primaryLabel,
  primaryDisabled = false,
  primaryLoading = false,
  primaryIcon = 'arrow',
  customPrimaryIcon,
}) => {
  const { colors } = useApp();

  const primaryTextColor = primaryDisabled
    ? colors.textMuted
    : colors.onPrimary;

  return (
    <View
      style={[
        styles.stickyBar,
        {
          backgroundColor: colors.bg,
          borderTopColor: colors.border,
        },
      ]}
    >
      {onBack ? (
        <TouchableOpacity
          onPress={onBack}
          disabled={backDisabled}
          activeOpacity={0.8}
          style={[
            styles.backBtn,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
              opacity: backDisabled ? 0.45 : 1,
            },
          ]}
        >
          {backIcon ?? <ArrowLeftIcon size={15} color={colors.text} />}
          <Text style={[styles.backBtnText, { color: colors.text }]}>
            {backLabel}
          </Text>
        </TouchableOpacity>
      ) : null}

      <TouchableOpacity
        onPress={onPrimary}
        disabled={primaryDisabled || primaryLoading}
        activeOpacity={0.85}
        style={[
          styles.primaryBtn,
          !onBack && styles.primaryBtnFull,
          {
            backgroundColor: primaryDisabled
              ? colors.surfaceElevated
              : colors.primary,
          },
        ]}
      >
        {primaryLoading ? (
          <ActivityIndicator color={primaryTextColor} size="small" />
        ) : (
          <>
            {primaryIcon === 'custom' ? customPrimaryIcon : null}
            <Text
              style={[
                styles.primaryBtnText,
                { color: primaryTextColor },
              ]}
            >
              {primaryLabel}
            </Text>
            {primaryIcon === 'arrow' ? (
              <ArrowRightIcon size={15} color={primaryTextColor} />
            ) : primaryIcon === 'check' ? (
              <CheckIcon size={15} color={primaryTextColor} />
            ) : null}
          </>
        )}
      </TouchableOpacity>
    </View>
  );
};

interface TactileCheckboxRowProps {
  checked: boolean;
  onToggle: () => void;
  label: string;
}

export const TactileCheckboxRow: React.FC<TactileCheckboxRowProps> = ({
  checked,
  onToggle,
  label,
}) => {
  const { colors } = useApp();

  return (
    <TouchableOpacity
      onPress={onToggle}
      activeOpacity={0.78}
      style={styles.checkboxRow}
    >
      <Text style={[styles.checkboxLabel, { color: colors.text }]}>
        {label}
      </Text>
      <View
        style={[
          styles.checkboxBox,
          {
            backgroundColor: checked ? colors.primary : 'transparent',
            borderColor: checked ? colors.primary : colors.borderStrong,
          },
        ]}
      >
        {checked ? <CheckIcon size={13} color={colors.onPrimary} /> : null}
      </View>
    </TouchableOpacity>
  );
};

export const HairlineDivider: React.FC<{ spacing?: number }> = ({
  spacing = 14,
}) => {
  const { colors } = useApp();
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: colors.border,
        marginVertical: spacing,
      }}
    />
  );
};

interface EqBandGridProps {
  bands: EqBandSetting[];
  variant?: 'cards' | 'compact_table';
}

export const EqBandGrid: React.FC<EqBandGridProps> = ({
  bands,
  variant = 'cards',
}) => {
  const { colors } = useApp();

  if (variant === 'compact_table') {
    return (
      <View style={styles.gridWrap}>
        {bands.map(b => {
          const isBoost = b.gainDb > 0.05;
          const isCut = b.gainDb < -0.05;
          const gainColor = isBoost
            ? colors.emerald
            : isCut
            ? colors.danger
            : colors.text;
          const gainStr =
            b.gainDb > 0.05
              ? `+${b.gainDb.toFixed(1)}`
              : Math.abs(b.gainDb) <= 0.05
              ? '0.0'
              : b.gainDb.toFixed(1);

          return (
            <View
              key={`eq-tbl-${b.freqHz}`}
              style={[
                styles.compactCell,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[styles.compactFreq, { color: colors.textMuted }]}
                numberOfLines={1}
              >
                {formatCompactHz(b.freqHz)}
              </Text>
              <Text
                style={[styles.compactGain, { color: gainColor }]}
                numberOfLines={1}
              >
                {gainStr}
              </Text>
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View style={styles.gridWrap}>
      {bands.map(b => {
        const isBoost = b.gainDb > 0.05;
        const isCut = b.gainDb < -0.05;
        const gainColor = isBoost
          ? colors.emerald
          : isCut
          ? colors.danger
          : colors.text;
        const gainStr =
          b.gainDb > 0.05
            ? `+${b.gainDb.toFixed(1)} dB`
            : Math.abs(b.gainDb) <= 0.05
            ? '0.0 dB'
            : `${b.gainDb.toFixed(1)} dB`;

        return (
          <View
            key={`eq-card-${b.freqHz}`}
            style={[
              styles.cardCell,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <Text
              style={[styles.cardFreq, { color: colors.textMuted }]}
              numberOfLines={1}
            >
              {formatBandHzWithUnit(b.freqHz)}
            </Text>
            <Text
              style={[styles.cardGain, { color: gainColor }]}
              numberOfLines={1}
            >
              {gainStr}
            </Text>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  progressContainer: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 10,
  },
  progressLabelsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 7,
    gap: 12,
  },
  stepTitleText: {
    flex: 1,
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
    textTransform: 'uppercase',
  },
  stepFractionText: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 2.5,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  stickyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  backBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  backBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 13.5,
  },
  primaryBtn: {
    flex: 1.15,
    minHeight: 48,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 16,
  },
  primaryBtnFull: {
    flex: 1,
  },
  primaryBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 13.5,
  },
  checkboxRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    paddingVertical: 6,
  },
  checkboxLabel: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 13,
    lineHeight: 19,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  cardCell: {
    width: '23.2%',
    minWidth: 72,
    flexGrow: 1,
    maxWidth: '24.5%',
    borderRadius: 9,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFreq: {
    fontFamily: FONTS.medium,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  cardGain: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  compactCell: {
    width: '23.2%',
    minWidth: 70,
    flexGrow: 1,
    maxWidth: '24.5%',
    borderRadius: 7,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  compactFreq: {
    fontFamily: FONTS.medium,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  compactGain: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
});
