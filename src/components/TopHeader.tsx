import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

interface TopHeaderProps {
  title: string;
  subtitle?: string;
  rightAction?: React.ReactNode;
  hideMicPill?: boolean;
}

function compactMicDisplayName(rawName: string | undefined): string {
  if (!rawName) return 'No Mic';
  const umikMatch = rawName.match(/UMIK-\d+/i);
  if (umikMatch) return umikMatch[0].toUpperCase();
  const stripped = rawName.replace(/\s*\([^)]*\)\s*/g, '').trim();
  if (stripped.length <= 13) return stripped || rawName;
  return `${stripped.slice(0, 11).trim()}…`;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  title,
  rightAction,
  hideMicPill = false,
}) => {
  const { colors, routeInfo, activeMicCalibration } = useApp();
  const navigation = useNavigation<any>();

  const shortMic = compactMicDisplayName(routeInfo?.selectedInputName);
  const hasCalFile = Boolean(
    activeMicCalibration?.calFileName &&
      activeMicCalibration.points.length > 0,
  );
  const isCalibrated = Boolean(
    hasCalFile || (activeMicCalibration?.splOffsetDb ?? 0) !== 0,
  );

  const pillLabel = `${shortMic}${hasCalFile ? ' · CAL' : ''}`;
  const dotColor = isCalibrated ? colors.emerald : colors.accentBlue;

  const handleOpenSettingsTab = () => {
    try {
      navigation?.navigate?.('Settings');
    } catch {}
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>
      <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
        {title}
      </Text>

      <View style={styles.rightCluster}>
        {rightAction}

        {!hideMicPill ? (
          <TouchableOpacity
            onPress={handleOpenSettingsTab}
            activeOpacity={0.78}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
            accessibilityLabel="Active microphone and calibration status — tap to open Settings"
            style={[
              styles.statusPill,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <View style={[styles.dot, { backgroundColor: dotColor }]} />
            <Text
              style={[styles.pillText, { color: colors.text }]}
              numberOfLines={1}
            >
              {pillLabel}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 6,
    gap: 8,
  },
  title: {
    flexShrink: 1,
    fontFamily: FONTS.semiBold,
    fontSize: 18,
    letterSpacing: -0.3,
  },
  rightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusPill: {
    minHeight: 30,
    maxWidth: 164,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  pillText: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 0.4,
  },
});
