import React, { useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { DropdownField } from '../components/DropdownField';
import { PrecisionSlider } from '../components/PrecisionSlider';
import { SegmentedControl } from '../components/SegmentedControl';
import { TopHeader } from '../components/TopHeader';
import { CheckCircleIcon, RefreshIcon } from '../components/VectorIcons';
import { useApp } from '../context/AppContext';
import { speedOfSoundCmPerMs } from '../dsp/timeAlignment';
import { celsiusToFahrenheit } from '../services/storage';
import { FONTS } from '../theme';
import {
  DistanceUnit,
  DriverSide,
  TemperatureUnit,
  ThemeMode,
} from '../types';

export const SettingsScreen: React.FC = () => {
  const {
    colors,
    themeMode,
    setThemeMode,
    preferences,
    updatePreferences,
    routeInfo,
    refreshAudioRoutes,
    selectMicrophone,
    activeMicCalibration,
    importCalibrationForActiveMic,
    clearCalibrationFileForActiveMic,
  } = useApp();

  const [isSliding, setIsSliding] = useState(false);
  const [draftTempC, setDraftTempC] = useState(preferences.ambientTempC);
  const [calFeedback, setCalFeedback] = useState<string | null>(null);

  useEffect(() => {
    setDraftTempC(preferences.ambientTempC);
  }, [preferences.ambientTempC]);

  const micOptions = useMemo(() => {
    const inputs = routeInfo?.inputs ?? [];
    if (inputs.length === 0) {
      return [
        {
          value: 'default',
          label: routeInfo?.selectedInputName ?? 'Internal Microphone',
          subtitle: 'Default hardware audio input',
        },
      ];
    }
    return inputs.map(inp => ({
      value: inp.id,
      label: `${inp.name} (${inp.category.toUpperCase()})`,
      subtitle:
        inp.category === 'usb' || inp.category === 'wired'
          ? 'External wired measurement route'
          : inp.category === 'bluetooth'
          ? 'Bluetooth route — wired recommended for timing'
          : 'Built-in device microphone',
    }));
  }, [routeInfo]);

  const selectedMicValue =
    routeInfo?.selectedInputId ?? micOptions[0]?.value ?? 'default';

  const tempDisplay =
    preferences.temperatureUnit === 'F'
      ? `${Math.round(celsiusToFahrenheit(draftTempC))} °F`
      : `${Math.round(draftTempC)} °C`;

  const soundSpeed = (speedOfSoundCmPerMs(draftTempC) * 10).toFixed(1);

  const handleLoadCal = async () => {
    const res = await importCalibrationForActiveMic();
    if (res.message !== 'Cancelled') {
      setCalFeedback(res.message);
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <TopHeader title="Settings" hideMicPill />

      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        scrollEnabled={!isSliding}
        keyboardShouldPersistTaps="handled"
      >
        {/* Theme Mode */}
        <Text
          style={[
            styles.microLabel,
            { color: colors.textMuted, marginTop: 4 },
          ]}
        >
          APPEARANCE
        </Text>
        <SegmentedControl<ThemeMode>
          value={themeMode}
          onChange={setThemeMode}
          options={[
            { value: 'dark', label: 'DARK (MATTE)' },
            { value: 'light', label: 'LIGHT' },
          ]}
        />

        {/* Driver Side LHD / RHD */}
        <Text style={[styles.microLabel, { color: colors.textMuted }]}>
          DRIVER POSITION (CABIN DIAGRAM)
        </Text>
        <SegmentedControl<DriverSide>
          value={preferences.driverSide}
          onChange={driverSide => updatePreferences({ driverSide })}
          options={[
            { value: 'LHD', label: 'LHD (LEFT DRIVER)' },
            { value: 'RHD', label: 'RHD (RIGHT DRIVER)' },
          ]}
        />

        {/* Distance Units */}
        <Text style={[styles.microLabel, { color: colors.textMuted }]}>
          DISTANCE UNITS
        </Text>
        <SegmentedControl<DistanceUnit>
          value={preferences.distanceUnit}
          onChange={distanceUnit => updatePreferences({ distanceUnit })}
          options={[
            { value: 'cm', label: 'CENTIMETERS (CM)' },
            { value: 'in', label: 'INCHES (IN)' },
          ]}
        />

        {/* Ambient Temperature */}
        <View style={styles.sectionHeaderRow}>
          <Text
            style={[
              styles.microLabel,
              { color: colors.textMuted, marginTop: 0, marginBottom: 0 },
            ]}
          >
            CABIN TEMPERATURE
          </Text>
          <Text style={[styles.tempReadout, { color: colors.primary }]}>
            {tempDisplay} · {soundSpeed} m/s
          </Text>
        </View>

        <SegmentedControl<TemperatureUnit>
          value={preferences.temperatureUnit}
          onChange={temperatureUnit => updatePreferences({ temperatureUnit })}
          options={[
            { value: 'C', label: 'CELSIUS (°C)' },
            { value: 'F', label: 'FAHRENHEIT (°F)' },
          ]}
        />

        <View style={styles.sliderWithStepRow}>
          <TouchableOpacity
            onPress={() => {
              const next = Math.max(-10, draftTempC - 1);
              setDraftTempC(next);
              updatePreferences({ ambientTempC: next });
            }}
            style={[
              styles.stepBtn,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <Text style={[styles.stepBtnText, { color: colors.text }]}>
              -1°
            </Text>
          </TouchableOpacity>
          <View style={styles.sliderFlex}>
            <PrecisionSlider
              min={-10}
              max={45}
              step={1}
              value={draftTempC}
              onChange={setDraftTempC}
              onChangeComplete={ambientTempC =>
                updatePreferences({ ambientTempC })
              }
              onSlidingStateChange={setIsSliding}
              leftLabel={
                preferences.temperatureUnit === 'F' ? '14 °F' : '-10 °C'
              }
              centerLabel={
                preferences.temperatureUnit === 'F' ? '68 °F' : '20 °C'
              }
              rightLabel={
                preferences.temperatureUnit === 'F' ? '113 °F' : '45 °C'
              }
            />
          </View>
          <TouchableOpacity
            onPress={() => {
              const next = Math.min(45, draftTempC + 1);
              setDraftTempC(next);
              updatePreferences({ ambientTempC: next });
            }}
            style={[
              styles.stepBtn,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <Text style={[styles.stepBtnText, { color: colors.text }]}>
              +1°
            </Text>
          </TouchableOpacity>
        </View>

        {/* Microphone & Calibration Manager */}
        <View style={[styles.divider, { backgroundColor: colors.border }]} />
        <View style={styles.sectionHeaderRow}>
          <Text
            style={[
              styles.microLabel,
              { color: colors.textMuted, marginTop: 0, marginBottom: 0 },
            ]}
          >
            MICROPHONE & CALIBRATION
          </Text>
          <TouchableOpacity
            onPress={refreshAudioRoutes}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.inlineAction}
          >
            <RefreshIcon size={13} color={colors.primary} />
            <Text style={[styles.inlineActionText, { color: colors.primary }]}>
              REFRESH
            </Text>
          </TouchableOpacity>
        </View>

        <DropdownField
          value={selectedMicValue}
          options={micOptions}
          onSelect={id => selectMicrophone(id)}
          modalTitle="Select Input Microphone"
        />

        <View
          style={[
            styles.calRow,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <View style={styles.calFileLeft}>
            <CheckCircleIcon
              size={16}
              color={
                activeMicCalibration?.calFileName
                  ? colors.emerald
                  : colors.textMuted
              }
            />
            <Text
              style={[
                styles.calFileName,
                {
                  color: activeMicCalibration?.calFileName
                    ? colors.text
                    : colors.textMuted,
                },
              ]}
              numberOfLines={1}
            >
              {activeMicCalibration?.calFileName ?? 'No calibration file'}
            </Text>
          </View>

          <View style={styles.calActions}>
            <TouchableOpacity onPress={handleLoadCal} style={styles.calBtnHit}>
              <Text style={[styles.calLoadText, { color: colors.text }]}>
                LOAD
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={async () => {
                await clearCalibrationFileForActiveMic();
                setCalFeedback('Cleared frequency calibration file');
              }}
              disabled={!activeMicCalibration?.calFileName}
              style={styles.calBtnHit}
            >
              <Text
                style={[
                  styles.calClearText,
                  {
                    color: activeMicCalibration?.calFileName
                      ? colors.textMuted
                      : colors.borderStrong,
                  },
                ]}
              >
                CLEAR
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <Text style={[styles.offsetMeta, { color: colors.textMuted }]}>
          SPL Offset:{' '}
          {(activeMicCalibration?.splOffsetDb ?? 0) >= 0 ? '+' : ''}
          {(activeMicCalibration?.splOffsetDb ?? 0).toFixed(1)} dB · Sample
          Rate:{' '}
          {routeInfo ? `${(routeInfo.sampleRate / 1000).toFixed(1)} kHz` : '--'}
        </Text>

        {calFeedback ? (
          <Text style={[styles.feedbackText, { color: colors.emerald }]}>
            {calFeedback}
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 32,
  },
  microLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
    textTransform: 'uppercase',
    marginTop: 18,
    marginBottom: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 18,
    marginBottom: 8,
  },
  tempReadout: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  sliderWithStepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 10,
  },
  sliderFlex: {
    flex: 1,
  },
  stepBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  stepBtnText: {
    fontFamily: FONTS.semiBold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginTop: 20,
  },
  inlineAction: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 4,
  },
  inlineActionText: {
    fontFamily: FONTS.bold,
    fontSize: 10.5,
    letterSpacing: 0.8,
  },
  calRow: {
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  calFileLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  calFileName: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 12.5,
  },
  calActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  calBtnHit: {
    minHeight: 44,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calLoadText: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  calClearText: {
    fontFamily: FONTS.semiBold,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  offsetMeta: {
    fontFamily: FONTS.regular,
    fontSize: 11.5,
    marginTop: 8,
    fontVariant: ['tabular-nums'],
  },
  feedbackText: {
    fontFamily: FONTS.medium,
    fontSize: 11.5,
    marginTop: 6,
  },
});
