/**
 * Family Hub map look, modelled on the Google-style map Life360 uses: pale
 * grey land, mint parks, cyan water, white streets, blue-grey main roads,
 * grey UPPERCASE area names and coloured place pins (shops blue, food orange,
 * parks green, museums purple...). Built on OpenFreeMap's OpenStreetMap vector
 * tiles, in a day and a night version, plus optional satellite imagery that
 * fades in at street level ("auto") or is always on ("satellite").
 * Pure functions, no React.
 */
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import POIS from './map-pois.json';

type Palette = {
  bg: string;
  park: string;
  grass: string;
  wood: string;
  sand: string;
  ice: string;
  commercial: string;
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
  districtText: string;
  roadText: string;
  waterText: string;
  halo: string;
  night: boolean;
};

// colours sampled from the Life360 / Google map
const DAY: Palette = {
  bg: '#f6f4f4',
  park: '#c3f1d5',
  grass: '#d3f8e2',
  wood: '#c3f1d5',
  sand: '#faf1d7',
  ice: '#f4f8fb',
  commercial: '#f8f0de',
  cemetery: '#d0eedb',
  hospital: '#fde7e7',
  school: '#f3eee4',
  water: '#90daee',
  aeroway: '#e8ebef',
  runway: '#ffffff',
  building: '#e9e8ec',
  buildingLine: '#dcdbe0',
  motorway: '#c7d3df',
  motorwayCase: '#b3c2d1',
  major: '#d8e0e7',
  majorCase: '#c7d1db',
  secondary: '#ffffff',
  secondaryCase: '#d5dce3',
  minor: '#ffffff',
  minorCase: '#e1e5e9',
  path: '#cfd6dd',
  rail: '#c4cad1',
  boundary: '#b6b9be',
  placeText: '#2f3034',
  districtText: '#53575b',
  roadText: '#46494d',
  waterText: '#178ea0',
  halo: '#ffffff',
  night: false,
};

const NIGHT: Palette = {
  bg: '#1d2127',
  park: '#1b3a2e',
  grass: '#1c3229',
  wood: '#1b3a2e',
  sand: '#2c2a23',
  ice: '#262b33',
  commercial: '#2a2822',
  cemetery: '#1d3329',
  hospital: '#3a2629',
  school: '#26262a',
  water: '#123d4c',
  aeroway: '#272b31',
  runway: '#3a4049',
  building: '#2a2f36',
  buildingLine: '#333941',
  motorway: '#58687a',
  motorwayCase: '#3f4b58',
  major: '#4a5563',
  majorCase: '#353d47',
  secondary: '#3b424b',
  secondaryCase: '#2b3037',
  minor: '#343a42',
  minorCase: '#272c32',
  path: '#3b424b',
  rail: '#3d444d',
  boundary: '#59606a',
  placeText: '#e3e6ea',
  districtText: '#9aa1a9',
  roadText: '#b3b9c0',
  waterText: '#69bfd0',
  halo: '#1d2127',
  night: true,
};

export type Imagery = 'none' | 'auto' | 'always';

/** Zoom where satellite fades in for "auto" (≈ street level). */
export const SATELLITE_ZOOM = 16.6;

type Cat = keyof typeof POIS.categories;
const CLASSES = POIS.classes as unknown as Record<string, [Cat, string]>;
const FALLBACK = POIS.fallback as unknown as [Cat, string];
const pinName = ([cat, glyph]: [Cat, string]) => `fh-${cat}-${glyph}`;

/** the POI's kind: a few shop types live in `subclass`, everything else in `class` */
const poiKind: ExpressionSpecification = ['match', ['get', 'subclass'], POIS.subclassKeys, ['get', 'subclass'], ['get', 'class']];

// Only places someone would look for get a pin: no unknown dots, post boxes, car parks, bus stops...
const HIDDEN = new Set([
  ...['post', 'atm', 'car', 'laundry', 'toilets', 'information', 'parking', 'office'],
  ...['picnic_site', 'playground', 'pitch', 'garden', 'dog_park', 'monument', 'entrance', 'bus'],
]);
const SHOWN = Object.keys(CLASSES).filter((k) => !HIDDEN.has(k));
const worthAPin = ['all', ['has', 'name'], ['match', poiKind, SHOWN, true, false]];

function poiIcon(): ExpressionSpecification {
  const pairs = Object.entries(CLASSES).flatMap(([k, v]) => [k, pinName(v)]);
  return ['match', poiKind, ...pairs, pinName(FALLBACK)] as unknown as ExpressionSpecification;
}

function poiTextColor(night: boolean): ExpressionSpecification {
  const byCat = new Map<Cat, string[]>();
  for (const [k, [cat]] of Object.entries(CLASSES)) byCat.set(cat, [...(byCat.get(cat) ?? []), k]);
  const color = (cat: Cat) => (night ? POIS.categories[cat].night : POIS.categories[cat].day);
  const arms = [...byCat.entries()].flatMap(([cat, kinds]) => [kinds, color(cat)]);
  return ['match', poiKind, ...arms, color(FALLBACK[0])] as unknown as ExpressionSpecification;
}

