import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  G,
  Line,
  Path,
  Rect,
  Text as SvgText,
  TSpan,
} from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { formatDistanceFromCm } from '../services/storage';
import { FONTS } from '../theme';
import {
  ChannelTimingMeasurement,
  DriverSide,
  SpeakerChannelId,
} from '../types';

export type CabinMapDisplayMode = 'ms' | 'dist';

interface CarCabinDiagramProps {
  channels: Partial<Record<SpeakerChannelId, ChannelTimingMeasurement>>;
  hasSubwoofer: boolean;
  rearEnabled?: boolean;
  activeChannels?: SpeakerChannelId[];
  displayMode?: CabinMapDisplayMode;
  polarityPhase?: 0 | 180 | null;
  driverSideOverride?: DriverSide;
}

export const CarCabinDiagram: React.FC<CarCabinDiagramProps> = ({
  channels,
  hasSubwoofer,
  rearEnabled = true,
  activeChannels = [],
  displayMode = 'ms',
  polarityPhase = null,
  driverSideOverride,
}) => {
  const { colors, preferences } = useApp();
  const driverSide = driverSideOverride ?? preferences.driverSide;
  const distUnit = preferences.distanceUnit;

  // ViewBox: 320 x 264 -> car centered at x = 160 (span 110 .. 210), giving generous 96px margins on both sides for non-overlapping badges
  const earX = driverSide === 'RHD' ? 181 : 139;
  const earY = 104;

  const formatPrimarySecondary = (m?: ChannelTimingMeasurement) => {
    if (!m) {
      return {
        primary: displayMode === 'ms' ? '-- ms' : `-- ${distUnit}`,
        secondary: displayMode === 'ms' ? `-- ${distUnit}` : '-- ms',
      };
    }
    const msText = `${m.delayToAddMs.toFixed(2)} ms`;
    const distText = formatDistanceFromCm(m.delayToAddCm, distUnit, 1);
    return displayMode === 'ms'
      ? { primary: msText, secondary: distText }
      : { primary: distText, secondary: msText };
  };

  const renderSideSpeaker = (
    id: 'FL' | 'FR' | 'RL' | 'RR',
    dotX: number,
    dotY: number,
    badgeX: number,
    badgeY: number,
    accentColor: string,
    enabled: boolean,
  ) => {
    if (!enabled) return null;
    const m = channels[id];
    const isActive = activeChannels.includes(id);
    const isMeasured = Boolean(m);
    const { primary, secondary } = formatPrimarySecondary(m);
    const isLeft = badgeX < 160;
    const lineStartX = isLeft ? badgeX + 86 : badgeX;

    return (
      <G key={id}>
        {/* Connector line from badge to speaker dot */}
        <Line
          x1={lineStartX}
          y1={badgeY + 17}
          x2={dotX}
          y2={dotY}
          stroke={isMeasured ? accentColor : colors.borderStrong}
          strokeWidth={1}
          opacity={0.55}
        />

        {/* Acoustic ray from speaker dot to EAR / MIC */}
        {isMeasured || isActive ? (
          <Line
            x1={dotX}
            y1={dotY}
            x2={earX}
            y2={earY}
            stroke={accentColor}
            strokeWidth={1}
            strokeDasharray="3,3"
            opacity={0.35}
          />
        ) : null}

        {/* Speaker Dot on Door */}
        <Circle
          cx={dotX}
          cy={dotY}
          r={isActive ? 7.5 : 5.5}
          fill={isMeasured || isActive ? accentColor : colors.surfaceElevated}
          stroke={isMeasured || isActive ? accentColor : colors.borderStrong}
          strokeWidth={1.5}
        />

        {/* Non-overlapping Delay Callout Card */}
        <Rect
          x={badgeX}
          y={badgeY}
          width={86}
          height={34}
          rx={7}
          fill={colors.surfaceElevated}
          stroke={isMeasured ? colors.borderStrong : colors.border}
          strokeWidth={1}
        />
        <SvgText
          x={badgeX + 8}
          y={badgeY + 14}
          fontSize={9}
          fontFamily={FONTS.bold}
          fill={colors.text}
        >
          {id}{' '}
          <TSpan
            fontSize={9}
            fontFamily={FONTS.bold}
            fill={isMeasured ? accentColor : colors.textMuted}
          >
            {primary}
          </TSpan>
        </SvgText>
        <SvgText
          x={badgeX + 8}
          y={badgeY + 26}
          fontSize={8}
          fontFamily={FONTS.medium}
          fill={colors.textMuted}
        >
          {secondary}
        </SvgText>
      </G>
    );
  };

  const subM = channels.SUB;
  const subText = (() => {
    if (!subM) {
      return `SUB -- ms`;
    }
    const base =
      displayMode === 'ms'
        ? `SUB ${subM.delayToAddMs.toFixed(2)} ms`
        : `SUB ${formatDistanceFromCm(subM.delayToAddCm, distUnit, 1)}`;
    return polarityPhase !== null ? `${base} · ${polarityPhase}°` : base;
  })();

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      <Svg width="100%" height={254} viewBox="0 0 320 258">
        {/* Car Exterior Body Outline */}
        <Path
          d="M 126 24 Q 160 16 194 24 Q 210 30 212 58 L 213 186 Q 211 212 192 217 Q 160 222 128 217 Q 109 212 107 186 L 108 58 Q 110 30 126 24 Z"
          fill={colors.bg}
          stroke={colors.borderStrong}
          strokeWidth={1.6}
        />

        {/* Windshield */}
        <Path
          d="M 118 54 Q 160 44 202 54 L 196 74 Q 160 68 124 74 Z"
          fill={colors.surface}
          stroke={colors.border}
          strokeWidth={1.1}
        />

        {/* Rear Window */}
        <Path
          d="M 122 174 Q 160 179 198 174 L 193 190 Q 160 195 127 190 Z"
          fill={colors.surface}
          stroke={colors.border}
          strokeWidth={1.1}
        />

        {/* Left Front Seat */}
        <Rect
          x={121}
          y={86}
          width={35}
          height={38}
          rx={8}
          fill={colors.surface}
          stroke={
            driverSide === 'LHD' ? colors.primary : colors.border
          }
          strokeWidth={driverSide === 'LHD' ? 1.3 : 1}
        />

        {/* Right Front Seat */}
        <Rect
          x={164}
          y={86}
          width={35}
          height={38}
          rx={8}
          fill={colors.surface}
          stroke={
            driverSide === 'RHD' ? colors.primary : colors.border
          }
          strokeWidth={driverSide === 'RHD' ? 1.3 : 1}
        />

        {/* Rear Seat Bench */}
        <Rect
          x={121}
          y={136}
          width={78}
          height={28}
          rx={7}
          fill={colors.surface}
          stroke={colors.border}
          strokeWidth={1}
        />

        {/* Driver EAR / MIC Marker (LHD or RHD) */}
        <Circle
          cx={earX}
          cy={earY}
          r={8}
          fill={colors.primary}
          opacity={0.22}
        />
        <Circle cx={earX} cy={earY} r={4} fill={colors.primary} />
        <SvgText
          x={earX}
          y={earY + 15}
          fontSize={6.8}
          fontFamily={FONTS.bold}
          fill={colors.primary}
          textAnchor="middle"
        >
          EAR / MIC
        </SvgText>

        {/* Door Speakers + Side Callout Badges */}
        {renderSideSpeaker('FL', 112, 72, 10, 48, colors.primary, true)}
        {renderSideSpeaker('FR', 208, 72, 224, 48, colors.primary, true)}
        {renderSideSpeaker(
          'RL',
          112,
          150,
          10,
          134,
          colors.accentBlue,
          rearEnabled,
        )}
        {renderSideSpeaker(
          'RR',
          208,
          150,
          224,
          134,
          colors.accentBlue,
          rearEnabled,
        )}

        {/* Subwoofer Trunk Pod & Bottom Badge */}
        {hasSubwoofer ? (
          <G>
            <Rect
              x={142}
              y={196}
              width={36}
              height={14}
              rx={5}
              fill={subM ? colors.emerald : colors.surfaceElevated}
              stroke={subM ? colors.emerald : colors.borderStrong}
              strokeWidth={1}
            />
            <SvgText
              x={160}
              y={205.5}
              fontSize={7.5}
              fontFamily={FONTS.bold}
              fill={subM ? '#04120A' : colors.textMuted}
              textAnchor="middle"
            >
              SUB
            </SvgText>

            <Rect
              x={98}
              y={225}
              width={124}
              height={24}
              rx={7}
              fill={colors.emeraldMuted}
              stroke={subM ? colors.emerald : colors.borderStrong}
              strokeWidth={1}
            />
            <SvgText
              x={160}
              y={240.5}
              fontSize={9}
              fontFamily={FONTS.bold}
              fill={subM ? colors.emerald : colors.textMuted}
              textAnchor="middle"
            >
              {subText}
            </SvgText>
          </G>
        ) : null}
      </Svg>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
