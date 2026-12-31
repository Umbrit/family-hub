import type { IconName } from '@/components/ui';
import { ACTIVITY, activityOf } from './activity';
import { haversine, joinNames, speed, timeAgo } from './format';
import type { Member, Place } from './types';

export const STALE_MS = 30 * 60 * 1000;

export type MemberStatus = { line: string; tone: 'ok' | 'moving' | 'muted'; icon: IconName };

export function memberStatus(m: Member, places: Place[], now = Date.now(), withNames: string[] = []): MemberStatus {
  if (m.sharing_paused) return { line: 'Location sharing paused', tone: 'muted', icon: 'pause-circle' };
  const l = m.location;
  if (!l) return { line: 'Waiting for first location…', tone: 'muted', icon: 'time' };
  const age = timeAgo(l.updated_at, now);
  const stale = now - new Date(l.updated_at).getTime() > STALE_MS;
  const act = activityOf(l);
  // "At <place>" only when the reported position really is there (older rows / a phone that went quiet far away)
  const found = places.find((p) => p.id === l.place_id);
  const at = found && haversine(l.lat, l.lng, found.lat, found.lng) <= found.radius + 200 ? found : undefined;
  // inside a place's zone it's "At Home" even if they're pottering about; only real driving overrides it
  const here = !!at && act !== 'flying' && !((act === 'driving' || act === 'train') && (l.speed ?? 0) >= 5);
  if (act !== 'still' && !stale && !here) {
    const a = ACTIVITY[act];
    const label = withNames.length ? `${a.label} with ${joinNames(withNames)}` : a.label;
    return { line: a.showSpeed ? `${label} · ${speed(l.speed)}` : label, tone: 'moving', icon: a.icon };
  }
  if (at) return { line: `At ${at.name} · ${age}`, tone: stale ? 'muted' : 'ok', icon: 'location' };
  const near = nearestPlace(l.lat, l.lng, places);
  if (near && near.d < 1500) return { line: `Near ${near.place.name} · ${age}`, tone: stale ? 'muted' : 'ok', icon: stale ? 'time' : 'navigate' };
  return { line: `Updated ${age}`, tone: stale ? 'muted' : 'ok', icon: stale ? 'time' : 'navigate' };
}

export function nearestPlace(lat: number, lng: number, places: Place[]) {
  let best: { place: Place; d: number } | null = null;
  for (const p of places) {
    const d = haversine(lat, lng, p.lat, p.lng);
    if (!best || d < best.d) best = { place: p, d };
  }
  return best;
}