const fill = (color: string, extra: Record<string, unknown> = {}) => ({ 'fill-color': color, 'fill-opacity': 1, ...extra });

function roadColor(id: string, p: Palette): string | null {
  const casing = id.endsWith('_casing');
  const pick = (fillC: string, caseC: string) => (casing ? caseC : fillC);
  if (/motorway/.test(id)) return pick(p.motorway, p.motorwayCase);
  if (/trunk_primary/.test(id)) return pick(p.major, p.majorCase);
  if (/secondary_tertiary|_link/.test(id)) return pick(p.secondary, p.secondaryCase);
  if (/service_track|minor|street/.test(id)) return pick(p.minor, p.minorCase);
  if (/path_pedestrian/.test(id)) return casing ? p.bg : p.path;
  return null;
}

type Labels = 'never' | 'zoom' | 'always';

function restyle(l: LayerSpecification, p: Palette, labelsOnImagery: Labels): LayerSpecification | null {
  const id = l.id;
  const paint = { ...((l as { paint?: Record<string, unknown> }).paint ?? {}) };
  const layout = { ...((l as { layout?: Record<string, unknown> }).layout ?? {}) };
  const set = (patch: Record<string, unknown>, layoutPatch?: Record<string, unknown>) =>
    ({ ...l, paint: { ...paint, ...patch }, ...(layoutPatch ? { layout: { ...layout, ...layoutPatch } } : {}) }) as LayerSpecification;

  if (l.type === 'background') return set({ 'background-color': p.bg });
  // Google-style maps don't shade housing estates, outline parks or draw 3D blocks
  if (['natural_earth', 'park_outline', 'road_area_pattern', 'landuse_residential', 'building-3d'].includes(id)) return null;

  if (l.type === 'fill') {
    if (id === 'park') return set(fill(p.park, { 'fill-outline-color': p.park }));
    if (id === 'landcover_wood') return set(fill(p.wood));
    if (id === 'landcover_grass') return set(fill(p.grass));
    if (id === 'landcover_ice') return set(fill(p.ice));
    if (id === 'landcover_wetland') return set(fill(p.grass, { 'fill-opacity': 0.8 }));
    if (id === 'landcover_sand') return set(fill(p.sand));
    if (id === 'landuse_pitch' || id === 'landuse_track') return set(fill(p.park));
    if (id === 'landuse_cemetery') return set(fill(p.cemetery));
    if (id === 'landuse_hospital') return set(fill(p.hospital));
    if (id === 'landuse_school') return set(fill(p.school));
    if (id === 'water') return set(fill(p.water));
    if (id === 'aeroway_fill') return set(fill(p.aeroway));
    // buildings appear as you zoom into streets, like Google
    if (id === 'building') {
      // (the base style swaps to 3D blocks after z14; we keep flat ones all the way in)
      const flat = set({
        'fill-color': p.building,
        'fill-outline-color': p.buildingLine,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.6, 0, 16, 1],
      });
      delete flat.maxzoom;
      return flat;
    }
    return l;
  }

  if (l.type === 'line') {
    if (id.startsWith('waterway')) return set({ 'line-color': p.water });
    if (id.startsWith('aeroway')) return set({ 'line-color': p.runway });
    if (id.startsWith('boundary')) return set({ 'line-color': p.boundary, 'line-opacity': 0.7 });
    if (/rail/.test(id)) return set({ 'line-color': p.rail });
    const road = roadColor(id, p);
    if (road) return set({ 'line-color': road, 'line-opacity': id.startsWith('tunnel') ? 0.55 : 1 });
    return l;
  }

  if (l.type !== 'symbol') return l;

  // over satellite photos labels switch to white with a dark outline
  const onImagery = (dayColor: unknown, satColor: string) =>
    labelsOnImagery === 'always' ? satColor : labelsOnImagery === 'zoom' ? ['step', ['zoom'], dayColor, SATELLITE_ZOOM - 0.4, satColor] : dayColor;
  const text = (color: unknown, layoutPatch?: Record<string, unknown>, halo = 1.5) =>
    set(
      {
        'text-color': onImagery(color, '#ffffff'),
        'text-halo-color': onImagery(p.halo, 'rgba(0,0,0,0.82)'),
        'text-halo-width': halo,
        'text-halo-blur': 0,
      },
      layoutPatch,
    );
  const regular = ['Noto Sans Regular'];
  const bold = ['Noto Sans Bold'];

  // coloured place pins with the name beside them
  if (/^poi_/.test(id) || id === 'airport') {
    const minzoom = id === 'poi_r1' ? 14.2 : id === 'poi_r7' ? 15.4 : id === 'poi_r20' ? 16.6 : l.minzoom;
    const rest = { ...layout };
    delete rest['text-anchor'];
    delete rest['text-offset'];
    const pin = {
      ...paint,
      'text-color': onImagery(poiTextColor(p.night), '#ffffff'),
      'text-halo-color': onImagery(p.halo, 'rgba(0,0,0,0.82)'),
      'text-halo-width': 1.5,
      'text-halo-blur': 0,
    };
    // stations and bus stops have their own layers (otherwise they'd show twice / too early)
    const own = ['!', ['match', ['get', 'class'], ['bus', 'rail', 'railway', 'airport'], true, false]];
    const filter = /^poi_r/.test(id) && 'filter' in l && l.filter ? { filter: ['all', l.filter, own, worthAPin] } : {};
    return {
      ...l,
      ...filter,
      ...(minzoom != null ? { minzoom } : {}),
      layout: {
        ...rest,
        'icon-image': id === 'airport' ? pinName(['transit', 'airplane']) : poiIcon(),
        'icon-size': 1,
        'icon-padding': 1,
        'text-font': regular,
        'text-size': 12,
        'text-max-width': 8,
        'text-variable-anchor': ['left', 'right'],
        'text-radial-offset': 1.05,
        'text-justify': 'auto',
        'text-optional': true,
        'symbol-sort-key': ['to-number', ['get', 'rank'], 99],
      },
      paint: pin,
    } as LayerSpecification;
  }

  if (id === 'label_other')
    // suburbs, districts and neighbourhoods: small grey capitals
    return text(p.districtText, {
      'text-font': bold,
      'text-transform': 'uppercase',
      'text-letter-spacing': 0.12,
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, 9.5, 13, 10.5, 16, 12],
    });
  if (id === 'label_village') return text(p.placeText, { 'text-font': regular, 'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 12, 13, 15, 15] });
  if (id === 'label_town')
    return text(p.placeText, { 'text-font': bold, 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 11, 10, 14, 13, 17, 16, 19] });
  if (id === 'label_city' || id === 'label_city_capital')
    return text(p.placeText, { 'text-font': bold, 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 11, 8, 14, 11, 18, 14, 21] });
  if (/^label_/.test(id)) return text(p.placeText);
  if (/^highway-name/.test(id)) return text(p.roadText, { 'text-font': regular });
  if (/water/.test(id)) return text(p.waterText, { 'text-font': regular, 'text-letter-spacing': 0.06 });
  if (/shield/.test(id)) return set({ 'text-color': p.night ? '#d7dbe0' : '#3c4043' });
  if ('text-color' in paint) return text(p.roadText);
  return l;
}

