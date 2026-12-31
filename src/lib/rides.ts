import { activityOf } from './activity';
import { STALE_MS } from './status';
import type { Member } from './types';

export type Ride = { key: string; kind: 'car' | 'train'; people: Member[]; lat: number; lng: number; heading: number | null };

/**
 * Who shares a car or train right now. The server says who each person was with at their latest fix;
 * of two people, whoever reported last knows best (same rule as riding_together() in the database).
 */
export function groupRides(members: Member[], now = Date.now()): Ride[] {
  const at = (m: Member) => new Date(m.location!.updated_at).getTime();
  const list = members.filter((m) => {
    if (!m.location || m.sharing_paused || now - at(m) > STALE_MS) return false;
    const a = activityOf(m.location);
    return a === 'driving' || a === 'train';
  });
  const lists = (a: Member, b: Member) => !!a.location!.riding_with?.includes(b.id);
  const outside = new Set<string>();
  const group = new Map(list.map((m) => [m.id, m.id]));
  const root = (id: string): string => (group.get(id) === id ? id : root(group.get(id)!));
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const [last, first] = at(list[i]) >= at(list[j]) ? [list[i], list[j]] : [list[j], list[i]];
      if (lists(last, first)) group.set(root(last.id), root(first.id));
      // the car has just driven off without them, and their own phone hasn't reported since
      else if (lists(first, last) && (first.location!.speed ?? 0) < 2.5 && (last.location!.speed ?? 0) >= 5) outside.add(first.id);
    }
  const rides = new Map<string, Member[]>();
  for (const m of list) if (!outside.has(m.id)) rides.set(root(m.id), [...(rides.get(root(m.id)) ?? []), m]);
  return [...rides.values()].map((people) => {
    const l = people.reduce((a, b) => (at(b) > at(a) ? b : a)).location!; // the car is where the newest fix is
    return {
      key: people.map((p) => p.id).sort().join('+'),
      kind: people.some((p) => activityOf(p.location) === 'train') ? 'train' : 'car',
      people, lat: l.lat, lng: l.lng, heading: l.heading,
    };
  });
}

/** Names of the others in the same car or train. */
export function ridingWith(rides: Ride[], id: string): string[] {
  return rides.find((r) => r.people.some((p) => p.id === id))?.people.filter((p) => p.id !== id).map((p) => p.display_name) ?? [];
}
