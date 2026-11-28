/**
 * Map types: Auto (map → satellite when you zoom in), Standard, Satellite.
 * Day/night is automatic: the map uses its night version when the phone is in
 * dark mode or the sun has set where you are (from GPS + clock), like car
 * navigation night mode. All free: OpenFreeMap (OpenStreetMap) + Esri imagery.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import * as Location from 'expo-location';
import { useEffect, useSyncExternalStore } from 'react';
import { useColorScheme } from 'react-native';
import { SITE_URL } from './site';
import { buildFamilyStyle, isDarkOutside, type Imagery } from './mapTheme';

export type MapStyleId = 'auto' | 'standard' | 'satellite';

export const MAP_STYLES: { id: MapStyleId; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: 'Satellite as you zoom in' },
  { id: 'standard', label: 'Standard', hint: 'Streets & places' },
  { id: 'satellite', label: 'Satellite', hint: 'Aerial photos' },
];

const BASE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const FALLBACK_DAY = 'https://tiles.openfreemap.org/styles/liberty';
const FALLBACK_NIGHT = 'https://tiles.openfreemap.org/styles/dark';
const ESRI_KEY = process.env.EXPO_PUBLIC_ESRI_KEY;
/** icon sheet with the coloured place pins (scripts/make-sprite.py → site/map) */
const SPRITE = process.env.EXPO_PUBLIC_MAP_SPRITE ?? `${SITE_URL}/map/sprite`;
const IMAGERY_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' + (ESRI_KEY ? `?token=${ESRI_KEY}` : '');

// ---------- tiny store helper ----------
function store<T>(initial: T) {
  let value = initial;
  const ls = new Set<() => void>();
  return {
    get: () => value,
    set: (v: T) => {
      if (v === value) return;
      value = v;
      ls.forEach((l) => l());
    },
    subscribe: (l: () => void) => {
      ls.add(l);
      return () => ls.delete(l);
    },
  };
}

// ---------- chosen map type (remembered per phone) ----------
// v2: everyone was moved back to Auto when it became the default
const KEY = 'fh.mapStyle.v2';
const choice = store<MapStyleId>('auto');
let choiceLoaded = false;
function loadChoice() {
  if (choiceLoaded) return;
  choiceLoaded = true;
  AsyncStorage.getItem(KEY)
    .then((v) => {
      if (v === 'auto' || v === 'standard' || v === 'satellite') choice.set(v);
    })
    .catch(() => undefined);
}
export function setMapStyle(id: MapStyleId) {
  choice.set(id);
  AsyncStorage.setItem(KEY, id).catch(() => undefined);
}
export function useMapStyleId(): MapStyleId {
  loadChoice();
  return useSyncExternalStore(choice.subscribe, choice.get);
}

// ---------- is it dark outside? ----------
const night = store<boolean>(isDarkOutside(new Date()));
let sunTimer: ReturnType<typeof setInterval> | null = null;
let where: { lat: number; lng: number } | null = null;
async function updateSun() {
  try {
    const last = await Location.getLastKnownPositionAsync();
    if (last) where = { lat: last.coords.latitude, lng: last.coords.longitude };
  } catch {
    // no permission yet: fall back to the clock
  }
  night.set(isDarkOutside(new Date(), where?.lat, where?.lng));
}
function watchSun() {
  if (sunTimer) return;
  updateSun();
  sunTimer = setInterval(updateSun, 5 * 60 * 1000);
}
/** true when the map should use its night version */
export function useMapNight(): boolean {
  useEffect(watchSun, []);
  const sunDown = useSyncExternalStore(night.subscribe, night.get);
  return useColorScheme() === 'dark' || sunDown;
}

// ---------- base style (cached for offline starts) ----------
const BASE_KEY = 'fh.mapBase.v1';
const base = store<StyleSpecification | null>(null);
let baseLoading = false;
function loadBase() {
  if (baseLoading) return;
  baseLoading = true;
  AsyncStorage.getItem(BASE_KEY)
    .then((raw) => {
      if (raw && !base.get()) base.set(JSON.parse(raw) as StyleSpecification);
    })
    .catch(() => undefined)
    .finally(() => {
      fetch(BASE_URL)
        .then((r) => (r.ok ? (r.json() as Promise<StyleSpecification>) : Promise.reject(new Error(String(r.status)))))
        .then((s) => {
          base.set(s);
          AsyncStorage.setItem(BASE_KEY, JSON.stringify(s)).catch(() => undefined);
        })
        .catch(() => {
          baseLoading = !!base.get(); // retry next time if we have nothing
        });
    });
}

const built = new Map<string, StyleSpecification>();
function styleFor(b: StyleSpecification, id: MapStyleId, dark: boolean): StyleSpecification {
  const imagery: Imagery = id === 'auto' ? 'auto' : id === 'satellite' ? 'always' : 'none';
  const k = `${imagery}|${dark}`;
  let s = built.get(k);
  if (!s) {
    s = buildFamilyStyle(b, { dark, imagery, imageryTiles: IMAGERY_TILES, sprite: SPRITE });
    built.set(k, s);
  }
  return s;
}

/** The style to hand to the map, plus whether it's showing its night version. */
export function useResolvedMapStyle(override?: MapStyleId): { id: MapStyleId; dark: boolean; style: string | StyleSpecification } {
  const chosen = useMapStyleId();
  const dark = useMapNight();
  const id = override ?? chosen;
  useEffect(loadBase, []);
  const b = useSyncExternalStore(base.subscribe, base.get);
  if (!b) return { id, dark, style: dark ? FALLBACK_NIGHT : FALLBACK_DAY };
  return { id, dark, style: styleFor(b, id, dark) };
}

/** Place-circle colours that stay readable on the current map. */
export function overlayColors(id: MapStyleId, dark: boolean) {
  return id === 'satellite' || dark
    ? { fill: 'rgba(129,140,248,0.24)', line: '#A5B4FC' }
    : { fill: 'rgba(79,70,229,0.14)', line: '#4F46E5' };
}
