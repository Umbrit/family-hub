/**
 * Family Hub map look: a clean, familiar palette on top of OpenFreeMap's
 * OpenStreetMap vector tiles, in a day and a night version, plus optional
 * satellite imagery that either fades in when you zoom to street level
 * ("auto") or is always on ("satellite"). Pure functions, no React.
 */
import type { LayerSpecification, StyleSpecification } from '@maplibre/maplibre-gl-style-spec';

type Palette = {
  bg: string;
  residential: string;
  park: string;
  grass: string;
  wood: string;
  sand: string;
  ice: string;
  pitch: string;
  cemetery: string;
  hospital: string;
  school: string;
  water: string;
  aeroway: string;
  runway: string;
  building: string;
  buildingLine: string;
  motorway: string;
  motorwayCase: string;
  major: string;
  majorCase: string;
  secondary: string;
  secondaryCase: string;
  minor: string;
  minorCase: string;
  path: string;
  rail: string;
  boundary: string;
  placeText: string;
  roadText: string;
  waterText: string;
  poiText: string;
  halo: string;
};

const DAY: Palette = {
  bg: '#f3f3f0',
  residential: '#eeeeea',
  park: '#c8ebc0',
  grass: '#cdeec4',
  wood: '#bfe3b2',
  sand: '#f5eed6',
  ice: '#eef3f5',
  pitch: '#c2e6b6',
  cemetery: '#d6e8cf',
  hospital: '#fbe4e4',
  school: '#f3efe3',
  water: '#9dd2f3',
  aeroway: '#e8e8e6',
  runway: '#ffffff',
  building: '#e6e5e1',
  buildingLine: '#d9d8d3',
  motorway: '#fcd56b',
  motorwayCase: '#e6b444',
  major: '#fff3b8',
  majorCase: '#e8d28e',
  secondary: '#ffffff',
  secondaryCase: '#d6d6d1',
  minor: '#ffffff',
  minorCase: '#dcdcd7',
  path: '#ffffff',
  rail: '#c9c9c4',
  boundary: '#b9b9b4',
  placeText: '#2f3437',
  roadText: '#5d6166',
  waterText: '#2f6fa8',
  poiText: '#6a6d70',
  halo: '#ffffff',
};

const NIGHT: Palette = {
  bg: '#1d2330',
  residential: '#212836',
  park: '#1d3a2c',
  grass: '#1f3a2d',
  wood: '#1b3428',
  sand: '#2b2a24',
  ice: '#263040',
  pitch: '#1e3a2b',
  cemetery: '#20342a',
  hospital: '#3a2830',
  school: '#2a2c33',
  water: '#16314d',
  aeroway: '#262d3b',
  runway: '#343c4c',
  building: '#283041',
  buildingLine: '#30394b',
  motorway: '#7d6b49',
  motorwayCase: '#5c4f37',
  major: '#4b5469',
  majorCase: '#353d4f',
  secondary: '#3a4256',
  secondaryCase: '#2b3242',
  minor: '#323a4c',
  minorCase: '#272e3c',
  path: '#3a4256',
  rail: '#3d4557',
  boundary: '#56607a',
  placeText: '#d6dae2',
  roadText: '#a3aab7',
  waterText: '#7aa6d6',
  poiText: '#a7aebb',
  halo: '#1d2330',
};

export type Imagery = 'none' | 'auto' | 'always';

/** Zoom where satellite fades in for "auto" (≈ street level). */
export const SATELLITE_ZOOM = 16.6;

const fill = (color: string, extra: Record<string, unknown> = {}) => ({ 'fill-color': color, 'fill-opacity': 1, ...extra });

function roadColor(id: string, p: Palette): { line: string } | null {
  const casing = id.endsWith('_casing');
  const pick = (fillC: string, caseC: string) => ({ line: casing ? caseC : fillC });
  if (/motorway/.test(id)) return pick(p.motorway, p.motorwayCase);
  if (/trunk_primary/.test(id)) return pick(p.major, p.majorCase);
  if (/secondary_tertiary|_link/.test(id)) return pick(p.secondary, p.secondaryCase);
  if (/service_track|minor|street/.test(id)) return pick(p.minor, p.minorCase);
  if (/path_pedestrian/.test(id)) return pick(p.path, p.minorCase);
  return null;
}

