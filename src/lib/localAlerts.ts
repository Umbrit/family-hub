/**
 * Push without Firebase.
 *
 * Every family alert is written to the `notifications` table by the backend.
 * When this device has no remote push token (no Firebase/Expo push configured),
 * Android's sharing service (nativeSharing.ts) fetches new alerts and shows them as
 * normal phone notifications. This file covers the times that service is off
 * (sharing paused, second phone) while the app is open. Zero accounts, zero cost.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { native } from './nativeSharing';
import { ensureServerConfig, supabase } from './supabase';

const SEEN_KEY = 'fh.localAlerts.seenAt';
export const REMOTE_PUSH_KEY = 'fh.remotePush';
const MIN_GAP_MS = 15_000;
const MAX_AGE_MS = 30 * 60 * 1000; // never surface stale alerts

let last = 0;
let running: Promise<void> | null = null;

export function deliverLocalNotifications(force = false): Promise<void> {
  const now = Date.now();
  if (running) return running;
  if (!force && now - last < MIN_GAP_MS) return Promise.resolve();
  last = now;
  running = run().finally(() => {
    running = null;
  });
  return running;
}

async function run(): Promise<void> {
  if ((await AsyncStorage.getItem(REMOTE_PUSH_KEY)) === '1') return; // real push handles it
  if (native) {
    const s = await native.status().catch(() => null);
    if (s?.enabled && s.running) {
      await AsyncStorage.setItem(SEEN_KEY, new Date().toISOString()); // the service shows these; don't repeat them later
      return;
    }
  }
  if (!(await ensureServerConfig())) return;
  const { data: auth } = await supabase.auth.getSession();
  const uid = auth.session?.user.id;
  if (!uid) return;

  let seen = await AsyncStorage.getItem(SEEN_KEY);
  if (!seen) {
    // first run: start from now, don't replay history
    await AsyncStorage.setItem(SEEN_KEY, new Date().toISOString());
    return;
  }

  const { data, error } = await supabase
    .from('notifications')
    .select('id,kind,title,body,data,created_at')
    .eq('user_id', uid)
    .gt('created_at', seen)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error || !data?.length) return;

  for (const n of data as { id: string; kind: string; title: string; body: string; data: Record<string, unknown>; created_at: string }[]) {
    seen = n.created_at;
    if (Date.now() - new Date(n.created_at).getTime() > MAX_AGE_MS) continue;
    await Notifications.scheduleNotificationAsync({
      identifier: n.id,
      content: {
        title: n.title,
        body: n.body,
        data: { ...n.data, kind: n.kind },
        sound: 'default',
        priority: n.kind === 'sos' ? Notifications.AndroidNotificationPriority.MAX : Notifications.AndroidNotificationPriority.HIGH,
      },
      trigger: { channelId: n.kind === 'sos' ? 'sos' : 'alerts' },
    }).catch(() => undefined);
  }
  await AsyncStorage.setItem(SEEN_KEY, seen);
}
