/**
 * Browser version of FamilyMap (used only by the web preview), built on
 * maplibre-gl with the same styles and the same API as the native component.
 */
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { View, type StyleProp, type ViewStyle } from 'react-native';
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
  places?: Pick<Place, 'id' | 'lat' | 'lng' | 'radius'>[];
  path?: LatLng[];
  pathColor?: string;
  onRegionChanging?: (r: RegionInfo) => void;
  onRegionChanged?: (r: RegionInfo) => void;
  mapType?: MapStyleId;
  attributionPosition?: { top?: number; bottom?: number; left?: number; right?: number };
  onPress?: (p: LatLng) => void;
  children?: ReactNode;
};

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

const MapCtx = createContext<maplibregl.Map | null>(null);

export const FamilyMap = forwardRef<FamilyMapRef, Props>(function FamilyMap(
  { style, initial, places, path, pathColor = '#4F46E5', onRegionChanging, onRegionChanged, mapType, attributionPosition, onPress, children },
  ref,
) {
  const box = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const { id: styleId, dark, style: mapStyle } = useResolvedMapStyle(mapType);
  const ov = overlayColors(styleId, dark);
  const cb = useRef({ onRegionChanging, onRegionChanged, onPress });
  useEffect(() => {
    cb.current = { onRegionChanging, onRegionChanged, onPress };
  });

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({
      container: box.current,
      style: mapStyle as maplibregl.StyleSpecification | string,
      center: initial ? [initial.lng, initial.lat] : [-98.35, 39.5],
      zoom: initial?.zoom ?? (initial ? 14 : 3),
      attributionControl: false,
      pitchWithRotate: false,
    });
    const info = (e: { originalEvent?: unknown }): RegionInfo => {
      const c = m.getCenter();
      return { lat: c.lat, lng: c.lng, zoom: m.getZoom(), userInteraction: !!e.originalEvent };
    };
    // mirror the native (i) credits button: same corner, collapsed
    const ap = attributionPosition ?? { bottom: 8, left: 8 };
    const corner = `${ap.top != null ? 'top' : 'bottom'}-${ap.right != null ? 'right' : 'left'}` as 'top-left';
    m.addControl(new maplibregl.AttributionControl({ compact: true }), corner);
    const ctrl = box.current.querySelector<HTMLElement>(`.maplibregl-ctrl-${corner}`);
    if (ctrl) {
      if (ap.top != null) ctrl.style.top = `${ap.top}px`;
      if (ap.bottom != null) ctrl.style.bottom = `${ap.bottom}px`;
      if (ap.left != null) ctrl.style.left = `${ap.left}px`;
      if (ap.right != null) ctrl.style.right = `${ap.right}px`;
    }
    m.once('load', () => box.current?.querySelectorAll('.maplibregl-compact-show').forEach((el) => el.classList.remove('maplibregl-compact-show')));
    m.on('click', (e) => cb.current.onPress?.({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
    m.on('move', (e) => cb.current.onRegionChanging?.(info(e)));
    m.on('moveend', (e) => cb.current.onRegionChanged?.(info(e)));
    setMap(m);
    return () => m.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const firstStyle = useRef(true);
  useEffect(() => {
    if (!map) return;
    if (firstStyle.current) {
      firstStyle.current = false;
      return;
    }
    map.setStyle(mapStyle as maplibregl.StyleSpecification | string);
  }, [map, mapStyle]);

  const placeData = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: (places ?? []).map((p) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [circlePolygon(p.lat, p.lng, p.radius)] },
      })),
    }),
    [places],
  );
  const pathData = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features:
        path && path.length > 1
          ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path.map((p) => [p.lng, p.lat]) } }]
          : [],
    }),
    [path],
  );

  // (re)draw overlays whenever data or the style changes
  useEffect(() => {
    if (!map) return;
    const draw = () => {
      if (!map.isStyleLoaded()) return;
      const put = (id: string, data: GeoJSON.FeatureCollection) => {
        const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
        if (src) src.setData(data);
        else map.addSource(id, { type: 'geojson', data });
      };
      put('fh-places', placeData);
      put('fh-path', pathData);
      if (!map.getLayer('fh-places-fill')) map.addLayer({ id: 'fh-places-fill', type: 'fill', source: 'fh-places', paint: { 'fill-color': ov.fill } });
      if (!map.getLayer('fh-places-line'))
        map.addLayer({ id: 'fh-places-line', type: 'line', source: 'fh-places', paint: { 'line-color': ov.line, 'line-width': 2, 'line-dasharray': [2, 1.5] } });
      if (!map.getLayer('fh-path-line'))
        map.addLayer({ id: 'fh-path-line', type: 'line', source: 'fh-path', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': pathColor, 'line-width': 4 } });
      map.setPaintProperty('fh-places-fill', 'fill-color', ov.fill);
      map.setPaintProperty('fh-places-line', 'line-color', ov.line);
    };
    draw();
    // 'styledata' can fire before the style reports loaded; 'idle' is a reliable catch-up
    map.on('styledata', draw);
    map.on('idle', draw);
    return () => {
      map.off('styledata', draw);
      map.off('idle', draw);
    };
  }, [map, placeData, pathData, pathColor, ov.fill, ov.line]);

  useImperativeHandle(
    ref,
    () => ({
      focus: (p, zoom = 15) => map?.easeTo({ center: [p.lng, p.lat], zoom, duration: 450 }),
      fit: (points, padding) => {
        if (!map || points.length === 0) return;
        if (points.length === 1) {
          map.easeTo({ center: [points[0].lng, points[0].lat], zoom: 14, duration: 450 });
          return;
        }
        const lngs = points.map((p) => p.lng);
        const lats = points.map((p) => p.lat);
        map.fitBounds(
          [
            [Math.min(...lngs), Math.min(...lats)],
            [Math.max(...lngs), Math.max(...lats)],
          ],
          { padding: { top: 80, right: 60, bottom: 80, left: 60, ...padding }, duration: 0 },
        );
      },
    }),
    [map],
  );

  return (
    <View style={[{ overflow: 'hidden' }, style ?? { flex: 1 }]}>
      <div ref={box} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      <MapCtx.Provider value={map}>{children}</MapCtx.Provider>
    </View>
  );
});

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
  const map = useContext(MapCtx);
  const el = useMemo(() => document.createElement('div'), []);
  const press = useRef(onPress);
  useEffect(() => {
    press.current = onPress;
  });

  useEffect(() => {
    if (!map) return;
    const mk = new maplibregl.Marker({ element: el, anchor }).setLngLat([coord.lng, coord.lat]).addTo(map);
    const click = () => press.current?.();
    el.addEventListener('click', click);
    return () => {
      el.removeEventListener('click', click);
      mk.remove();
    };
  }, [map, el, anchor, coord.lat, coord.lng]);

  return createPortal(children, el);
}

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
  const map = useContext(MapCtx);
  const el = useMemo(() => document.createElement('div'), []);
  const marker = useRef<maplibregl.Marker | null>(null);
  const cbs = useRef({ onDrag, onDragEnd });
  useEffect(() => {
    cbs.current = { onDrag, onDragEnd };
  });

  useEffect(() => {
    if (!map) return;
    const mk = new maplibregl.Marker({ element: el, anchor: 'bottom', draggable: true }).setLngLat([coord.lng, coord.lat]).addTo(map);
    const pos = () => ({ lat: mk.getLngLat().lat, lng: mk.getLngLat().lng });
    mk.on('drag', () => cbs.current.onDrag?.(pos()));
    mk.on('dragend', () => cbs.current.onDragEnd(pos()));
    marker.current = mk;
    return () => {
      mk.remove();
      marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, el]);

  useEffect(() => {
    marker.current?.setLngLat([coord.lng, coord.lat]);
  }, [coord.lat, coord.lng]);

  return createPortal(children, el);
}
