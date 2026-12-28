/**
 * Android's always-on sharing service (modules/family-location). It runs in its own process with
 * no JavaScript: it takes the fixes, uploads them, shows family alerts and rings the phone, and
 * restarts itself if Android ends it. The app only switches it on and off and asks how it's doing.
 */
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { deviceId } from './device';
import { serverConfig, supabase } from './supabase';

export type NativeStatus = {
  enabled: boolean;
  hasKey: boolean;
  running: boolean;
  offReason: string | null;
  queued: number;
  /** ms since epoch, 0 = never */
  lastOk: number;
  lastFix: number;
  lastError: string | null;
  state: string | null;
  unrestricted: boolean;
};
type NativeModule = {
  start(url: string, anon: string, key: string, saver: boolean): Promise<void>;
  stop(why: string): Promise<void>;
  forget(): Promise<void>;
  setOpen(open: boolean): Promise<void>;
  sync(): Promise<void>;
  status(): Promise<NativeStatus>;
  askUnrestricted(): Promise<void>;
};

export const native: NativeModule | null = Platform.OS === 'android' ? requireOptionalNativeModule<NativeModule>('FamilyLocation') : null;

const KEY_LOST = ['unknown', 'signed out'];

/** Switch the service on. Must be called while the app is on screen. */
export async function startNative(saver: boolean): Promise<void> {
  if (!native) throw new Error('no native service');
  const cfg = serverConfig();
  if (!cfg) throw new Error('no server config');
  const s = await native.status();
  // each phone has its own key; only fetched when there isn't a working one
  let key = '';
  if (!s.hasKey || (s.offReason && KEY_LOST.includes(s.offReason))) {
    const { data, error } = await supabase.rpc('device_key', { p_device: await deviceId() });
    if (error || typeof data !== 'string') throw error ?? new Error('no device key');
    key = data;
  }
  await native.start(cfg.url, cfg.key, key, saver);
}

/** Signing out: the key stops working and nothing of this account stays in the service. */
export async function forgetNative(): Promise<void> {
  if (!native) return;
  await native.forget();
  await supabase.rpc('forget_device_key', { p_device: await deviceId() });
}
