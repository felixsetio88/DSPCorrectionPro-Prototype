import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Path, Text as SvgText } from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';
import { PlayIcon, StopIcon } from './VectorIcons';

interface PinkNoiseLevelMeterProps {
  currentSplDb: number;
  isClipping: boolean;
  isRunning: boolean;
  onTogglePlay?: () => void;
}

/**
 * Target-zone meter for Step 2 Pink-Noise Volume Check:
 * - < 70 dB: QUIET
 * - 70 - 86 dB (without clipping): OPTIMAL
 * - > 86 dB or digital clipping: CLIPPING / HIGH
 */
export const PinkNoiseLevelMeter: React.FC<PinkNoiseLevelMeterProps> = ({
  currentSplDb,
  isClipping,
  isRunning,
  onTogglePlay,
}) => {
  const { colors } = useApp();

  const minScale = 45;
  const maxScale = 100;
  const norm = isRunning
    ? Math.max(0, Math.min(1, (currentSplDb - minScale) / (maxScale - minScale)))
    : 0;

  const targetLeftRatio = (70 - minScale) / (maxScale - minScale);
  const targetWidthRatio = (86 - 70) / (maxScale - minScale);

  let statusWord = 'READY';
  let statusColor = colors.textMuted;

  if (isRunning) {
    if (isClipping || currentSplDb >= 90) {
      statusWord = isClipping ? 'CLIPPING' : 'TOO LOUD';
      statusColor = colors.danger;
    } else if (currentSplDb >= 70 && currentSplDb <= 86) {
      statusWord = 'OPTIMAL';
      statusColor = colors.emerald;
    } else if (currentSplDb > 86) {
      statusWord = 'SLIGHTLY HOT';
      statusColor = colors.primary;
    } else {
      statusWord = 'QUIET';
      statusColor = colors.primary;
    }
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.leftCol}>
          <Text style={[styles.microLabel, { color: colors.textMuted }]}>
            PINK NOISE LEVEL CHECK
          </Text>
          <Text
            style={[
              styles.liveReadout,
              { color: isRunning ? statusColor : colors.textMuted },
            ]}
          >
            {isRunning
              ? `${currentSplDb.toFixed(1)} dB · ${statusWord}`
              : '-- dB · READY'}
          </Text>
        </View>

        {onTogglePlay ? (
          <TouchableOpacity
            onPress={onTogglePlay}
            activeOpacity={0.82}
            style={[
              styles.playBtn,
              {
                backgroundColor: isRunning
                  ? colors.surfaceElevated
                  : colors.primary,
                borderColor: isRunning ? colors.primary : colors.primary,
              },
            ]}
          >
            {isRunning ? (
              <StopIcon size={13} color={colors.primary} />
            ) : (
              <PlayIcon size={13} color={colors.onPrimary} />
            )}
            <Text
              style={[
                styles.playBtnText,
                { color: isRunning ? colors.primary : colors.onPrimary },
              ]}
            >
              {isRunning ? 'STOP' : 'PLAY'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View
        style={[
          styles.barTrack,
          { backgroundColor: colors.surfaceElevated },
        ]}
      >
        <View
          style={[
            styles.targetZoneBand,
            {
              left: `${(targetLeftRatio * 100).toFixed(1)}%` as any,
              width: `${(targetWidthRatio * 100).toFixed(1)}%` as any,
              backgroundColor: colors.emeraldMuted,
            },
          ]}
        />
        {isRunning ? (
          <View
            style={[
              styles.barFill,
              {
                width: `${(norm * 100).toFixed(1)}%` as any,
                backgroundColor: statusColor,
              },
            ]}
          />
        ) : null}
      </View>

      <View style={styles.legendRow}>
        <Text style={[styles.zoneText, { color: colors.textMuted }]}>
          QUIET
        </Text>
        <Text style={[styles.zoneText, { color: colors.emerald }]}>
          70–86 DB TARGET
        </Text>
        <Text style={[styles.zoneText, { color: colors.danger }]}>CLIP</Text>
      </View>
    </View>
  );
};

interface SplArcGaugeProps {
  splDb: number;
  weightingLabel: string;
  isClipping: boolean;
  isActive: boolean;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180.0;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
): string {
  if (endAngle <= startAngle + 0.5) return '';
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(
    2,
  )} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const SplArcGauge: React.FC<SplArcGaugeProps> = ({
  splDb,
  weightingLabel,
  isClipping,
  isActive,
}) => {
  const { colors } = useApp();

  const minDb = 30;
  const maxDb = 130;
  const startDeg = -132;
  const endDeg = 132;
  const totalSpanDeg = endDeg - startDeg; // 264 deg

  const dbToAngle = (db: number) => {
    const ratio = Math.max(0, Math.min(1, (db - minDb) / (maxDb - minDb)));
    return startDeg + ratio * totalSpanDeg;
  };

  const activeAngle = isActive
    ? Math.max(startDeg + 3, dbToAngle(splDb))
    : startDeg;
  const greenEndAngle = dbToAngle(85);
  const amberEndAngle = dbToAngle(102);

  const cx = 130;
  const cy = 124;
  const radius = 96;

  const p30 = polarToCartesian(cx, cy, radius - 16, startDeg + 4);
  const p85 = polarToCartesian(cx, cy, radius - 18, greenEndAngle);
  const p130 = polarToCartesian(cx, cy, radius - 16, endDeg - 4);

  const subStatusColor = !isActive
    ? colors.textMuted
    : isClipping || splDb >= 102
    ? colors.danger
    : colors.primary;

  return (
    <View style={styles.gaugeWrap}>
      <Svg width={260} height={224} viewBox="0 0 260 224">
        {/* Background Track */}
        <Path
          d={describeArc(cx, cy, radius, startDeg, endDeg)}
          stroke={colors.surfaceElevated}
          strokeWidth={10}
          strokeLinecap="round"
          fill="none"
        />

        {/* Inner subtle ring */}
        <Path
          d={describeArc(cx, cy, radius - 12, startDeg, endDeg)}
          stroke={colors.surface}
          strokeWidth={6}
          strokeLinecap="round"
          fill="none"
        />

        {/* Emerald segment (30 -> min(splDb, 85)) */}
        {isActive && activeAngle > startDeg + 1 ? (
          <Path
            d={describeArc(
              cx,
              cy,
              radius,
              startDeg,
              Math.min(activeAngle, greenEndAngle),
            )}
            stroke={colors.emerald}
            strokeWidth={10}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}

        {/* Warm Amber segment (85 -> min(splDb, 102)) */}
        {isActive && activeAngle > greenEndAngle + 1 ? (
          <Path
            d={describeArc(
              cx,
              cy,
              radius,
              greenEndAngle,
              Math.min(activeAngle, amberEndAngle),
            )}
            stroke={colors.primary}
            strokeWidth={10}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}

        {/* Coral-Red danger segment (102 -> activeAngle) */}
        {isActive && activeAngle > amberEndAngle + 1 ? (
          <Path
            d={describeArc(cx, cy, radius, amberEndAngle, activeAngle)}
            stroke={colors.danger}
            strokeWidth={10}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}

        {/* Scale markers (30, 85, 130) */}
        <SvgText
          x={p30.x - 10}
          y={p30.y + 18}
          fontSize={9.5}
          fontFamily={FONTS.medium}
          fill={colors.textMuted}
          textAnchor="middle"
        >
          30
        </SvgText>
        <SvgText
          x={p85.x}
          y={p85.y + 4}
          fontSize={9}
          fontFamily={FONTS.medium}
          fill={colors.textMuted}
          textAnchor="middle"
        >
          85
        </SvgText>
        <SvgText
          x={p130.x + 10}
          y={p130.y + 18}
          fontSize={9.5}
          fontFamily={FONTS.medium}
          fill={colors.danger}
          textAnchor="middle"
        >
          130
        </SvgText>
      </Svg>

      <View style={styles.gaugeCenter} pointerEvents="none">
        <Text style={[styles.bigSpl, { color: colors.text }]}>
          {isActive ? splDb.toFixed(1) : '--.-'}
        </Text>
        <Text style={[styles.unitLabel, { color: subStatusColor }]}>
          {weightingLabel}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    paddingVertical: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 14,
  },
  leftCol: {
    flex: 1,
  },
  microLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
  },
  liveReadout: {
    fontFamily: FONTS.bold,
    fontSize: 20,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  playBtn: {
    minHeight: 44,
    minWidth: 96,
    paddingHorizontal: 18,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  playBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    letterSpacing: 0.7,
  },
  barTrack: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    position: 'relative',
  },
  targetZoneBand: {
    position: 'absolute',
    top: 0,
    bottom: 0,
  },
  barFill: {
    height: '100%',
    borderRadius: 4,
  },
  legendRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 7,
  },
  zoneText: {
    fontFamily: FONTS.bold,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  gaugeWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  gaugeCenter: {
    position: 'absolute',
    top: 84,
    alignItems: 'center',
  },
  bigSpl: {
    fontFamily: FONTS.bold,
    fontSize: 54,
    lineHeight: 60,
    letterSpacing: -1.5,
    fontVariant: ['tabular-nums'],
  },
  unitLabel: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    letterSpacing: 1.0,
    textTransform: 'uppercase',
    marginTop: 2,
  },
});
