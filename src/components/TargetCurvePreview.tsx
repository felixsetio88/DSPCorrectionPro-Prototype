import React, { useMemo, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, {
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { useApp } from '../context/AppContext';
import {
  evaluateTargetCurveDb,
  TARGET_CURVE_OPTIONS,
} from '../dsp/targetCurves';
import { FONTS } from '../theme';
import { CustomTargetPoint, TargetCurveId } from '../types';
import { EditPencilIcon } from './VectorIcons';

interface TargetCurvePreviewProps {
  targetCurveId: TargetCurveId;
  customPoints: CustomTargetPoint[];
  onEditCustom?: () => void;
}

const PREVIEW_FREQS = (() => {
  const arr: number[] = [];
  const n = 64;
  for (let i = 0; i < n; i++) {
    arr.push(20 * Math.pow(1000, i / (n - 1)));
  }
  return arr;
})();

export const TargetCurvePreview: React.FC<TargetCurvePreviewProps> = ({
  targetCurveId,
  customPoints,
  onEditCustom,
}) => {
  const { colors } = useApp();
  const [width, setWidth] = useState(320);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 60 && Math.abs(w - width) > 2) {
      setWidth(w);
    }
  };

  const meta =
    TARGET_CURVE_OPTIONS.find(t => t.id === targetCurveId) ??
    TARGET_CURVE_OPTIONS[0];

  const points = useMemo(
    () =>
      PREVIEW_FREQS.map(f => ({
        freqHz: f,
        db: evaluateTargetCurveDb(targetCurveId, f, customPoints),
      })),
    [targetCurveId, customPoints],
  );

  const height = 104;
  const padL = 28;
  const padR = 12;
  const padT = 12;
  const padB = 20;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = height - padT - padB;

  const minDb = -12;
  const maxDb = 12;
  const logMin = Math.log10(20);
  const logSpan = Math.log10(20000) - logMin;

  const mapX = (f: number) =>
    padL + ((Math.log10(Math.max(20, Math.min(20000, f))) - logMin) / logSpan) * plotW;
  const mapY = (db: number) => {
    const c = Math.max(minDb, Math.min(maxDb, db));
    return padT + plotH - ((c - minDb) / (maxDb - minDb)) * plotH;
  };

  const lineCoords = points.map(
    p => `${mapX(p.freqHz).toFixed(1)},${mapY(p.db).toFixed(1)}`,
  );
  const strokePath = `M ${lineCoords[0]} L ${lineCoords.slice(1).join(' L ')}`;
  const areaPath = `${strokePath} L ${mapX(20000).toFixed(1)},${(
    padT + plotH
  ).toFixed(1)} L ${mapX(20).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  return (
    <View style={styles.wrap}>
      <View style={styles.metaHeader}>
        <Text
          style={[styles.descText, { color: colors.textMuted }]}
          numberOfLines={1}
        >
          {meta.description}
        </Text>
        {targetCurveId === 'custom' && onEditCustom ? (
          <TouchableOpacity
            onPress={onEditCustom}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.editAction}
          >
            <EditPencilIcon size={12} color={colors.primary} />
            <Text style={[styles.editActionText, { color: colors.primary }]}>
              EDIT CURVE
            </Text>
          </TouchableOpacity>
        ) : (
          <Text style={[styles.rangeText, { color: colors.textSecondary }]}>
            20 Hz – 20 kHz
          </Text>
        )}
      </View>

      <View
        onLayout={onLayout}
        style={[
          styles.chartBox,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
      >
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id="targetPrevGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={colors.accentBlue} stopOpacity="0.24" />
              <Stop offset="100%" stopColor={colors.accentBlue} stopOpacity="0.0" />
            </LinearGradient>
          </Defs>

          {[10, 0, -10].map(dbVal => {
            const y = mapY(dbVal);
            return (
              <React.Fragment key={`y-${dbVal}`}>
                <Line
                  x1={padL}
                  y1={y}
                  x2={padL + plotW}
                  y2={y}
                  stroke={colors.chartGrid}
                  strokeWidth={1}
                  strokeDasharray={dbVal === 0 ? '3,3' : undefined}
                />
                <SvgText
                  x={padL - 5}
                  y={y + 3}
                  fontSize={9}
                  fontFamily={FONTS.medium}
                  fill={colors.textMuted}
                  textAnchor="end"
                >
                  {dbVal > 0 ? `+${dbVal}` : `${dbVal}`}
                </SvgText>
              </React.Fragment>
            );
          })}

          {[
            { f: 20, label: '20' },
            { f: 100, label: '100' },
            { f: 1000, label: '1k' },
            { f: 20000, label: '20k' },
          ].map(tick => (
            <SvgText
              key={`x-${tick.f}`}
              x={mapX(tick.f)}
              y={padT + plotH + 13}
              fontSize={9}
              fontFamily={FONTS.medium}
              fill={colors.textMuted}
              textAnchor={
                tick.f === 20 ? 'start' : tick.f === 20000 ? 'end' : 'middle'
              }
            >
              {tick.label}
            </SvgText>
          ))}

          <Path d={areaPath} fill="url(#targetPrevGrad)" />
          <Path
            d={strokePath}
            stroke={colors.accentBlue}
            strokeWidth={2.2}
            fill="none"
          />
        </Svg>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    marginTop: 8,
  },
  metaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    gap: 10,
  },
  descText: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 11.5,
  },
  rangeText: {
    fontFamily: FONTS.semiBold,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  editAction: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  editActionText: {
    fontFamily: FONTS.bold,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  chartBox: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
});
