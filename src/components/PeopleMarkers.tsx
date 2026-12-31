import { router } from 'expo-router';
import { groupRides } from '@/lib/rides';
import { STALE_MS } from '@/lib/status';
import type { Member } from '@/lib/types';
import { MemberMarker } from './MemberMarker';
import { RideMarker } from './RideMarker';

const open = (id: string) => router.push({ pathname: '/member/[id]', params: { id } });

/** Everyone on the map: people in the same car or train share one marker, the rest get their own pin. */
export function PeopleMarkers({ members, now, at, onRide }: { members: Member[]; now: number; at?: Record<string, { lat: number; lng: number }>; onRide: (people: Member[]) => void }) {
  const rides = groupRides(members, now);
  const riding = new Set(rides.flatMap((r) => r.people.map((p) => p.id)));
  return (
    <>
      {members
        .filter((m) => m.location && !riding.has(m.id))
        .map((m) => (
          <MemberMarker key={m.id} at={at?.[m.id]} member={m} stale={now - new Date(m.location!.updated_at).getTime() > STALE_MS} onPress={() => open(m.id)} />
        ))}
      {rides.map((r) => (
        <RideMarker key={r.key} ride={r} onPress={() => (r.people.length === 1 ? open(r.people[0].id) : onRide(r.people))} />
      ))}
    </>
  );
}
