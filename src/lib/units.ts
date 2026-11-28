/**
 * Distance / speed units. "Auto" follows where the phone is: UK time zone →
 * UK style (metres for short distances, miles and mph further), US (and
 * Liberia / Myanmar) → feet, miles and mph, everywhere else metric.
 * The choice is remembered per phone and can be changed in Settings.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

export type UnitSystem = 'metric' | 'uk' | 'us';
export type UnitChoice = 'auto' | UnitSystem;

export const UNIT_OPTIONS: { id: UnitChoice; label: string; hint: string }[] = [
  { id: 'auto', label: 'Automatic', hint: 'Based on where you are' },
  { id: 'metric', label: 'Metric', hint: 'm · km · km/h' },
  { id: 'uk', label: 'UK', hint: 'm · miles · mph' },
  { id: 'us', label: 'US', hint: 'ft · miles · mph' },
];

const UK_ZONES = /^(Europe\/(London|Belfast|Guernsey|Jersey|Isle_of_Man)|GB|GB-Eire)$/;

/** Pick units from the phone's time zone (set by the network, so it follows you) and region. */
export function detectUnits(timeZone: string, locale: string): UnitSystem {
  const region = (/[-_]([A-Za-z]{2})(?:[-_]|$)/.exec(locale)?.[1] ?? '').toUpperCase();
  if (UK_ZONES.test(timeZone)) return 'uk';
  const americas = /^(America\/|US\/|Pacific\/Honolulu)/.test(timeZone);
  if (region === 'US' && (americas || !timeZone)) return 'us';
  if (region === 'LR' || region === 'MM') return 'us';
  if (region === 'GB' && (!timeZone || /^Europe\//.test(timeZone))) return 'uk';
  return 'metric';
}

function deviceUnits(): UnitSystem {
  try {
    const o = Intl.DateTimeFormat().resolvedOptions();
    return detectUnits(o.timeZone ?? '', o.locale ?? '');
  } catch {
    return 'metric';
  }
}

const KEY = 'fh.units';
let choice: UnitChoice = 'auto';
const auto = deviceUnits();
const listeners = new Set<() => void>();
let loaded = false;

export function loadUnits() {
  if (loaded) return;
  loaded = true;
  AsyncStorage.getItem(KEY)
    .then((v) => {
      if (v === 'metric' || v === 'uk' || v === 'us') setChoice(v, false);
    })
    .catch(() => undefined);
}

function setChoice(v: UnitChoice, save: boolean) {
  if (v === choice) return;
  choice = v;
  if (save) AsyncStorage.setItem(KEY, v).catch(() => undefined);
  listeners.forEach((l) => l());
}

export const setUnits = (v: UnitChoice) => setChoice(v, true);
/** the units in use right now */
export const currentUnits = (): UnitSystem => (choice === 'auto' ? auto : choice);
export const autoUnits = () => auto;

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** re-render when the units change; returns the user's choice (may be 'auto') */
export function useUnitChoice(): UnitChoice {
  loadUnits();
  return useSyncExternalStore(subscribe, () => choice);
}

/** re-render when the units change; returns the units in use */
export function useUnits(): UnitSystem {
  loadUnits();
  return useSyncExternalStore(subscribe, currentUnits);
}
