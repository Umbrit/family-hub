/**
 * Map types: Standard, Satellite, Light, Dark. All free, no account needed.
 *  - Vector maps: OpenFreeMap (OpenStreetMap data).
 *  - Satellite: Esri World Imagery, with OpenFreeMap street/place labels on top.
 *    An optional free ArcGIS key (EXPO_PUBLIC_ESRI_KEY) is used when provided.
 * The choice is remembered per phone and shared by every map in the app.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useColorScheme } from 'react-native';

export type MapStyleId = 'standard' | 'satellite' | 'light' | 'dark';

export const MAP_STYLES: { id: MapStyleId; label: string; hint: string }[] = [
  { id: 'standard', label: 'Standard', hint: 'Streets & places' },
  { id: 'satellite', label: 'Satellite', hint: 'Aerial photos' },
  { id: 'light', label: 'Light', hint: 'Clean & minimal' },
  { id: 'dark', label: 'Dark', hint: 'Easy at night' },
];

const OFM = 'https://tiles.openfreemap.org/styles';
const URLS: Record<Exclude<MapStyleId, 'satellite'>, string> = {
  standard: `${OFM}/liberty`,
  light: `${OFM}/positron`,
  dark: `${OFM}/dark`,
};
const ESRI_KEY = process.env.EXPO_PUBLIC_ESRI_KEY;
const ESRI_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' +
  (ESRI_KEY ? `?token=${ESRI_KEY}` : '');

// ---------- persisted selection ----------
const KEY = 'fh.mapStyle';
let current: MapStyleId = 'standard';
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function load() {
  if (loaded) return;
  loaded = true;
  AsyncStorage.getItem(KEY)
    .then((v) => {
      if (v && MAP_STYLES.some((s) => s.id === v)) {
        current = v as MapStyleId;
        emit();
      }
    })
    .catch(() => undefined);
}

export function setMapStyle(id: MapStyleId) {
  current = id;
  emit();
  AsyncStorage.setItem(KEY, id).catch(() => undefined);
}

export function useMapStyleId(): MapStyleId {
  load();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

// ---------- satellite (imagery + labels) ----------
let satellite: StyleSpecification | null = null;
let satelliteLoading: Promise<StyleSpecification> | null = null;

const KEEP_LABELS = /^(label_|highway-name|water_name|waterway_line_label|airport)/;
const KEEP_ROADS = new Set(['road_motorway', 'road_trunk_primary', 'road_secondary_tertiary']);

function buildSatellite(base: StyleSpecification): StyleSpecification {
  const layers: StyleSpecification['layers'] = [
    { id: 'fh-bg', type: 'background', paint: { 'background-color': '#1b2430' } },
    { id: 'fh-imagery', type: 'raster', source: 'fh-esri' },
  ];
  for (const l of base.layers) {
    if (l.type === 'line' && KEEP_ROADS.has(l.id)) {
      layers.push({ ...l, paint: { ...(l.paint ?? {}), 'line-color': '#fff5d6', 'line-opacity': 0.35 } } as typeof l);
    } else if (l.type === 'symbol' && KEEP_LABELS.test(l.id)) {
      layers.push({
        ...l,
        paint: { ...(l.paint ?? {}), 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.85)', 'text-halo-width': 1.4 },
      } as typeof l);
    }
  }
  return {
    version: 8,
    name: 'Satellite',
    glyphs: base.glyphs,
    sprite: base.sprite,
    sources: {
      ...base.sources,
      'fh-esri': {
        type: 'raster',
        tiles: [ESRI_TILES],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Imagery © Esri, Vantor, Earthstar Geographics, GIS User Community',
      },
    },
    layers,
  };
}

/** Fallback when the label style can't be fetched: imagery only. */
const imageryOnly: StyleSpecification = {
  version: 8,
  sources: {
    'fh-esri': { type: 'raster', tiles: [ESRI_TILES], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri, Vantor, Earthstar Geographics' },
  },
  layers: [{ id: 'fh-imagery', type: 'raster', source: 'fh-esri' }],
};

function loadSatellite(): Promise<StyleSpecification> {
  if (satellite) return Promise.resolve(satellite);
  if (!satelliteLoading) {
    satelliteLoading = fetch(URLS.standard)
      .then((r) => r.json() as Promise<StyleSpecification>)
      .then((base) => (satellite = buildSatellite(base)))
      .catch(() => {
        satelliteLoading = null; // try again next time
        return imageryOnly;
      });
  }
  return satelliteLoading;
}

/** The style to hand to the map: a URL, or a style object for satellite. */
export function useResolvedMapStyle(override?: MapStyleId): { id: MapStyleId; style: string | StyleSpecification } {
  const chosen = useMapStyleId();
  const scheme = useColorScheme();
  const id = override ?? chosen;
  const [sat, setSat] = useState<StyleSpecification | null>(satellite);

  useEffect(() => {
    if (id === 'satellite' && !sat) loadSatellite().then(setSat);
  }, [id, sat]);

  if (id === 'satellite') return { id, style: sat ?? imageryOnly };
  if (id === 'standard' && scheme === 'dark') return { id, style: URLS.dark };
  return { id, style: URLS[id] };
}

/** Marker/overlay colours that stay readable on each map type. */
export function overlayColors(id: MapStyleId) {
  return id === 'satellite' || id === 'dark'
    ? { fill: 'rgba(129,140,248,0.22)', line: '#A5B4FC' }
    : { fill: 'rgba(79,70,229,0.14)', line: '#4F46E5' };
}
