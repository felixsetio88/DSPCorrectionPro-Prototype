import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  compact?: boolean;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  compact = false,
}: SegmentedControlProps<T>): React.JSX.Element {
  const { colors } = useApp();

  return (
    <View
      style={[
        styles.track,
        compact ? styles.trackCompact : styles.trackFull,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      {options.map(opt => {
        const active = opt.value === value;
        return (
          <TouchableOpacity
            key={opt.value}
            onPress={() => onChange(opt.value)}
            activeOpacity={0.8}
            style={[
              styles.segment,
              compact ? styles.segmentCompact : styles.segmentFull,
              active && {
                backgroundColor: colors.primary,
              },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                compact ? styles.labelCompact : styles.labelFull,
                {
                  color: active ? colors.onPrimary : colors.textMuted,
                  fontFamily: active ? FONTS.bold : FONTS.semiBold,
                },
              ]}
            >
              {opt.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 22,
    borderWidth: 1,
    padding: 3,
  },
  trackFull: {
    minHeight: 44,
    width: '100%',
  },
  trackCompact: {
    minHeight: 38,
  },
  segment: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
  },
  segmentFull: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: 8,
  },
  segmentCompact: {
    minHeight: 30,
    paddingHorizontal: 14,
  },
  label: {
    letterSpacing: 0.5,
  },
  labelFull: {
    fontSize: 11.5,
  },
  labelCompact: {
    fontSize: 11,
  },
});
