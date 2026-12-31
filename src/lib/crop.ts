/** Moving and zooming a photo inside a square window. Pure maths, no React. */
export type View2 = { scale: number; x: number; y: number };
/** fractions: left & size of the photo's width, top of its height */
export type Crop = { left: number; top: number; size: number };

export const MAX_SCALE = 5;

/** size of the photo on screen: at scale 1 its shorter side exactly fills the window */
export function shown(w: number, h: number, box: number, scale: number) {
  const k = (box / Math.min(w, h)) * scale;
  return { w: w * k, h: h * k };
}

/** keep the window full: no empty edges, no zooming past the limits */
export function settle(v: View2, w: number, h: number, box: number): View2 {
  const scale = Math.min(MAX_SCALE, Math.max(1, v.scale));
  const s = shown(w, h, box, scale);
  const lim = (n: number, side: number) => {
    const m = Math.max(0, (side - box) / 2);
    return Math.min(m, Math.max(-m, n));
  };
  return { scale, x: lim(v.x, s.w), y: lim(v.y, s.h) };
}

/** the part of the photo inside the window */
export function cropOf(v: View2, w: number, h: number, box: number): Crop {
  const s = shown(w, h, box, v.scale);
  return { left: ((s.w - box) / 2 - v.x) / s.w, top: ((s.h - box) / 2 - v.y) / s.h, size: box / s.w };
}
