/**
 * Free map for Family Hub: MapLibre + OpenFreeMap vector tiles (OpenStreetMap data).
 * No API key, no account, no usage fees.
 */
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  Marker,
  ViewAnnotation,
  type CameraRef,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import { forwardRef, useImperativeHandle, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import { Dimensions, StyleSheet, View, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import { FIT_MAX_ZOOM, fitBox } from '@/lib/mapFit';
import { overlayColors, useResolvedMapStyle, type MapStyleId } from '@/lib/mapStyles';
import type { Place } from '@/lib/types';

export type LatLng = { lat: number; lng: number };

export type FamilyMapRef = {
  focus: (p: LatLng, zoom?: number) => void;
  fit: (points: LatLng[], padding?: { top?: number; right?: number; bottom?: number; left?: number }, maxZoom?: number) => void;
};

export type RegionInfo = LatLng & { zoom: number; userInteraction: boolean };

type Props = {
  style?: StyleProp<ViewStyle>;
  initial?: LatLng & { zoom?: number };
  /** places drawn as radius circles */
  places?: Pick<Place, 'id' | 'lat' | 'lng' | 'radius'>[];
  path?: LatLng[];
  pathColor?: string;
  /** a day's journeys drawn softly, with the one being looked at bold on top */
  journeys?: { lines: LatLng[][]; active: LatLng[] | null };
  /** a planned route (live ETA), drawn on top */
  route?: LatLng[];
  onRegionChanging?: (r: RegionInfo) => void;
  onRegionChanged?: (r: RegionInfo) => void;
  /** force a map type for this map (defaults to the user's choice) */
  mapType?: MapStyleId;
  /** tap on the map (not on a marker) */
  onPress?: (p: LatLng) => void;
  children?: ReactNode;
};

/** Polygon approximating a circle of `radius` metres. */
export function circlePolygon(lat: number, lng: number, radius: number, steps = 64): GeoJSON.Position[] {
  const coords: GeoJSON.Position[] = [];
  const dLat = radius / 111_320;
  const dLng = radius / (111_320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    coords.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return coords;
}

function linesOf(lines: LatLng[][]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: lines
      .filter((l) => l.length > 1)
      .map((l) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l.map((p) => [p.lng, p.lat]) } })),
  };
}

function toRegion(e: NativeSyntheticEvent<ViewStateChangeEvent>): RegionInfo {
  const { center, zoom, userInteraction } = e.nativeEvent;
  return { lng: center[0], lat: center[1], zoom, userInteraction };
}

/** Before we know where anyone is: the whole world rather than one country. */
const WORLD = { center: [10, 30] as [number, number], zoom: 1.4 };

