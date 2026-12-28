import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { REMOTE_PUSH_KEY } from './localAlerts';
import { supabase } from './supabase';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function ensureChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('alerts', {
    name: 'Family alerts',
    description: 'Arrivals, departures, check-ins and messages',
    importance: AndroidImportance.HIGH,
    vibrationPattern: [0, 200, 150, 200],
    lightColor: '#4F46E5',
  });
  await Notifications.setNotificationChannelAsync('sos', {
    name: 'SOS emergencies',
    description: 'Emergency alerts from your family',
    importance: AndroidImportance.MAX,
    vibrationPattern: [0, 500, 250, 500, 250, 500],
    lightColor: '#EF4444',
    bypassDnd: true,
  });
}

export async function getNotificationStatus(): Promise<'granted' | 'denied' | 'undetermined'> {
  const s = await Notifications.getPermissionsAsync();
  // Android says "denied" before anyone has been asked; while it still lets us ask, ask in the app
  if (s.status === 'denied' && s.canAskAgain) return 'undetermined';
  return s.status as 'granted' | 'denied' | 'undetermined';
}

export async function requestNotifications(): Promise<boolean> {
  await ensureChannels();
  const existing = await Notifications.getPermissionsAsync();
  if (existing.status === 'granted') return true;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.status === 'granted';
}

/** Register this device's Expo push token for the signed-in user. */
export async function registerPushToken(userId: string): Promise<string | null> {
  if (!Device.isDevice || Platform.OS === 'web') return null;
  await ensureChannels();
  const perm = await Notifications.getPermissionsAsync();
  if (perm.status !== 'granted') return null;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) {
    // No Expo/Firebase push configured: alerts are delivered by the local poller (localAlerts.ts).
    await AsyncStorage.setItem(REMOTE_PUSH_KEY, '0');
    return null;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
      await supabase.from('push_tokens').upsert(
        { token, user_id: userId, platform: Platform.OS, updated_at: new Date().toISOString() },
        { onConflict: 'token' },
      );
      await AsyncStorage.setItem(REMOTE_PUSH_KEY, '1');
      return token;
    } catch {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  return null;
}

export async function unregisterPushToken(): Promise<void> {
  try {
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId || !Device.isDevice) return;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await supabase.from('push_tokens').delete().eq('token', token);
  } catch {
    // ignore
  }
}
