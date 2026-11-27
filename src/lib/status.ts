import { haversine, speed, timeAgo } from './format';
import type { Member, Place } from './types';

export const STALE_MS = 30 * 60 * 1000;

export function memberStatus(m: Member, places: Place[], now = Date.now()): { line: string; tone: 'ok' | 'driving' | 'muted' } {
  if (m.sharing_paused) return { line: 'Location sharing paused', tone: 'muted' };
  const l = m.location;
  if (!l) return { line: 'Waiting for first location…', tone: 'muted' };
  const age = timeAgo(l.updated_at, now);
  const stale = now - new Date(l.updated_at).getTime() > STALE_MS;
  if (l.is_driving && !stale) return { line: `Driving · ${speed(l.speed)}`, tone: 'driving' };
  const at = places.find((p) => p.id === l.place_id);
  if (at) return { line: `At ${at.name} · ${age}`, tone: stale ? 'muted' : 'ok' };
  const near = nearestPlace(l.lat, l.lng, places);
  if (near && near.d < 1500) return { line: `Near ${near.place.name} · ${age}`, tone: stale ? 'muted' : 'ok' };
  return { line: `Updated ${age}`, tone: stale ? 'muted' : 'ok' };
}

export function nearestPlace(lat: number, lng: number, places: Place[]) {
  let best: { place: Place; d: number } | null = null;
  for (const p of places) {
    const d = haversine(lat, lng, p.lat, p.lng);
    if (!best || d < best.d) best = { place: p, d };
  }
  return best;
}
