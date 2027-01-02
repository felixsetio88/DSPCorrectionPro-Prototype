import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';
import { BluetoothIcon } from './VectorIcons';

interface BluetoothNoticeBannerProps {
  onManualDistancePress?: () => void;
  manualActive?: boolean;
  inputOnly?: boolean;
}

export const BluetoothNoticeBanner: React.FC<BluetoothNoticeBannerProps> = ({
  onManualDistancePress,
  manualActive,
  inputOnly = false,
}) => {
  const { colors, routeInfo, preferences } = useApp();

  const shouldWarn = inputOnly
    ? Boolean(routeInfo?.isBluetoothInput)
    : Boolean(routeInfo?.isBluetoothOutput || routeInfo?.isBluetoothInput);

  if (!shouldWarn) {
    return null;
  }

  const unitUpper = preferences.distanceUnit.toUpperCase();

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.surface,
          borderColor: colors.borderStrong,
        },
      ]}
    >
      <BluetoothIcon size={15} color={colors.accentBlue} />
      <Text style={[styles.text, { color: colors.textSecondary }]} numberOfLines={2}>
        {inputOnly
          ? 'Bluetooth microphone active (narrowband). Use built-in or wired USB mic for accurate SPL.'
          : 'Bluetooth active. Use wired AUX/USB for best timing accuracy.'}
      </Text>
      {onManualDistancePress ? (
        <TouchableOpacity
          onPress={onManualDistancePress}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.actionHit}
        >
          <Text style={[styles.actionText, { color: colors.primary }]}>
            {manualActive ? 'ACOUSTIC' : `MANUAL ${unitUpper}`}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    gap: 10,
  },
  text: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 11.5,
    lineHeight: 16,
  },
  actionHit: {
    minHeight: 34,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    letterSpacing: 0.7,
  },
});
