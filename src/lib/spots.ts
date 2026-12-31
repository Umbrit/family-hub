import { haversine } from './format';
import type { Member } from './types';

type At = { lat: number; lng: number };
export type Spot = At & { key: string; people: Member[]; placeId: string | null };

const NEAR = 40; // metres: side by side as far as GPS can tell

/** People in the same spot become one group: everyone inside a saved place, or standing together anywhere else. */
export function groupSpots(members: Member[], centre: Record<string, At> = {}): Spot[] {
  const spots: Spot[] = [];
  for (const m of members) {
    const placeId = centre[m.id] ? m.location!.place_id : null;
    const at = centre[m.id] ?? { lat: m.location!.lat, lng: m.location!.lng };
    const s = spots.find((x) => (placeId || x.placeId ? x.placeId === placeId : haversine(x.lat, x.lng, at.lat, at.lng) <= NEAR));
    if (s) s.people.push(m);
    else spots.push({ ...at, key: '', people: [m], placeId });
  }
  for (const s of spots) s.key = s.people.map((p) => p.id).sort().join('+');
  return spots;
}