function restyle(l: LayerSpecification, p: Palette, labelsOnImagery: 'never' | 'zoom' | 'always'): LayerSpecification | null {
  const id = l.id;
  const paint = { ...((l as { paint?: Record<string, unknown> }).paint ?? {}) };
  const set = (patch: Record<string, unknown>) => ({ ...l, paint: { ...paint, ...patch } }) as LayerSpecification;

  if (l.type === 'background') return set({ 'background-color': p.bg });
  if (id === 'natural_earth' || id === 'park_outline' || id === 'road_area_pattern') return null;

  if (l.type === 'fill') {
    if (id === 'park') return set(fill(p.park, { 'fill-outline-color': p.park }));
    if (id === 'landuse_residential') return set(fill(p.residential));
    if (id === 'landcover_wood') return set(fill(p.wood));
    if (id === 'landcover_grass') return set(fill(p.grass));
    if (id === 'landcover_ice') return set(fill(p.ice));
    if (id === 'landcover_wetland') return set(fill(p.grass, { 'fill-opacity': 0.6 }));
    if (id === 'landcover_sand') return set(fill(p.sand));
    if (id === 'landuse_pitch' || id === 'landuse_track') return set(fill(p.pitch));
    if (id === 'landuse_cemetery') return set(fill(p.cemetery));
    if (id === 'landuse_hospital') return set(fill(p.hospital));
    if (id === 'landuse_school') return set(fill(p.school));
    if (id === 'water') return set(fill(p.water));
    if (id === 'aeroway_fill') return set(fill(p.aeroway));
    if (id === 'building') return set(fill(p.building, { 'fill-outline-color': p.buildingLine }));
    return l;
  }
  if (l.type === 'fill-extrusion') return set({ 'fill-extrusion-color': p.building, 'fill-extrusion-opacity': 0.7 });

  if (l.type === 'line') {
    if (id.startsWith('waterway')) return set({ 'line-color': p.water });
    if (id.startsWith('aeroway')) return set({ 'line-color': p.runway });
    if (id.startsWith('boundary')) return set({ 'line-color': p.boundary });
    if (/rail/.test(id)) return set({ 'line-color': p.rail });
    const road = roadColor(id, p);
    if (road) return set({ 'line-color': road.line, 'line-opacity': id.startsWith('tunnel') ? 0.6 : 1 });
    return l;
  }

  if (l.type === 'symbol') {
    let text = p.poiText;
    if (/^label_/.test(id)) text = p.placeText;
    else if (/^highway-name/.test(id)) text = p.roadText;
    else if (/water|waterway/.test(id)) text = p.waterText;
    if (!('text-color' in paint) && /shield|one_way/.test(id)) return l;
    // over satellite photos labels switch to white with a dark outline
    const onImagery = (dayColor: string, satColor: string) =>
      labelsOnImagery === 'always' ? satColor : labelsOnImagery === 'zoom' ? ['step', ['zoom'], dayColor, SATELLITE_ZOOM - 0.4, satColor] : dayColor;
    return set({
      'text-color': onImagery(text, '#ffffff'),
      'text-halo-color': onImagery(p.halo, 'rgba(0,0,0,0.82)'),
      'text-halo-width': 1.3,
    });
  }
  return l;
}

/**
 * Build the Family Hub style from OpenFreeMap's "liberty" style JSON.
 * imagery: 'none' = plain map, 'auto' = satellite fades in at street level,
 * 'always' = satellite with labels at every zoom.
 */
export function buildFamilyStyle(base: StyleSpecification, opts: { dark: boolean; imagery: Imagery; imageryTiles: string }): StyleSpecification {
  const p = opts.dark ? NIGHT : DAY;
  const labels = opts.imagery === 'always' ? 'always' : opts.imagery === 'auto' ? 'zoom' : 'never';
  const layers: LayerSpecification[] = [];
  let imageryAdded = false;
  const imageryLayer: LayerSpecification = {
    id: 'fh-imagery',
    type: 'raster',
    source: 'fh-imagery',
    ...(opts.imagery === 'auto' ? { minzoom: SATELLITE_ZOOM - 1.2 } : {}),
    paint:
      opts.imagery === 'auto'
        ? { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], SATELLITE_ZOOM - 1, 0, SATELLITE_ZOOM, 1], 'raster-fade-duration': 200 }
        : { 'raster-fade-duration': 200 },
  } as LayerSpecification;

  for (const l of base.layers) {
    // satellite goes over all map shapes but under every label
    if (opts.imagery !== 'none' && !imageryAdded && l.type === 'symbol') {
      layers.push(imageryLayer);
      imageryAdded = true;
    }
    const r = restyle(l, p, labels);
    if (r) layers.push(r);
  }
  if (opts.imagery !== 'none' && !imageryAdded) layers.push(imageryLayer);

  const sources = { ...base.sources } as StyleSpecification['sources'];
  if (opts.imagery !== 'none') {
    sources['fh-imagery'] = {
      type: 'raster',
      tiles: [opts.imageryTiles],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Imagery © Esri, Vantor, Earthstar Geographics, GIS User Community',
    };
  }
  return { ...base, name: `Family Hub ${opts.dark ? 'night' : 'day'}${opts.imagery !== 'none' ? ` + imagery (${opts.imagery})` : ''}`, sources, layers };
}

// ---------- sun position (is it dark outside?) ----------
const RAD = Math.PI / 180;

/** Sun altitude in degrees above the horizon for a time and place (standard low-precision formulas). */
export function sunAltitude(date: Date, lat: number, lng: number): number {
  const days = date.getTime() / 86_400_000 - 0.5 + 2_440_588 - 2_451_545; // days since J2000
  const meanAnomaly = RAD * (357.5291 + 0.98560028 * days);
  const center = RAD * (1.9148 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly) + 0.0003 * Math.sin(3 * meanAnomaly));
  const eclipticLng = meanAnomaly + center + RAD * 102.9372 + Math.PI;
  const obliquity = RAD * 23.4397;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLng));
  const rightAscension = Math.atan2(Math.sin(eclipticLng) * Math.cos(obliquity), Math.cos(eclipticLng));
  const sidereal = RAD * (280.16 + 360.9856235 * days) + RAD * lng;
  const hourAngle = sidereal - rightAscension;
  const phi = RAD * lat;
  const alt = Math.asin(Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hourAngle));
  return alt / RAD;
}

/** Dark between just after sunset and just before sunrise (like a car's night mode). */
export function isDarkOutside(date: Date, lat?: number | null, lng?: number | null): boolean {
  if (lat == null || lng == null) {
    const h = date.getHours();
    return h < 7 || h >= 19;
  }
  return sunAltitude(date, lat, lng) < -3;
}
