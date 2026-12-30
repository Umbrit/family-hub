/** Loads one person's day (0 = today, 1 = yesterday, …) and turns it into timed stops and journeys. */
import { useEffect, useState } from 'react';
import { buildDay, type Fix, type Segment } from './dayPath';
import { supabase } from './supabase';
import type { Place, PlaceEvent, Trip } from './types';

export function dayRange(offset: number) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - offset);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

const PAGE = 1000; // the server never returns more than this at once
async function fixesFor(id: string, start: string, end: string): Promise<Fix[]> {
  const all: Fix[] = [];
  for (let from = 0; from < 15 * PAGE; from += PAGE) {
    const { data, error } = await supabase
      .from('location_history').select('lat,lng,accuracy,speed,recorded_at')
      .eq('user_id', id).gte('recorded_at', start).lt('recorded_at', end)
      .order('recorded_at').range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...((data ?? []) as Fix[]));
    if ((data?.length ?? 0) < PAGE) break;
  }
  return all;
}

export type DayHistory = { segments: Segment[]; loading: boolean; failed: boolean };

export function useDayHistory(id: string, offset: number, places: Place[]): DayHistory {
  const [raw, setRaw] = useState<{ key: string; fixes: Fix[]; trips: Trip[]; events: PlaceEvent[]; failed: boolean } | null>(null);
  const key = `${id}/${offset}`;
  useEffect(() => {
    let live = true;
    const { start, end } = dayRange(offset);
    Promise.all([
      fixesFor(id, start, end),
      // also trips that were already under way at midnight
      supabase.from('trips').select('*').eq('user_id', id).lt('started_at', end).or(`ended_at.is.null,ended_at.gte.${start}`).order('started_at', { ascending: false }).limit(200),
      supabase.from('place_events').select('*').eq('user_id', id).neq('status', 'pending').gte('occurred_at', start).lt('occurred_at', end),
    ]).then(
      ([fixes, t, e]) => live && setRaw({ key, fixes, trips: (t.data ?? []) as Trip[], events: (e.data ?? []) as PlaceEvent[], failed: false }),
      () => live && setRaw({ key, fixes: [], trips: [], events: [], failed: true }),
    );
    return () => {
      live = false;
    };
  }, [id, offset, key]);

  const [built, setBuilt] = useState<{ raw: typeof raw; places: Place[]; segments: Segment[] }>({ raw: null, places: [], segments: [] });
  const ready = raw?.key === key;
  if (ready && (built.raw !== raw || built.places !== places)) {
    setBuilt({ raw, places, segments: buildDay(raw.fixes, places, raw.trips, raw.events) });
  }
  return { segments: ready && built.raw === raw ? built.segments : [], loading: !ready, failed: ready && raw.failed };
}
