/**
 * One account on two phones (not announced in the app). Only the account's
 * active phone shares location. A phone signed in second can replace the first
 * or wait on standby; a standby phone takes over with one tap, silently.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { useSyncExternalStore } from 'react';
import { supabase } from './supabase';

const ID_KEY = 'fh.deviceId.v1';
const STANDBY_KEY = 'fh.deviceStandby.v1';
const registeredKey = (uid: string) => `fh.deviceRegistered.${uid}`;
const decidedKey = (uid: string) => `fh.deviceDecided.${uid}`;

export type DeviceState = 'unknown' | 'active' | 'standby' | 'removed';
type Info = { state: DeviceState; activeLabel: string | null; askChoice: boolean };

let info: Info = { state: 'unknown', activeLabel: null, askChoice: false };
const ls = new Set<() => void>();
const set = (p: Partial<Info>) => {
  info = { ...info, ...p };
  ls.forEach((l) => l());
};
const store = {
  get: () => info,
  subscribe: (l: () => void) => {
    ls.add(l);
    return () => ls.delete(l);
  },
};
export const useDevice = () => useSyncExternalStore(store.subscribe, store.get);

let cachedId: string | null = null;
export async function deviceId(): Promise<string> {
  if (cachedId) return cachedId;
  let id = await AsyncStorage.getItem(ID_KEY).catch(() => null);
  if (!id) {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    await AsyncStorage.setItem(ID_KEY, id).catch(() => undefined);
  }
  cachedId = id;
  return id;
}

export function deviceLabel(): string {
  const k = (Platform.constants ?? {}) as { Manufacturer?: string; Model?: string; Brand?: string };
  const brand = k.Manufacturer ?? k.Brand ?? '';
  const model = k.Model ?? '';
  const name = model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
  return name || (Platform.OS === 'ios' ? 'iPhone' : 'Phone');
}

/** true when this phone must not share location (another phone of the account is active) */
export async function isStandby(): Promise<boolean> {
  return (await AsyncStorage.getItem(STANDBY_KEY).catch(() => null)) === '1';
}
export async function setStandby(on: boolean) {
  await AsyncStorage.setItem(STANDBY_KEY, on ? '1' : '0').catch(() => undefined);
}

/** Ask the server where this phone stands; call on open and when coming back to the app. */
export async function checkDevice(uid: string): Promise<DeviceState> {
  try {
    const registered = (await AsyncStorage.getItem(registeredKey(uid))) === '1';
    const { data, error } = await supabase.rpc('device_status', { p_device: await deviceId(), p_label: deviceLabel(), p_registered: registered });
    if (error || !data) return info.state;
    const r = data as { state: DeviceState; new?: boolean; active_label?: string | null };
    if (r.state !== 'removed') await AsyncStorage.setItem(registeredKey(uid), '1');
    await setStandby(r.state !== 'active');
    const decided = (await AsyncStorage.getItem(decidedKey(uid))) === '1';
    set({ state: r.state, activeLabel: r.active_label ?? null, askChoice: r.state === 'standby' && !decided });
    return r.state;
  } catch {
    return info.state;
  }
}

/** One tap: make this phone the active one (replace = forget the other phones). */
export async function switchToThisPhone(uid: string, replace = false): Promise<void> {
  const { error } = await supabase.rpc('use_this_device', { p_device: await deviceId(), p_replace: replace });
  if (error) throw error;
  await AsyncStorage.setItem(decidedKey(uid), '1');
  await setStandby(false);
  set({ state: 'active', askChoice: false });
}

/** Keep this phone as the spare one. */
export async function keepAsSecondPhone(uid: string) {
  await AsyncStorage.setItem(decidedKey(uid), '1');
  set({ askChoice: false });
}

/** a location upload told us this phone isn't the active one any more */
export function markFromServer(state: 'standby' | 'removed') {
  setStandby(true);
  if (info.state !== state) set({ state });
}

export async function forgetDevice(uid: string) {
  await AsyncStorage.multiRemove([registeredKey(uid), decidedKey(uid), STANDBY_KEY]).catch(() => undefined);
  set({ state: 'unknown', activeLabel: null, askChoice: false });
}
