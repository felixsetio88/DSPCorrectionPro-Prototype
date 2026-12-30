import React from 'react';
import { StatusBar } from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { AppProvider, useApp } from './src/context/AppContext';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { RtaScreen } from './src/screens/RtaScreen';
import { SetupScreen } from './src/screens/SetupScreen';
import { SplScreen } from './src/screens/SplScreen';
import { FONTS } from './src/theme';
import { MainTabId } from './src/types';

const Tab = createBottomTabNavigator<Record<MainTabId, undefined>>();

const TabIcon: React.FC<{ route: MainTabId; color: string }> = ({
  route,
  color,
}) => {
  switch (route) {
    case 'Setup':
      return (
        <Svg width={21} height={21} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </Svg>
      );
    case 'RTA':
      return (
        <Svg width={21} height={21} viewBox="0 0 24 24" fill="none">
          <Rect x={3} y={12} width={3} height={8} rx={1} fill={color} />
          <Rect x={8.5} y={6} width={3} height={14} rx={1} fill={color} />
          <Rect x={14} y={9} width={3} height={11} rx={1} fill={color} />
          <Rect x={19.5} y={4} width={2.5} height={16} rx={1} fill={color} />
        </Svg>
      );
    case 'SPL':
      return (
        <Svg width={21} height={21} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 14a3 3 0 003-3V5a3 3 0 00-6 0v6a3 3 0 003 3z"
            stroke={color}
            strokeWidth={2}
          />
          <Path
            d="M19 11a7 7 0 01-14 0M12 18v3M8 21h8"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </Svg>
      );
    case 'History':
      return (
        <Svg width={21} height={21} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={2} />
          <Path
            d="M12 7v5l3.5 2"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </Svg>
      );
  }
};

const MainNavigator: React.FC = () => {
  const { colors, themeMode } = useApp();

  const navTheme = {
    ...(themeMode === 'dark' ? DarkTheme : DefaultTheme),
    colors: {
      ...(themeMode === 'dark' ? DarkTheme.colors : DefaultTheme.colors),
      background: colors.bg,
      card: colors.surface,
      border: colors.border,
      text: colors.text,
      primary: colors.primary,
    },
  };

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colors.bg }}
      edges={['top', 'left', 'right']}
    >
      <StatusBar
        barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'}
        backgroundColor={colors.bg}
      />
      <NavigationContainer theme={navTheme}>
        <Tab.Navigator
          screenOptions={({ route }) => ({
            headerShown: false,
            tabBarActiveTintColor: colors.primary,
            tabBarInactiveTintColor: colors.textMuted,
            tabBarStyle: {
              backgroundColor: colors.surface,
              borderTopColor: colors.border,
              borderTopWidth: 1,
              height: 62,
              paddingBottom: 8,
              paddingTop: 6,
            },
            tabBarLabelStyle: {
              fontFamily: FONTS.semiBold,
              fontSize: 11,
            },
            tabBarIcon: ({ color }) => (
              <TabIcon route={route.name as MainTabId} color={color} />
            ),
          })}
        >
          <Tab.Screen name="Setup" component={SetupScreen} />
          <Tab.Screen name="RTA" component={RtaScreen} />
          <Tab.Screen name="SPL" component={SplScreen} />
          <Tab.Screen name="History" component={HistoryScreen} />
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
