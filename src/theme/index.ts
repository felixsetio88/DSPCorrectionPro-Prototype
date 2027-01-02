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
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  onPrimary: string;
  primaryMuted: string;
  emerald: string;
  emeraldMuted: string;
  accentBlue: string;
  accentBlueMuted: string;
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
  bg: '#0A0A0C',
  surface: '#141417',
  surfaceElevated: '#1C1C21',
  surfaceMuted: '#101013',
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.16)',
  text: '#F5F5F7',
  textSecondary: '#B4B4BC',
  textMuted: '#8E8E93',
  primary: '#F59E0B',
  onPrimary: '#0A0A0C',
  primaryMuted: 'rgba(245, 158, 11, 0.14)',
  emerald: '#22C55E',
  emeraldMuted: 'rgba(34, 197, 94, 0.14)',
  accentBlue: '#38BDF8',
  accentBlueMuted: 'rgba(56, 189, 248, 0.14)',
  warning: '#F59E0B',
  warningBg: 'rgba(245, 158, 11, 0.12)',
  danger: '#EF4444',
  dangerBg: 'rgba(239, 68, 68, 0.14)',
  success: '#22C55E',
  successBg: 'rgba(34, 197, 94, 0.14)',
  chartGrid: 'rgba(255, 255, 255, 0.07)',
  chartBefore: '#EF4444',
  chartAfter: '#22C55E',
  chartProjected: '#22C55E',
  chartTarget: '#38BDF8',
};

export const LIGHT_COLORS: ThemeColors = {
  mode: 'light',
  bg: '#F5F5F7',
  surface: '#FFFFFF',
  surfaceElevated: '#EFEFF4',
  surfaceMuted: '#EAEAEF',
  border: 'rgba(10, 10, 12, 0.09)',
  borderStrong: 'rgba(10, 10, 12, 0.18)',
  text: '#0A0A0C',
  textSecondary: '#3F3F46',
  textMuted: '#6E6E77',
  primary: '#F59E0B',
  onPrimary: '#0A0A0C',
  primaryMuted: 'rgba(245, 158, 11, 0.15)',
  emerald: '#16A34A',
  emeraldMuted: 'rgba(22, 163, 74, 0.12)',
  accentBlue: '#0284C7',
  accentBlueMuted: 'rgba(2, 132, 199, 0.12)',
  warning: '#D97706',
  warningBg: 'rgba(217, 119, 6, 0.12)',
  danger: '#DC2626',
  dangerBg: 'rgba(220, 38, 38, 0.11)',
  success: '#16A34A',
  successBg: 'rgba(22, 163, 74, 0.12)',
  chartGrid: 'rgba(10, 10, 12, 0.07)',
  chartBefore: '#EF4444',
  chartAfter: '#16A34A',
  chartProjected: '#16A34A',
  chartTarget: '#0284C7',
};

export function getThemeColors(mode: ThemeMode): ThemeColors {
  return mode === 'light' ? LIGHT_COLORS : DARK_COLORS;
}