/**
 * Build the Family Hub style from OpenFreeMap's "liberty" style JSON.
 * imagery: 'none' = plain map, 'auto' = satellite fades in at street level,
 * 'always' = satellite with labels at every zoom.
 * sprite: base URL of the icon sheet with Family Hub's place pins (site/map/sprite).
 */
export function buildFamilyStyle(
  base: StyleSpecification,
  opts: { dark: boolean; imagery: Imagery; imageryTiles: string; sprite?: string },
): StyleSpecification {
  const p = opts.dark ? NIGHT : DAY;
  const labels: Labels = opts.imagery === 'always' ? 'always' : opts.imagery === 'auto' ? 'zoom' : 'never';
  const layers: LayerSpecification[] = [];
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
  const vector = Object.keys(base.sources).find((k) => base.sources[k].type === 'vector') ?? 'openmaptiles';

  for (const l of base.layers) {
    if (l.id === 'poi_transit') {
      // stations only: a pin at every bus stop is clutter
      const stations = { ...l, filter: ['match', ['get', 'class'], ['airport', 'rail', 'railway'], true, false] } as LayerSpecification;
      const r = restyle(stations, p, labels);
      if (r) layers.push(r);
      continue;
    }
    const r = restyle(l, p, labels);
    if (r) layers.push(r);
    // shopping areas get Google's soft beige
    if (l.id === 'landuse_residential')
      layers.push({
        id: 'fh-commercial',
        type: 'fill',
        source: vector,
        'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['commercial', 'retail'], true, false],
        paint: { 'fill-color': p.commercial, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0, 12.5, 1] },
      } as LayerSpecification);
  }
  // satellite goes over every map shape but under every label. (The base style has bridges, buildings
  // and borders after its first labels; left there they'd cover the photo, e.g. white boxes on roofs.)
  if (opts.imagery !== 'none') {
    const symbols = layers.filter((l) => l.type === 'symbol');
    const shapes = layers.filter((l) => l.type !== 'symbol');
    layers.splice(0, layers.length, ...shapes, imageryLayer, ...symbols);
  }

  // no credit text anywhere on the map
  const sources = Object.fromEntries(
    Object.entries(base.sources).map(([k, src]) => {
      const { attribution: _credit, ...rest } = src as typeof src & { attribution?: string };
      return [k, rest];
    }),
  ) as StyleSpecification['sources'];
  if (opts.imagery !== 'none') {
    sources['fh-imagery'] = { type: 'raster', tiles: [opts.imageryTiles], tileSize: 256, maxzoom: 19 };
  }
  return {
    ...base,
    ...(opts.sprite ? { sprite: opts.sprite } : {}),
    name: `Family Hub ${opts.dark ? 'night' : 'day'}${opts.imagery !== 'none' ? ` + imagery (${opts.imagery})` : ''}`,
    sources,
    layers,
  };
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
