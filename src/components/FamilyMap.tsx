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
  NativeUserLocation,
  ViewAnnotation,
  type CameraRef,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import { forwardRef, useImperativeHandle, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import { type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import { overlayColors, useResolvedMapStyle, type MapStyleId } from '@/lib/mapStyles';
import type { Place } from '@/lib/types';

export type LatLng = { lat: number; lng: number };

export type FamilyMapRef = {
  focus: (p: LatLng, zoom?: number) => void;
  fit: (points: LatLng[], padding?: { top?: number; right?: number; bottom?: number; left?: number }) => void;
};

export type RegionInfo = LatLng & { zoom: number; userInteraction: boolean };

type Props = {
  style?: StyleProp<ViewStyle>;
  initial?: LatLng & { zoom?: number };
  showUser?: boolean;
  /** places drawn as radius circles */
  places?: Pick<Place, 'id' | 'lat' | 'lng' | 'radius'>[];
  path?: LatLng[];
  pathColor?: string;
  onRegionChanging?: (r: RegionInfo) => void;
  onRegionChanged?: (r: RegionInfo) => void;
  /** force a map type for this map (defaults to the user's choice) */
  mapType?: MapStyleId;
  /** tap on the map (not on a marker) */
  onPress?: (p: LatLng) => void;
  /** where the (required) map credits button sits; keep it clear of overlays */
  attributionPosition?: { top?: number; bottom?: number; left?: number; right?: number };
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

function toRegion(e: NativeSyntheticEvent<ViewStateChangeEvent>): RegionInfo {
  const { center, zoom, userInteraction } = e.nativeEvent;
  return { lng: center[0], lat: center[1], zoom, userInteraction };
}

export const FamilyMap = forwardRef<FamilyMapRef, Props>(function FamilyMap(
  { style, initial, showUser, places, path, pathColor = '#4F46E5', onRegionChanging, onRegionChanged, mapType, attributionPosition, onPress, children },
  ref,
) {
  const { id: styleId, dark, style: mapStyle } = useResolvedMapStyle(mapType);
  const ov = overlayColors(styleId, dark);
  const camera = useRef<CameraRef>(null);

  useImperativeHandle(ref, () => ({
    focus: (p, zoom = 15) => camera.current?.easeTo({ center: [p.lng, p.lat], zoom, duration: 450 }),
    fit: (points, padding) => {
      if (points.length === 0) return;
      if (points.length === 1) {
        camera.current?.easeTo({ center: [points[0].lng, points[0].lat], zoom: 14, duration: 450 });
        return;
      }
      const lngs = points.map((p) => p.lng);
      const lats = points.map((p) => p.lat);
      camera.current?.fitBounds([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)], {
        padding: { top: 80, right: 60, bottom: 80, left: 60, ...padding },
        duration: 500,
      });
    },
  }));

  const placeShapes = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: (places ?? []).map((p) => ({
        type: 'Feature',
        id: p.id,
        properties: {},
        geometry: { type: 'Polygon', coordinates: [circlePolygon(p.lat, p.lng, p.radius)] },
      })),
    }),
    [places],
  );

  const pathShape = useMemo<GeoJSON.Feature | null>(
    () =>
      path && path.length > 1
        ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path.map((p) => [p.lng, p.lat]) } }
        : null,
    [path],
  );

  return (
    <Map
      style={style ?? { flex: 1 }}
      mapStyle={mapStyle}
      logo={false}
      compass={false}
      attribution
      attributionPosition={(attributionPosition ?? { bottom: 8, left: 8 }) as never}
      touchPitch={false}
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
      <Camera
        ref={camera}
        initialViewState={
          initial
            ? { center: [initial.lng, initial.lat], zoom: initial.zoom ?? 14 }
            : { center: [-98.35, 39.5], zoom: 3 }
        }
      />
      {showUser && <NativeUserLocation />}
      {places && places.length > 0 && (
        <GeoJSONSource id="fh-places" data={placeShapes}>
          <Layer type="fill" id="fh-places-fill" paint={{ 'fill-color': ov.fill }} />
          <Layer type="line" id="fh-places-line" paint={{ 'line-color': ov.line, 'line-width': 2, 'line-dasharray': [2, 1.5] }} />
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
      {children}
    </Map>
  );
});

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
  const at = (e: { nativeEvent: { lngLat: [number, number] } }) => ({ lng: e.nativeEvent.lngLat[0], lat: e.nativeEvent.lngLat[1] });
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
