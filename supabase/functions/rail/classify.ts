// Is a run of GPS fixes on a railway or on a road? Pure maths, no I/O (tested in __tests__/rail.test.ts).
export type Pt = { x: number; y: number }; // metres
export type Lines = { rail: Pt[][]; road: Pt[][] };
export type Verdict = 'train' | 'road' | 'unsure';

const ON = 25; // metres from the line that still counts as on it
const OFF = 45; // clearly not on it

export function distToLines(p: Pt, lines: Pt[][]): number {
  let best = Infinity;
  for (const l of lines)
    for (let i = 1; i < l.length; i++) {
      const a = l[i - 1];
      const dx = l[i].x - a.x;
      const dy = l[i].y - a.y;
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
    }
  return best;
}

/** Fixes near both (a level crossing, a line beside a road) say nothing; the ones near only one of them decide. */
export function classify(pts: Pt[], lines: Lines): Verdict {
  let rail = 0;
  let railOnly = 0;
  let roadOnly = 0;
  for (const p of pts) {
    const r = distToLines(p, lines.rail);
    const d = distToLines(p, lines.road);
    if (r <= ON) rail++;
    if (r <= ON && d > OFF) railOnly++;
    if (d <= ON && r > OFF) roadOnly++;
  }
  if (railOnly >= 3 && railOnly >= 3 * roadOnly && rail >= pts.length * 0.7) return 'train';
  if (roadOnly >= 3 && roadOnly > railOnly) return 'road';
  return 'unsure';
}
