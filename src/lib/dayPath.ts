/**
 * Turns a day of raw position fixes into what a person did: timed stops, timed journeys and
 * stretches with no updates. Used by the day map, its slider and the timeline.
 */
import { tripMode, type TripMode } from './activity';
import { haversine } from './format';
import type { Place, PlaceEvent, Trip } from './types';

export type Fix = { lat: number; lng: number; accuracy?: number | null; speed?: number | null; recorded_at: string };
type P = { lat: number; lng: number; t: number; acc: number };

type Base = { id: string; from: number; to: number; points: { lat: number; lng: number; t: number }[] };
export type Stop = Base & { kind: 'stop'; lat: number; lng: number; place: Place | null; with: string[] };
export type Move = Base & { kind: 'move'; mode: TripMode; distance: number; topSpeed: number | null; passengers: string[]; active: boolean };
export type Gap = Base & { kind: 'gap'; lat: number; lng: number };
export type Segment = Stop | Move | Gap;

const MIN = 60_000;
const STAY_M = 70;
const STAY_MS = 5 * MIN;
/** a phone sitting still reports about every 4 minutes; well past that, we don't know where it was */
const GAP_MS = 25 * MIN;

const dist = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => haversine(a.lat, a.lng, b.lat, b.lng);

/** sorted, without vague fixes that have a good one nearby, and without single points that jump away and back */
export function cleanFixes(raw: Fix[]): P[] {
  const all = raw
    .map((f) => ({ lat: f.lat, lng: f.lng, t: new Date(f.recorded_at).getTime(), acc: f.accuracy ?? 30 }))
    .sort((a, b) => a.t - b.t)
    .filter((p, i, l) => i === 0 || p.t > l[i - 1].t);
  const good = all.filter((p, i) => {
    if (p.acc <= 40) return true;
    if (p.acc > 200) return false;
    for (let j = i - 1; j >= 0 && p.t - all[j].t <= 45_000; j--) if (all[j].acc <= 25) return false;
    for (let j = i + 1; j < all.length && all[j].t - p.t <= 45_000; j++) if (all[j].acc <= 25) return false;
    return true;
  });
  return good.filter((p, i, l) => {
    const a = l[i - 1];
    const b = l[i + 1];
    if (!a || !b || b.t - a.t > 12 * MIN) return true;
    return !(dist(a, p) > 120 && dist(p, b) > 120 && dist(a, b) < 60);
  });
}

function placeAt(p: { lat: number; lng: number }, places: Place[]): Place | null {
  let best: Place | null = null;
  let d = Infinity;
  for (const pl of places) {
    const x = dist(p, pl);
    if (x <= pl.radius && x < d) {
      best = pl;
      d = x;
    }
  }
  return best;
}

type Run = { a: number; b: number; lat: number; lng: number; place: Place | null };

/** the longest stay starting at fix `i`, or null if they moved on within a few minutes */
function stayFrom(ps: P[], i: number, places: Place[]): Run | null {
  const place = placeAt(ps[i], places);
  let lat = ps[i].lat;
  let lng = ps[i].lng;
  let n = 1;
  let last = i;
  for (let j = i + 1; j < ps.length; j++) {
    if (ps[j].t - ps[j - 1].t > GAP_MS) break;
    const p = ps[j];
    const inside = place ? dist(p, place) <= place.radius : dist(p, { lat, lng }) <= Math.max(STAY_M, Math.min(p.acc, 100));
    if (inside) {
      last = j;
      n++;
      lat += (p.lat - lat) / n;
      lng += (p.lng - lng) / n;
    } else if (p.t - ps[last].t > 2 * MIN || j - last > 4) {
      break; // really gone, not one stray fix
    }
  }
  return ps[last].t - ps[i].t >= STAY_MS ? { a: i, b: last, lat, lng, place } : null;
}

function guessMode(metres: number, ms: number): TripMode {
  const v = metres / Math.max(1, ms / 1000);
  return v > 7 ? 'drive' : v > 3.2 ? 'cycle' : 'walk';
}

