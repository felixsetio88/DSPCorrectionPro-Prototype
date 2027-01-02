import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { CrossoverDiagram } from '../../components/CrossoverDiagram';
import { PinkNoiseLevelMeter } from '../../components/LevelMeter';
import { MicPlacementVisual } from '../../components/MicPlacementVisual';
import { useApp } from '../../context/AppContext';
import { FONTS } from '../../theme';
import { CrossoverRecommendation } from '../../types';
import { HairlineDivider, SetupStickyFooter } from './SetupSharedUI';

interface Step2CrossoverLevelProps {
  crossover: CrossoverRecommendation;
  levelSplDb: number;
  levelClipping: boolean;
  levelCheckRunning: boolean;
  step2Error: string | null;
  onTogglePinkNoise: () => void;
  onBack: () => void;
  onContinue: () => void;
}

export const Step2CrossoverLevel: React.FC<Step2CrossoverLevelProps> = ({
  crossover,
  levelSplDb,
  levelClipping,
  levelCheckRunning,
  step2Error,
  onTogglePinkNoise,
  onBack,
  onContinue,
}) => {
  const { colors } = useApp();

  return (
    <View style={styles.flexOne}>
      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <CrossoverDiagram crossover={crossover} />

        <HairlineDivider spacing={16} />

        <MicPlacementVisual />

        <HairlineDivider spacing={16} />

        {step2Error ? (
          <View
            style={[
              styles.errBanner,
              {
                backgroundColor: colors.dangerBg,
                borderColor: colors.danger,
              },
            ]}
          >
            <Text style={[styles.errText, { color: colors.danger }]}>
              {step2Error}
            </Text>
          </View>
        ) : null}

        <PinkNoiseLevelMeter
          currentSplDb={levelSplDb}
          isClipping={levelClipping}
          isRunning={levelCheckRunning}
          onTogglePlay={onTogglePinkNoise}
        />
      </ScrollView>

      <SetupStickyFooter
        onBack={onBack}
        onPrimary={onContinue}
        primaryLabel="Continue"
        primaryIcon="arrow"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 20,
  },
  errBanner: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
  },
  errText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    lineHeight: 17,
  },
});
