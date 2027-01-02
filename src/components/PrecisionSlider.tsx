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
  onChangeComplete?: (finalValue: number) => void;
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
  onChangeComplete,
  onSlidingStateChange,
  leftLabel,
  centerLabel,
  rightLabel,
}) => {
  const { colors } = useApp();
  const [trackWidth, setTrackWidth] = useState(280);
  const trackRef = useRef<View | null>(null);
  const trackWidthRef = useRef(280);
  const trackPageXRef = useRef<number | null>(null);
  const lastEmittedRef = useRef(value);
  lastEmittedRef.current = value;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onChangeCompleteRef = useRef(onChangeComplete);
  onChangeCompleteRef.current = onChangeComplete;
  const onSlideRef = useRef(onSlidingStateChange);
  onSlideRef.current = onSlidingStateChange;

  const minRef = useRef(min);
  minRef.current = min;
  const maxRef = useRef(max);
  maxRef.current = max;
  const stepRef = useRef(step);
  stepRef.current = step;

  const refreshTrackBounds = () => {
    trackRef.current?.measureInWindow((x, _y, width) => {
      if (Number.isFinite(x)) {
        trackPageXRef.current = x;
      }
      if (Number.isFinite(width) && width > 20) {
        trackWidthRef.current = width;
        setTrackWidth(width);
      }
    });
  };

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 20) {
      trackWidthRef.current = w;
      setTrackWidth(w);
    }
    refreshTrackBounds();
  };

  const computeFromRelativeX = (relX: number): number => {
    const w = Math.max(20, trackWidthRef.current);
    const ratio = Math.max(0, Math.min(1, relX / w));
    const raw = minRef.current + ratio * (maxRef.current - minRef.current);
    const st = stepRef.current;
    const snapped = Math.round(raw / st) * st;
    const decimals = st < 0.1 ? 2 : st < 1 ? 1 : 0;
    const clamped = Math.max(
      minRef.current,
      Math.min(maxRef.current, Number(snapped.toFixed(decimals))),
    );
    lastEmittedRef.current = clamped;
    return clamped;
  };

  const updateFromEvent = (evt: GestureResponderEvent, fallbackMoveX?: number) => {
    const pageX =
      typeof fallbackMoveX === 'number' && fallbackMoveX > 0
        ? fallbackMoveX
        : evt.nativeEvent.pageX;
    let relX: number;
    if (trackPageXRef.current !== null && Number.isFinite(pageX)) {
      relX = pageX - trackPageXRef.current;
    } else {
      relX = evt.nativeEvent.locationX;
    }
    const next = computeFromRelativeX(relX);
    onChangeRef.current(next);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt: GestureResponderEvent) => {
          onSlideRef.current?.(true);
          // Anchor trackPageX immediately from initial touch (pageX - locationX) and refresh via measureInWindow
          if (
            Number.isFinite(evt.nativeEvent.pageX) &&
            Number.isFinite(evt.nativeEvent.locationX)
          ) {
            trackPageXRef.current =
              evt.nativeEvent.pageX - evt.nativeEvent.locationX;
          }
          refreshTrackBounds();
          updateFromEvent(evt);
        },
        onPanResponderMove: (evt: GestureResponderEvent, gestureState) => {
          updateFromEvent(evt, gestureState.moveX);
        },
        onPanResponderRelease: () => {
          onSlideRef.current?.(false);
          onChangeCompleteRef.current?.(lastEmittedRef.current);
        },
        onPanResponderTerminate: () => {
          onSlideRef.current?.(false);
          onChangeCompleteRef.current?.(lastEmittedRef.current);
        },
      }),
    [],
  );

  const ratio = Math.max(
    0,
    Math.min(1, (value - min) / Math.max(1e-6, max - min)),
  );
  const thumbLeft = Math.max(
    0,
    Math.min(trackWidth - 18, ratio * trackWidth - 9),
  );

  return (
    <View>
      <View
        ref={trackRef}
        collapsable={false}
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