export function buildDay(raw: Fix[], places: Place[], trips: Trip[] = [], events: PlaceEvent[] = []): Segment[] {
  const ps = cleanFixes(raw);
  if (ps.length === 0) return [];
  const out: Segment[] = [];
  const pts = (a: number, b: number) => ps.slice(a, b + 1).map(({ lat, lng, t }) => ({ lat, lng, t }));

  // where one kind of travel turned into another (parked and walked on), according to the server
  const turns = trips.flatMap((t) => [t.started_at, t.ended_at]).flatMap((t) => (t ? [new Date(t).getTime()] : []));
  const addMove = (a: number, b: number) => {
    const cuts = [a];
    for (let k = a + 1; k < b; k++) if (turns.some((t) => t > ps[k - 1].t && t <= ps[k].t) && ps[b].t - ps[k].t > 30_000 && ps[k].t - ps[cuts[cuts.length - 1]].t > 30_000) cuts.push(k);
    for (let k = 0; k < cuts.length; k++) addLeg(cuts[k], cuts[k + 1] ?? b);
  };
  const addLeg = (a: number, b: number) => {
    if (b <= a) return;
    const points = pts(a, b);
    let metres = 0;
    for (let k = 1; k < points.length; k++) metres += dist(points[k - 1], points[k]);
    const far = Math.max(...points.map((p) => dist(points[0], p)));
    // wobble between two stops isn't a journey
    if (far < 90) return;
    const from = points[0].t;
    const to = points[points.length - 1].t;
    // the server's own trip knows the mode, speed and who was along
    let trip: Trip | null = null;
    let most = 0;
    for (const t of trips) {
      const s = new Date(t.started_at).getTime();
      const e = t.ended_at ? new Date(t.ended_at).getTime() : to;
      const shared = Math.min(e, to) - Math.max(s, from);
      if (shared > most && shared > 0.3 * Math.min(e - s || 1, to - from)) {
        trip = t;
        most = shared;
      }
    }
    const mode = trip?.mode ? tripMode(trip) : guessMode(metres, to - from);
    const prev = out[out.length - 1];
    if (prev?.kind === 'move' && prev.to === from && (prev.mode === mode || !trip)) {
      // the same journey carrying on
      prev.to = to;
      prev.points.push(...points.slice(1));
      prev.distance += metres;
      prev.topSpeed = Math.max(prev.topSpeed ?? 0, trip?.max_speed ?? 0) || null;
      prev.active = trip?.status === 'active';
      return;
    }
    out.push({
      id: `m${from}`, kind: 'move', from, to, points, distance: metres, mode,
      topSpeed: trip?.max_speed ?? null, passengers: trip?.passengers ?? [], active: trip?.status === 'active',
    });
  };

  const addStop = (r: Run) => {
    const prev = out[out.length - 1];
    if (prev?.kind === 'stop' && (prev.place ? prev.place.id === r.place?.id : !r.place && dist(prev, r) < 120)) {
      prev.to = ps[r.b].t;
      prev.points.push(...pts(r.a, r.b));
      return;
    }
    const from = ps[r.a].t;
    // who arrived with them (worked out by the server)
    const ev = r.place && events.find((e) => e.place_id === r.place?.id && e.event_type === 'arrive' && Math.abs(new Date(e.occurred_at).getTime() - from) < 10 * MIN);
    out.push({
      id: `s${from}`, kind: 'stop', from, to: ps[r.b].t, points: pts(r.a, r.b), lat: r.lat, lng: r.lng, place: r.place,
      with: ev ? ev.companions.filter((u) => u !== ev.user_id) : [],
    });
  };

  /** heard from only briefly between silences: still show where they were */
  const seen = (b: number) => {
    const prev = out[out.length - 1];
    if (!prev || prev.kind === 'gap') addStop({ a: runStart, b, lat: ps[b].lat, lng: ps[b].lng, place: placeAt(ps[b], places) });
  };

  let runStart = 0;
  let moveStart = 0;
  let i = 0;
  while (i < ps.length) {
    if (i > 0 && ps[i].t - ps[i - 1].t > GAP_MS) {
      addMove(moveStart, i - 1);
      seen(i - 1);
      out.push({ id: `g${ps[i - 1].t}`, kind: 'gap', from: ps[i - 1].t, to: ps[i].t, points: pts(i - 1, i), lat: ps[i - 1].lat, lng: ps[i - 1].lng });
      moveStart = i;
      runStart = i;
    }
    const stay = stayFrom(ps, i, places);
    if (stay) {
      addMove(moveStart, stay.a);
      addStop(stay);
      moveStart = stay.b;
      i = stay.b + 1;
    } else {
      i++;
    }
  }
  addMove(moveStart, ps.length - 1);

  seen(ps.length - 1);
  return out.sort((a, b) => a.from - b.from);
}

/** which segment a moment falls in */
export function segmentAt(day: Segment[], t: number): number {
  for (let k = day.length - 1; k >= 0; k--) if (t >= day[k].from) return k;
  return 0;
}

/** where they were at a moment: along the line while moving, in one spot while stopped */
export function positionAt(s: Segment, t: number): { lat: number; lng: number } {
  if (s.kind !== 'move') return { lat: s.lat, lng: s.lng };
  const p = s.points;
  if (t <= p[0].t) return p[0];
  for (let k = 1; k < p.length; k++) {
    if (t <= p[k].t) {
      const f = (t - p[k - 1].t) / Math.max(1, p[k].t - p[k - 1].t);
      return { lat: p[k - 1].lat + (p[k].lat - p[k - 1].lat) * f, lng: p[k - 1].lng + (p[k].lng - p[k - 1].lng) * f };
    }
  }
  return p[p.length - 1];
}

/**
 * Slider positions. By the clock alone, a 10-minute trip in a day at home would be a sliver too
 * small to touch, so journeys get more room and long stops less. Returns each segment's share (sums to 1).
 */
export function shares(day: Segment[]): number[] {
  const w = day.map((s) => {
    const m = Math.max(1, (s.to - s.from) / MIN);
    return s.kind === 'move' ? Math.min(60, Math.max(14, m * 2)) : s.kind === 'stop' ? Math.min(30, 6 + Math.sqrt(m)) : 8;
  });
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  return w.map((x) => x / sum);
}
export function timeToFrac(day: Segment[], sh: number[], t: number): number {
  const k = segmentAt(day, t);
  let f = 0;
  for (let j = 0; j < k; j++) f += sh[j];
  const s = day[k];
  return s ? f + sh[k] * Math.max(0, Math.min(1, (t - s.from) / Math.max(1, s.to - s.from))) : 0;
}
export function fracToTime(day: Segment[], sh: number[], frac: number): number {
  let f = Math.max(0, Math.min(1, frac));
  for (let k = 0; k < day.length; k++) {
    if (f <= sh[k] || k === day.length - 1) return day[k].from + (day[k].to - day[k].from) * Math.min(1, f / sh[k]);
    f -= sh[k];
  }
  return 0;
}
