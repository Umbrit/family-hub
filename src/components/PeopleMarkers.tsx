import { router } from 'expo-router';
import { groupRides } from '@/lib/rides';
import { groupSpots } from '@/lib/spots';
import { STALE_MS } from '@/lib/status';
import type { Member } from '@/lib/types';
import { GroupMarker } from './GroupMarker';
import { MemberMarker } from './MemberMarker';
import { RideMarker } from './RideMarker';

export type Together = { title: string; people: Member[] };
const open = (id: string) => router.push({ pathname: '/member/[id]', params: { id } });

/** Everyone on the map: one marker per shared car or train, one per group in the same spot, and a pin for anyone on their own. */
export function PeopleMarkers({ members, now, at, placeName, onTogether }: {
  members: Member[];
  now: number;
  /** where to draw people who are inside a place */
  at?: Record<string, { lat: number; lng: number }>;
  placeName?: (id: string) => string | undefined;
  onTogether: (t: Together) => void;
}) {
  const rides = groupRides(members, now);
  const riding = new Set(rides.flatMap((r) => r.people.map((p) => p.id)));
  const spots = groupSpots(members.filter((m) => m.location && !riding.has(m.id)), at);
  const isStale = (id: string) => now - new Date(members.find((m) => m.id === id)!.location!.updated_at).getTime() > STALE_MS;
  return (
    <>
      {spots.map((s) => {
        const [m] = s.people;
        const name = s.placeId ? placeName?.(s.placeId) : undefined;
        return s.people.length === 1 ? (
          <MemberMarker key={m.id} at={at?.[m.id]} member={m} stale={isStale(m.id)} onPress={() => open(m.id)} />
        ) : (
          <GroupMarker key={s.key} spot={s} isStale={isStale} onPress={() => onTogether({ title: name ? `At ${name}` : 'Together', people: s.people })} />
        );
      })}
      {rides.map((r) => (
        <RideMarker key={r.key} ride={r} onPress={() => (r.people.length === 1 ? open(r.people[0].id) : onTogether({ title: 'Travelling together', people: r.people }))} />
      ))}
    </>
  );
}
