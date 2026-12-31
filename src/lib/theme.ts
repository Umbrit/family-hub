import { useColorScheme } from 'react-native';

const light = {
  primary: '#4F46E5',
  primaryDark: '#3730A3',
  primarySoft: '#EEF2FF',
  accent: '#10B981',
  danger: '#EF4444',
  dangerSoft: '#FEE2E2',
  warning: '#F59E0B',
  bg: '#F4F5FA',
  card: '#FFFFFF',
  text: '#111827',
  textMuted: '#6B7280',
  border: '#E5E7EB',
  input: '#EFF1F6',
  onPrimary: '#FFFFFF',
};

export type Colors = typeof light;

const dark: Colors = {
  primary: '#818CF8',
  primaryDark: '#6366F1',
  primarySoft: '#1E1B4B',
  accent: '#34D399',
  danger: '#F87171',
  dangerSoft: '#450A0A',
  warning: '#FBBF24',
  bg: '#0B0F19',
  card: '#151A26',
  text: '#F9FAFB',
  textMuted: '#9CA3AF',
  border: '#262C3A',
  input: '#1F2533',
  onPrimary: '#FFFFFF',
};

export function useColors(): Colors {
  return useColorScheme() === 'dark' ? dark : light;
}

export const AVATAR_COLORS = ['#6C5CE7', '#00B894', '#E17055', '#0984E3', '#E84393', '#FDCB6E', '#00CEC9', '#D63031'];

export const PLACE_ICONS = [
  'home', 'school', 'briefcase', 'cart', 'barbell', 'restaurant', 'medkit', 'football', 'library', 'airplane', 'heart', 'star',
] as const;
export type PlaceIcon = (typeof PLACE_ICONS)[number];

export const radius = { sm: 10, md: 18, lg: 24, xl: 28, pill: 999 };
