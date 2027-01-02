import React, { useMemo, useRef, useState } from 'react';
import {
  GestureResponderEvent,
  LayoutChangeEvent,
  PanResponder,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

interface PrecisionSliderProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (nextValue: number) => void;
  onSlidingStateChange?: (isSliding: boolean) => void;
  leftLabel?: string;
  centerLabel?: string;
  rightLabel?: string;
}

export const PrecisionSlider: React.FC<PrecisionSliderProps> = ({
  min,
  max,
  step = 0.1,
  value,
  onChange,
  onSlidingStateChange,
  leftLabel,
  centerLabel,
  rightLabel,
}) => {
  const { colors } = useApp();
  const [trackWidth, setTrackWidth] = useState(280);
  const trackWidthRef = useRef(280);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSlideRef = useRef(onSlidingStateChange);
  onSlideRef.current = onSlidingStateChange;

  const minRef = useRef(min);
  minRef.current = min;
  const maxRef = useRef(max);
  maxRef.current = max;
  const stepRef = useRef(step);
  stepRef.current = step;

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 20) {
      trackWidthRef.current = w;
      setTrackWidth(w);
    }
  };

  const computeFromX = (locX: number) => {
    const w = Math.max(20, trackWidthRef.current);
    const ratio = Math.max(0, Math.min(1, locX / w));
    const raw = minRef.current + ratio * (maxRef.current - minRef.current);
    const st = stepRef.current;
    const snapped = Math.round(raw / st) * st;
    const decimals = st < 0.1 ? 2 : st < 1 ? 1 : 0;
    const clamped = Math.max(
      minRef.current,
      Math.min(maxRef.current, Number(snapped.toFixed(decimals))),
    );
    onChangeRef.current(clamped);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt: GestureResponderEvent) => {
          onSlideRef.current?.(true);
          computeFromX(evt.nativeEvent.locationX);
        },
        onPanResponderMove: (evt: GestureResponderEvent) => {
          computeFromX(evt.nativeEvent.locationX);
        },
        onPanResponderRelease: () => {
          onSlideRef.current?.(false);
        },
        onPanResponderTerminate: () => {
          onSlideRef.current?.(false);
        },
      }),
    [],
  );

  const ratio = Math.max(0, Math.min(1, (value - min) / Math.max(1e-6, max - min)));
  const thumbLeft = Math.max(0, Math.min(trackWidth - 18, ratio * trackWidth - 9));

  return (
    <View>
      <View
        onLayout={onLayout}
        style={styles.touchArea}
        {...panResponder.panHandlers}
      >
        <View
          pointerEvents="none"
          style={[
            styles.trackBg,
            { backgroundColor: colors.surfaceElevated },
          ]}
        >
          <View
            style={[
              styles.trackFill,
              {
                width: ratio * trackWidth,
                backgroundColor: colors.primary,
              },
            ]}
          />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              left: thumbLeft,
              backgroundColor: colors.primary,
              borderColor: colors.bg,
            },
          ]}
        />
      </View>

      {leftLabel || centerLabel || rightLabel ? (
        <View style={styles.labelsRow}>
          <Text style={[styles.scaleText, { color: colors.textMuted }]}>
            {leftLabel ?? ''}
          </Text>
          <Text style={[styles.scaleText, { color: colors.textMuted }]}>
            {centerLabel ?? ''}
          </Text>
          <Text style={[styles.scaleText, { color: colors.textMuted }]}>
            {rightLabel ?? ''}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  touchArea: {
    height: 44,
    justifyContent: 'center',
    position: 'relative',
  },
  trackBg: {
    height: 5,
    borderRadius: 3,
    overflow: 'hidden',
  },
  trackFill: {
    height: '100%',
    borderRadius: 3,
  },
  thumb: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    top: 13,
  },
  labelsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -4,
  },
  scaleText: {
    fontFamily: FONTS.medium,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
});
