type Point = { lat: number; lng: number };

/** Closest a map may go when framing people or a journey; you can still pinch in further. */
export const FIT_MAX_ZOOM = 16.5;

/**
 * Bounds around the points as [west, south, east, north], widened if needed so that showing them
 * across `widthPx` never goes closer than `maxZoom` (a family all at home are only metres apart).
 */
export function fitBox(points: Point[], widthPx: number, maxZoom: number): [number, number, number, number] {
  const lngs = points.map((p) => p.lng);
  const lats = points.map((p) => p.lat);
  const west = Math.min(...lngs);
  const east = Math.max(...lngs);
  // the world is 512 px wide at zoom 0 and doubles with each zoom
  const least = (360 * Math.max(widthPx, 1)) / (512 * 2 ** maxZoom);
  const extra = Math.max(0, least - (east - west)) / 2;
  return [west - extra, Math.min(...lats), east + extra, Math.max(...lats)];
}
