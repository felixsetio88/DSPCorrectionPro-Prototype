import { ThemeMode } from '../types';

export const FONTS = {
  regular: 'Poppins-Regular',
  medium: 'Poppins-Medium',
  semiBold: 'Poppins-SemiBold',
  bold: 'Poppins-Bold',
} as const;

export interface ThemeColors {
  mode: ThemeMode;
  bg: string;
  surface: string;
  surfaceElevated: string;
  surfaceMuted: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryMuted: string;
  accentBlue: string;
  warning: string;
  warningBg: string;
  danger: string;
  dangerBg: string;
  success: string;
  successBg: string;
  chartGrid: string;
  chartBefore: string;
  chartAfter: string;
  chartProjected: string;
  chartTarget: string;
}

export const DARK_COLORS: ThemeColors = {
  mode: 'dark',
  bg: '#090D14',
  surface: '#121926',
  surfaceElevated: '#182234',
  surfaceMuted: '#0E1420',
  border: '#223049',
  text: '#F3F6FC',
  textSecondary: '#A8B5CC',
  textMuted: '#687792',
  primary: '#14D99B',
  primaryMuted: 'rgba(20, 217, 155, 0.14)',
  accentBlue: '#38BDF8',
  warning: '#FBBF24',
  warningBg: 'rgba(251, 191, 36, 0.14)',
  danger: '#F87171',
  dangerBg: 'rgba(248, 113, 113, 0.15)',
  success: '#14D99B',
  successBg: 'rgba(20, 217, 155, 0.14)',
  chartGrid: '#1E2A3F',
  chartBefore: '#F87171',
  chartAfter: '#14D99B',
  chartProjected: '#38BDF8',
  chartTarget: '#FBBF24',
};

export const LIGHT_COLORS: ThemeColors = {
  mode: 'light',
  bg: '#F3F6FB',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',
  surfaceMuted: '#E9EEF6',
  border: '#D6DFEC',
  text: '#0F172A',
  textSecondary: '#475569',
  textMuted: '#7C8BA1',
  primary: '#059669',
  primaryMuted: 'rgba(5, 150, 105, 0.12)',
  accentBlue: '#0284C7',
  warning: '#D97706',
  warningBg: 'rgba(217, 119, 6, 0.12)',
  danger: '#DC2626',
  dangerBg: 'rgba(220, 38, 38, 0.11)',
  success: '#059669',
  successBg: 'rgba(5, 150, 105, 0.12)',
  chartGrid: '#E2E8F0',
  chartBefore: '#EF4444',
  chartAfter: '#059669',
  chartProjected: '#0284C7',
  chartTarget: '#D97706',
};

export function getThemeColors(mode: ThemeMode): ThemeColors {
  return mode === 'light' ? LIGHT_COLORS : DARK_COLORS;
}
