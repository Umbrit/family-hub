/**
 * Live ETA: "When will Dad get to the station?"
 * Anyone in the circle can set where someone is heading (a saved place or any
 * address). Phones with the app open work out the ETA with the free
 * OpenStreetMap router (no key, no account) and share it, so everyone sees the
 * same number. The server tells whoever set it when the person arrives.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { activityOf } from './activity';
import { haversine } from './format';
import { supabase } from './supabase';
import type { MemberLocation } from './types';
import { liveChannel } from './realtime';

export type EtaWatch = {
  id: string;
  circle_id: string;
  subject_id: string;
  created_by: string;
  dest_name: string;
  dest_lat: number;
  dest_lng: number;
  place_id: string | null;
  active: boolean;
  eta_seconds: number | null;
  distance_m: number | null;
  route: [number, number][] | null;
  computed_at: string | null;
  arrived_at: string | null;
  created_at: string;
};

type LatLng = { lat: number; lng: number };
const ROUTER = 'https://routing.openstreetmap.de';

/** Route + travel time from the free OpenStreetMap router, or a rough estimate if it can't be reached. */
export async function routeEta(from: LatLng, to: LatLng, how: 'car' | 'bike' | 'foot'): Promise<{ seconds: number; meters: number; route: [number, number][] | null }> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 12_000);
    const url = `${ROUTER}/routed-${how}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=simplified&geometries=geojson`;
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(t);
    const j = (await r.json()) as { code: string; routes?: { duration: number; distance: number; geometry: { coordinates: [number, number][] } }[] };
    const best = j.routes?.[0];
    if (j.code === 'Ok' && best) {
      const coords = best.geometry.coordinates;
      // keep the shared copy small
      const step = Math.max(1, Math.ceil(coords.length / 150));
      const route = coords.filter((_, i) => i % step === 0 || i === coords.length - 1);
      return { seconds: Math.round(best.duration), meters: Math.round(best.distance), route };
    }
  } catch {
    // offline or router busy: fall back below
  }
  const straight = haversine(from.lat, from.lng, to.lat, to.lng);
  const speed = how === 'foot' ? 1.3 : how === 'bike' ? 4.5 : 11; // m/s, roads aren't straight
  return { seconds: Math.round((straight * 1.35) / speed), meters: Math.round(straight * 1.35), route: null };
}

const howFor = (l: MemberLocation): 'car' | 'bike' | 'foot' => {
  const a = activityOf(l);
  return a === 'walking' || a === 'running' ? 'foot' : a === 'cycling' ? 'bike' : 'car';
};

// ---------- shared list of live ETAs for the current circle ----------
let watches: EtaWatch[] = [];
const ls = new Set<() => void>();
const setWatches = (w: EtaWatch[]) => {
  watches = w;
  ls.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  ls.add(l);
  return () => ls.delete(l);
};
export const useEtaWatches = () => useSyncExternalStore(subscribe, () => watches);
export const etaFor = (list: EtaWatch[], subjectId: string) => list.find((w) => w.subject_id === subjectId && w.active);

export async function startEta(w: Pick<EtaWatch, 'circle_id' | 'subject_id' | 'dest_name' | 'dest_lat' | 'dest_lng' | 'place_id'>, createdBy: string) {
  const { data, error } = await supabase.from('eta_watches').insert({ ...w, created_by: createdBy }).select().single();
  if (error) throw error;
  setWatches([data as EtaWatch, ...watches.map((x) => (x.subject_id === w.subject_id ? { ...x, active: false } : x))]);
  return data as EtaWatch;
}

export async function stopEta(id: string) {
  setWatches(watches.map((w) => (w.id === id ? { ...w, active: false } : w)));
  await supabase.from('eta_watches').update({ active: false }).eq('id', id);
}

/** "12 min", "1 hr 5 min" */
export function etaText(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
}

/**
 * Keeps the circle's ETAs loaded and, while the app is open, recalculates
 * them about every minute (sooner when the person has moved).
 */
export function useEtaEngine(circleId: string | null, locations: Record<string, MemberLocation | null | undefined>) {
  useEffect(() => {
    if (!circleId) {
      setWatches([]);
      return;
    }
    const load = () =>
      supabase
        .from('eta_watches')
        .select('*')
        .eq('circle_id', circleId)
        .eq('active', true)
        .then(({ data }: { data: EtaWatch[] | null }) => setWatches(data ?? []));
    load();
    const ch = liveChannel(`eta-${circleId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'eta_watches', filter: `circle_id=eq.${circleId}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [circleId]);

  const locKey = JSON.stringify(watches.filter((w) => w.active).map((w) => [w.id, locations[w.subject_id]?.updated_at]));
  useEffect(() => {
    let dead = false;
    const tick = async () => {
      if (AppState.currentState !== 'active') return;
      for (const w of watches.filter((x) => x.active)) {
        const l = locations[w.subject_id];
        if (!l || dead) continue;
        const fresh = w.computed_at && Date.now() - new Date(w.computed_at).getTime() < 60_000;
        if (fresh) continue;
        const r = await routeEta({ lat: l.lat, lng: l.lng }, { lat: w.dest_lat, lng: w.dest_lng }, howFor(l));
        if (dead) return;
        const patch = { eta_seconds: r.seconds, distance_m: r.meters, route: r.route, computed_at: new Date().toISOString() };
        setWatches(watches.map((x) => (x.id === w.id ? { ...x, ...patch } : x)));
        supabase.from('eta_watches').update(patch).eq('id', w.id).eq('active', true).then(() => undefined);
      }
    };
    tick();
    const t = setInterval(tick, 20_000);
    return () => {
      dead = true;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locKey]);
}
