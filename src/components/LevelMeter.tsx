import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

interface PinkNoiseLevelMeterProps {
  currentSplDb: number;
  isClipping: boolean;
  isRunning: boolean;
}

/**
 * Target-zone meter for Step 2 Pink-Noise Volume Check:
 * - < 68 dB: Too Quiet
 * - 70 - 86 dB (without clipping): Green Target Zone
 * - > 88 dB or digital clipping: Red Clipping / Too Loud Warning
 */
export const PinkNoiseLevelMeter: React.FC<PinkNoiseLevelMeterProps> = ({
  currentSplDb,
  isClipping,
  isRunning,
}) => {
  const { colors } = useApp();

  const minScale = 40;
  const maxScale = 105;
  const pct = isRunning
    ? Math.max(0, Math.min(100, ((currentSplDb - minScale) / (maxScale - minScale)) * 100))
    : 0;

  const targetLeftPct = ((70 - minScale) / (maxScale - minScale)) * 100;
  const targetWidthPct = ((86 - 70) / (maxScale - minScale)) * 100;

  let statusText = 'Tap Play Pink Noise to check volume';
  let statusColor = colors.textMuted;

  if (isRunning) {
    if (isClipping || currentSplDb >= 90) {
      statusText = isClipping
        ? 'CLIPPING! Lower head unit volume'
        : 'Too Loud — lower head unit volume';
      statusColor = colors.danger;
    } else if (currentSplDb >= 70 && currentSplDb <= 86) {
      statusText = 'Optimal Target Zone — Ready to measure';
      statusColor = colors.success;
    } else if (currentSplDb > 86) {
      statusText = 'Slightly hot — lower volume 1–2 clicks';
      statusColor = colors.warning;
    } else {
      statusText = 'Too Quiet — turn up head unit volume';
      statusColor = colors.warning;
    }
  }

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: isClipping ? colors.danger : colors.border,
        },
      ]}
    >
      <View style={styles.topRow}>
        <Text style={[styles.statusLabel, { color: statusColor }]}>
          {statusText}
        </Text>
        <Text style={[styles.dbReadout, { color: colors.text }]}>
          {isRunning ? `${currentSplDb.toFixed(1)} dB` : '-- dB'}
        </Text>
      </View>

      <View
        style={[
          styles.track,
          { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
        ]}
      >
        {/* Green Target Zone Highlight */}
        <View
          style={[
            styles.targetZone,
            {
              left: `${targetLeftPct}%`,
              width: `${targetWidthPct}%`,
              backgroundColor: colors.successBg,
              borderColor: colors.success,
            },
          ]}
        />
        {/* Live Level Bar */}
        <View
          style={[
            styles.fillBar,
            {
              width: `${pct}%`,
              backgroundColor:
                isClipping || currentSplDb >= 90
                  ? colors.danger
                  : currentSplDb >= 70 && currentSplDb <= 86
                  ? colors.success
                  : colors.warning,
            },
          ]}
        />
      </View>

      <View style={styles.zoneLegend}>
        <Text style={[styles.zoneText, { color: colors.textMuted }]}>Quiet</Text>
        <Text style={[styles.zoneText, { color: colors.success }]}>
          Target (70–86 dB)
        </Text>
        <Text style={[styles.zoneText, { color: colors.danger }]}>Clip</Text>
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
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(
    2,
  )} ${end.y.toFixed(2)}`;
}

export const SplArcGauge: React.FC<SplArcGaugeProps> = ({
  splDb,
  weightingLabel,
  isClipping,
  isActive,
}) => {
  const { colors } = useApp();

  const minDb = 30;
  const maxDb = 120;
  const norm = isActive
    ? Math.max(0, Math.min(1, (splDb - minDb) / (maxDb - minDb)))
    : 0;

  // Sweep from -125 deg to +125 deg (250 deg arc)
  const startDeg = -125;
  const endDeg = 125;
  const activeEndDeg = startDeg + Math.max(2, norm * (endDeg - startDeg));

  let gaugeColor = colors.primary;
  let warningLabel = 'Safe Listening Level';

  if (!isActive) {
    gaugeColor = colors.textMuted;
    warningLabel = 'Microphone Paused';
  } else if (isClipping || splDb >= 98) {
    gaugeColor = colors.danger;
    warningLabel = isClipping
      ? 'MICROPHONE CLIPPING!'
      : 'DANGER: Extreme SPL (>98 dB)';
  } else if (splDb >= 85) {
    gaugeColor = colors.warning;
    warningLabel = 'LOUD: Limit Prolonged Exposure';
  } else if (splDb >= 70) {
    gaugeColor = colors.primary;
    warningLabel = 'Moderate / Optimal Tuning Level';
  }

  return (
    <View style={styles.gaugeWrap}>
      <Svg width={250} height={195} viewBox="0 0 250 195">
        <Path
          d={describeArc(125, 122, 96, startDeg, endDeg)}
          stroke={colors.surfaceMuted}
          strokeWidth={16}
          strokeLinecap="round"
          fill="none"
        />
        {isActive ? (
          <Path
            d={describeArc(125, 122, 96, startDeg, activeEndDeg)}
            stroke={gaugeColor}
            strokeWidth={16}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}
      </Svg>

      <View style={styles.gaugeCenter}>
        <Text style={[styles.bigSpl, { color: colors.text }]}>
          {isActive ? splDb.toFixed(1) : '--.-'}
        </Text>
        <Text style={[styles.unitLabel, { color: colors.textSecondary }]}>
          {weightingLabel}
        </Text>
      </View>

      <View
        style={[
          styles.warnBadge,
          {
            backgroundColor:
              isClipping || splDb >= 98
                ? colors.dangerBg
                : splDb >= 85
                ? colors.warningBg
                : colors.primaryMuted,
          },
        ]}
      >
        <Text style={[styles.warnText, { color: gaugeColor }]}>
          {warningLabel}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  statusLabel: {
    flex: 1,
    fontFamily: FONTS.semiBold,
    fontSize: 12.5,
    marginRight: 8,
  },
  dbReadout: {
    fontFamily: FONTS.bold,
    fontSize: 16,
  },
  track: {
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
  },
  targetZone: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderLeftWidth: 1.5,
    borderRightWidth: 1.5,
  },
  fillBar: {
    height: '100%',
    borderRadius: 11,
  },
  zoneLegend: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  zoneText: {
    fontFamily: FONTS.medium,
    fontSize: 10.5,
  },
  gaugeWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  gaugeCenter: {
    position: 'absolute',
    top: 66,
    alignItems: 'center',
  },
  bigSpl: {
    fontFamily: FONTS.bold,
    fontSize: 44,
    lineHeight: 50,
  },
  unitLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 14,
  },
  warnBadge: {
    marginTop: -6,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 12,
  },
  warnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
  },
});
