import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

interface BluetoothNoticeBannerProps {
  onManualDistancePress?: () => void;
  manualActive?: boolean;
}

export const BluetoothNoticeBanner: React.FC<BluetoothNoticeBannerProps> = ({
  onManualDistancePress,
  manualActive,
}) => {
  const { colors, routeInfo } = useApp();

  if (!routeInfo?.isBluetoothOutput && !routeInfo?.isBluetoothInput) {
    return null;
  }

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.warningBg,
          borderColor: colors.warning,
        },
      ]}
    >
      <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
        <Path
          d="M6.5 6.5l11 11L12 23V1l5.5 5.5-11 11"
          stroke={colors.warning}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
      <Text style={[styles.text, { color: colors.text }]} numberOfLines={2}>
        Bluetooth active ({routeInfo.outputName}). Use wired AUX/USB for exact
        timing.
      </Text>
      {onManualDistancePress ? (
        <TouchableOpacity
          onPress={onManualDistancePress}
          style={[
            styles.actionBtn,
            {
              backgroundColor: manualActive ? colors.primary : colors.surface,
              borderColor: colors.border,
            },
          ]}
        >
          <Text
            style={[
              styles.actionText,
              { color: manualActive ? '#051014' : colors.warning },
            ]}
          >
            {manualActive ? 'Manual On' : 'Manual cm'}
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
    marginHorizontal: 14,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  text: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 11.5,
    lineHeight: 16,
  },
  actionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9,
    borderWidth: 1,
  },
  actionText: {
    fontFamily: FONTS.semiBold,
    fontSize: 11,
  },
});
