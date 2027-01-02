import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';

export type FaderTargetPosition = 'front' | 'rear' | 'center';

interface FaderGraphicProps {
  position: FaderTargetPosition;
  title?: string;
  caption?: string;
  variant?: 'hero' | 'sub_compact';
}

export const CenteredFaderMiniIcon: React.FC = () => {
  const { colors } = useApp();
  return (
    <View
      style={[
        styles.miniBox,
        {
          backgroundColor: colors.surface,
          borderColor: colors.borderStrong,
        },
      ]}
    >
      <Svg width={26} height={26} viewBox="0 0 28 28">
        <Line
          x1={14}
          y1={4}
          x2={14}
          y2={24}
          stroke={colors.borderStrong}
          strokeWidth={1.3}
        />
        <Line
          x1={4}
          y1={14}
          x2={24}
          y2={14}
          stroke={colors.borderStrong}
          strokeWidth={1.3}
        />
        <Circle cx={14} cy={14} r={5.5} fill={colors.primaryMuted} />
        <Circle cx={14} cy={14} r={2.8} fill={colors.primary} />
      </Svg>
    </View>
  );
};

export const FaderGraphic: React.FC<FaderGraphicProps> = ({
  position,
  title,
  caption,
  variant = 'hero',
}) => {
  const { colors } = useApp();

  if (variant === 'sub_compact') {
    return (
      <View style={styles.subCompactRow}>
        <Svg width={78} height={112} viewBox="0 0 78 112">
          <Rect
            x={4}
            y={4}
            width={70}
            height={104}
            rx={22}
            fill={colors.surface}
            stroke={colors.borderStrong}
            strokeWidth={1.4}
          />
          {/* Front anchor speakers (cool blue) */}
          <Circle cx={20} cy={27} r={4.5} fill={colors.accentBlue} />
          <Circle cx={58} cy={27} r={4.5} fill={colors.accentBlue} />

          {/* Rear trunk subwoofer pill (emerald) */}
          <Rect
            x={23}
            y={82}
            width={32}
            height={14}
            rx={5}
            fill={colors.emerald}
          />
          <SvgText
            x={39}
            y={92}
            fontSize={7.5}
            fontFamily={FONTS.bold}
            fill="#04120A"
            textAnchor="middle"
          >
            SUB
          </SvgText>
        </Svg>

        <View style={styles.subTextCol}>
          <Text style={[styles.microTitleLeft, { color: colors.textMuted }]}>
            {title ?? 'SUBWOOFER ALIGNMENT'}
          </Text>
          <Text style={[styles.subBodyText, { color: colors.text }]}>
            {caption ?? 'Return fader to Center. Uses 50–80 Hz tone.'}
          </Text>
        </View>
      </View>
    );
  }

  const isFront = position === 'front';
  const defaultTitle = isFront
    ? 'FADER POSITION · FULL FRONT'
    : position === 'rear'
    ? 'FADER POSITION · FULL REAR'
    : 'FADER POSITION · CENTER';

  const defaultCaption = isFront
    ? 'Set head unit fader to Full Front before measuring.'
    : position === 'rear'
    ? 'Set head unit fader to Full Rear, or skip if no rear speakers.'
    : 'Return head unit fader to Center.';

  return (
    <View style={styles.heroWrap}>
      <Text style={[styles.microTitleCenter, { color: colors.textMuted }]}>
        {title ?? defaultTitle}
      </Text>
      <Text style={[styles.heroCaption, { color: colors.textSecondary }]}>
        {caption ?? defaultCaption}
      </Text>

      <View style={styles.svgCenterWrap}>
        <Svg width={108} height={154} viewBox="0 0 108 154">
          <Defs>
            <RadialGradient id="amberSpeakerGlow" cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={colors.primary} stopOpacity="0.45" />
              <Stop offset="100%" stopColor={colors.primary} stopOpacity="0.0" />
            </RadialGradient>
          </Defs>

          {/* Top-down cabin capsule */}
          <Rect
            x={8}
            y={6}
            width={92}
            height={142}
            rx={28}
            fill={colors.surface}
            stroke={colors.borderStrong}
            strokeWidth={1.5}
          />

          {/* Front Speaker Pair */}
          {isFront || position === 'center' ? (
            <>
              <Circle cx={26} cy={40} r={15} fill="url(#amberSpeakerGlow)" />
              <Circle cx={82} cy={40} r={15} fill="url(#amberSpeakerGlow)" />
              <Circle cx={26} cy={40} r={6} fill={colors.primary} />
              <Circle cx={82} cy={40} r={6} fill={colors.primary} />
              <SvgText
                x={54}
                y={43}
                fontSize={8.5}
                fontFamily={FONTS.bold}
                fill={colors.text}
                textAnchor="middle"
              >
                FRONT
              </SvgText>
              <SvgText
                x={26}
                y={58}
                fontSize={8}
                fontFamily={FONTS.semiBold}
                fill={colors.textMuted}
                textAnchor="middle"
              >
                FL
              </SvgText>
              <SvgText
                x={82}
                y={58}
                fontSize={8}
                fontFamily={FONTS.semiBold}
                fill={colors.textMuted}
                textAnchor="middle"
              >
                FR
              </SvgText>
            </>
          ) : (
            <>
              <Circle
                cx={26}
                cy={38}
                r={5}
                fill="none"
                stroke={colors.borderStrong}
                strokeWidth={1.3}
              />
              <Circle
                cx={82}
                cy={38}
                r={5}
                fill="none"
                stroke={colors.borderStrong}
                strokeWidth={1.3}
              />
            </>
          )}

          {/* Rear Speaker Pair */}
          {position === 'rear' || position === 'center' ? (
            <>
              <Circle cx={26} cy={114} r={15} fill="url(#amberSpeakerGlow)" />
              <Circle cx={82} cy={114} r={15} fill="url(#amberSpeakerGlow)" />
              <Circle cx={26} cy={114} r={6} fill={colors.primary} />
              <Circle cx={82} cy={114} r={6} fill={colors.primary} />
              <SvgText
                x={54}
                y={117}
                fontSize={8.5}
                fontFamily={FONTS.bold}
                fill={colors.text}
                textAnchor="middle"
              >
                REAR
              </SvgText>
              <SvgText
                x={26}
                y={99}
                fontSize={8}
                fontFamily={FONTS.semiBold}
                fill={colors.textMuted}
                textAnchor="middle"
              >
                RL
              </SvgText>
              <SvgText
                x={82}
                y={99}
                fontSize={8}
                fontFamily={FONTS.semiBold}
                fill={colors.textMuted}
                textAnchor="middle"
              >
                RR
              </SvgText>
            </>
          ) : (
            <>
              <Circle
                cx={26}
                cy={116}
                r={5}
                fill="none"
                stroke={colors.borderStrong}
                strokeWidth={1.3}
              />
              <Circle
                cx={82}
                cy={116}
                r={5}
                fill="none"
                stroke={colors.borderStrong}
                strokeWidth={1.3}
              />
            </>
          )}
        </Svg>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  heroWrap: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  microTitleCenter: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
    textAlign: 'center',
  },
  heroCaption: {
    fontFamily: FONTS.regular,
    fontSize: 12.5,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 14,
  },
  svgCenterWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  subCompactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingVertical: 4,
  },
  subTextCol: {
    flex: 1,
  },
  microTitleLeft: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
    marginBottom: 4,
  },
  subBodyText: {
    fontFamily: FONTS.regular,
    fontSize: 13.5,
    lineHeight: 20,
  },
  miniBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