export const FamilyMap = forwardRef<FamilyMapRef, Props>(function FamilyMap(
  {
    style,
    initial,
    places,
    path,
    pathColor = '#4F46E5',
    route,
    journeys,
    onRegionChanging,
    onRegionChanged,
    mapType,
    onPress,
    children,
  },
  ref,
) {
  const { id: styleId, dark, style: mapStyle } = useResolvedMapStyle(mapType);
  const ov = overlayColors(styleId, dark);
  const camera = useRef<CameraRef>(null);
  // The native camera silently drops moves sent before the map has loaded
  // (that's what left new places stuck on the default view), so hold the
  // latest one until it's ready.
  const loaded = useRef(false);
  const pending = useRef<(() => void) | null>(null);
  const move = (fn: () => void, tries = 0) => {
    if (!loaded.current) {
      pending.current = fn;
      return;
    }
    try {
      fn();
    } catch {
      // camera not attached yet: try again shortly
      if (tries < 10) setTimeout(() => move(fn, tries + 1), 300);
    }
  };
  const onLoaded = () => {
    loaded.current = true;
    const fn = pending.current;
    pending.current = null;
    if (fn) setTimeout(() => move(fn), 50);
  };

  useImperativeHandle(ref, () => ({
    focus: (p, zoom = 15) => move(() => camera.current?.easeTo({ center: [p.lng, p.lat], zoom, duration: 450 })),
    fit: (points, padding, maxZoom = FIT_MAX_ZOOM) => {
      if (points.length === 0) return;
      if (points.length === 1) {
        move(() =>
          camera.current?.easeTo({
            center: [points[0].lng, points[0].lat],
            zoom: Math.min(14, maxZoom),
            duration: 450,
          }),
        );
        return;
      }
      const pad = { top: 80, right: 60, bottom: 80, left: 60, ...padding };
      const box = fitBox(points, Dimensions.get('window').width - pad.left - pad.right, maxZoom);
      move(() => camera.current?.fitBounds(box, { padding: pad, duration: 500 }));
    },
  }));

  const placeShapes = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: (places ?? []).map((p) => ({
        type: 'Feature',
        id: p.id,
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [circlePolygon(p.lat, p.lng, p.radius)],
        },
      })),
    }),
    [places],
  );

  const routeShape = useMemo<GeoJSON.Feature | null>(
    () =>
      route && route.length > 1
        ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route.map((p) => [p.lng, p.lat]) } }
        : null,
    [route],
  );

  const linesShape = useMemo(() => linesOf(journeys?.lines ?? []), [journeys?.lines]);
  const activeLine = journeys?.active;
  const activeShape = useMemo(() => linesOf(activeLine ? [activeLine] : []), [activeLine]);

  const pathShape = useMemo<GeoJSON.Feature | null>(
    () =>
      path && path.length > 1
        ? {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: path.map((p) => [p.lng, p.lat]),
            },
          }
        : null,
    [path],
  );

  return (
    <View style={[styles.box, style ?? { flex: 1 }]}>
      <Map
        style={StyleSheet.absoluteFill}
        mapStyle={mapStyle}
        logo={false}
        compass={false}
        attribution={false}
        touchPitch={false}
        onDidFinishLoadingMap={onLoaded}
        onPress={
          onPress
            ? (e) => {
                const [lng, lat] = e.nativeEvent.lngLat;
                onPress({ lat, lng });
              }
            : undefined
        }
        onRegionIsChanging={onRegionChanging ? (e) => onRegionChanging(toRegion(e)) : undefined}
        onRegionDidChange={onRegionChanged ? (e) => onRegionChanged(toRegion(e)) : undefined}
      >
        <Camera ref={camera} initialViewState={initial ? { center: [initial.lng, initial.lat], zoom: initial.zoom ?? 14 } : WORLD} />
        {places && places.length > 0 && (
          <GeoJSONSource id="fh-places" data={placeShapes}>
            <Layer type="fill" id="fh-places-fill" paint={{ 'fill-color': ov.fill }} />
            <Layer
              type="line"
              id="fh-places-line"
              paint={{
                'line-color': ov.line,
                'line-width': 2,
                'line-dasharray': [2, 1.5],
              }}
            />
          </GeoJSONSource>
        )}
        {routeShape && (
          <GeoJSONSource id="fh-route" data={routeShape}>
            <Layer type="line" id="fh-route-case" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#ffffff', 'line-width': 8 }} />
            <Layer type="line" id="fh-route-line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#4F46E5', 'line-width': 5 }} />
          </GeoJSONSource>
        )}
        {pathShape && (
          <GeoJSONSource id="fh-path" data={pathShape}>
            <Layer
              type="line"
              id="fh-path-line"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': pathColor, 'line-width': 4 }}
            />
          </GeoJSONSource>
        )}
        {journeys && (
          <GeoJSONSource id="fh-day" data={linesShape}>
            <Layer type="line" id="fh-day-line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': pathColor, 'line-width': 4, 'line-opacity': 0.35 }} />
          </GeoJSONSource>
        )}
        {journeys && (
          <GeoJSONSource id="fh-day-active" data={activeShape}>
            <Layer type="line" id="fh-day-active-case" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#ffffff', 'line-width': 10 }} />
            <Layer type="line" id="fh-day-active-line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': pathColor, 'line-width': 6 }} />
          </GeoJSONSource>
        )}
        {children}
      </Map>
    </View>
  );
});

const styles = StyleSheet.create({ box: { overflow: 'hidden' } });

/** A React view pinned to a coordinate. */
export function MapMarker({
  coord,
  onPress,
  anchor = 'center',
  children,
}: {
  coord: LatLng;
  onPress?: () => void;
  anchor?: 'center' | 'bottom';
  children: ReactElement;
}) {
  return (
    <Marker lngLat={[coord.lng, coord.lat]} anchor={anchor} onPress={onPress ? () => onPress() : undefined}>
      {children}
    </Marker>
  );
}

/** A pin the user can drag (long-press then move on Android). */
export function DraggablePin({
  coord,
  onDrag,
  onDragEnd,
  children,
}: {
  coord: LatLng;
  onDrag?: (p: LatLng) => void;
  onDragEnd: (p: LatLng) => void;
  children: ReactElement;
}) {
  const at = (e: { nativeEvent: { lngLat: [number, number] } }) => ({
    lng: e.nativeEvent.lngLat[0],
    lat: e.nativeEvent.lngLat[1],
  });
  return (
    <ViewAnnotation
      id="fh-drag-pin"
      lngLat={[coord.lng, coord.lat]}
      anchor="bottom"
      draggable
      onDrag={onDrag ? (e) => onDrag(at(e)) : undefined}
      onDragEnd={(e) => onDragEnd(at(e))}
    >
      {children}
    </ViewAnnotation>
  );
}
