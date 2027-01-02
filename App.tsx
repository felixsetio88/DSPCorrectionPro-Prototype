import React from 'react';
import { StatusBar, StyleSheet } from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Polyline, Rect } from 'react-native-svg';
import { GearIcon } from './src/components/VectorIcons';
import { AppProvider, useApp } from './src/context/AppContext';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { RtaScreen } from './src/screens/RtaScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { SetupScreen } from './src/screens/SetupScreen';
import { SplScreen } from './src/screens/SplScreen';
import { FONTS } from './src/theme';
import { MainTabId } from './src/types';

const Tab = createBottomTabNavigator<Record<MainTabId, undefined>>();

const TabIcon: React.FC<{
  route: MainTabId;
  color: string;
  focused: boolean;
}> = ({ route, color, focused }) => {
  const sw = focused ? 2.0 : 1.7;
  switch (route) {
    case 'Setup':
      return (
        <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4 18h4M12 18h8M4 12h10M18 12h2M4 6h6M14 6h6"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <Circle cx="10" cy="18" r="2" stroke={color} strokeWidth={sw} />
          <Circle cx="16" cy="12" r="2" stroke={color} strokeWidth={sw} />
          <Circle cx="12" cy="6" r="2" stroke={color} strokeWidth={sw} />
        </Svg>
      );
    case 'RTA':
      return (
        <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
          <Rect x={3.5} y={13} width={2.8} height={7} rx={1.2} fill={color} />
          <Rect x={9} y={6} width={2.8} height={14} rx={1.2} fill={color} />
          <Rect x={14.5} y={10} width={2.8} height={10} rx={1.2} fill={color} />
          <Rect x={19.5} y={15} width={2.5} height={5} rx={1.2} fill={color} />
        </Svg>
      );
    case 'SPL':
      return (
        <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4.5 18.5a9 9 0 1115 0"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <Path
            d="M12 14l4.2-4.2"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <Circle cx="12" cy="14" r="1.8" fill={color} />
        </Svg>
      );
    case 'History':
      return (
        <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
          <Path
            d="M3 12a9 9 0 102.64-6.36L3 8"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Polyline
            points="3 3 3 8 8 8"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Polyline
            points="12 7.5 12 12 15 13.8"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case 'Settings':
      return <GearIcon size={20} color={color} strokeWidth={sw} />;
  }
};

const TAB_LABELS: Record<MainTabId, string> = {
  Setup: 'SETUP',
  RTA: 'RTA',
  SPL: 'SPL',
  History: 'HISTORY',
  Settings: 'SETTINGS',
};

const MainNavigator: React.FC = () => {
  const { colors, themeMode } = useApp();

  const navTheme = {
    ...(themeMode === 'dark' ? DarkTheme : DefaultTheme),
    colors: {
      ...(themeMode === 'dark' ? DarkTheme.colors : DefaultTheme.colors),
      background: colors.bg,
      card: colors.bg,
      border: colors.border,
      text: colors.text,
      primary: colors.primary,
    },
  };

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colors.bg }}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <StatusBar
        barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'}
        backgroundColor={colors.bg}
      />
      <NavigationContainer theme={navTheme}>
        <Tab.Navigator
          screenOptions={({ route }) => ({
            headerShown: false,
            tabBarLabel: TAB_LABELS[route.name as MainTabId],
            tabBarActiveTintColor: colors.primary,
            tabBarInactiveTintColor: colors.textMuted,
            tabBarStyle: {
              backgroundColor: colors.bg,
              borderTopColor: colors.border,
              borderTopWidth: StyleSheet.hairlineWidth,
              height: 58,
              paddingBottom: 6,
              paddingTop: 6,
              elevation: 0,
            },
            tabBarLabelStyle: {
              fontFamily: FONTS.semiBold,
              fontSize: 9.5,
              letterSpacing: 0.6,
            },
            tabBarIcon: ({ color, focused }) => (
              <TabIcon
                route={route.name as MainTabId}
                color={color}
                focused={focused}
              />
            ),
          })}
        >
          <Tab.Screen name="Setup" component={SetupScreen} />
          <Tab.Screen name="RTA" component={RtaScreen} />
          <Tab.Screen name="SPL" component={SplScreen} />
          <Tab.Screen name="History" component={HistoryScreen} />
          <Tab.Screen name="Settings" component={SettingsScreen} />
        </Tab.Navigator>
      </NavigationContainer>
    </SafeAreaView>
  );
};

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <MainNavigator />
      </AppProvider>
    </SafeAreaProvider>
  );
}
