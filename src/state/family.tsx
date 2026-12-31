import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useEtaEngine } from '@/lib/eta';
import { supabase } from '@/lib/supabase';
import type { Circle, CircleMember, Member, MemberLocation, Place, Profile } from '@/lib/types';
import { useAuth } from './auth';
import { syncPhotos } from '@/lib/photos';
import { liveChannel } from '@/lib/realtime';

const ACTIVE_KEY = 'fh.activeCircle';

type FamilyState = {
  ready: boolean;
  circles: Circle[];
  circle: Circle | null;
  members: Member[];
  places: Place[];
  isAdmin: boolean;
  selectCircle: (id: string) => Promise<void>;
  reload: () => Promise<void>;
  /** rename someone just for you (null/empty = back to their own name) */
  setNickname: (id: string, name: string | null) => Promise<void>;
  memberById: (id: string | null | undefined) => Member | undefined;
  placeById: (id: string | null | undefined) => Place | undefined;
};

const Ctx = createContext<FamilyState | null>(null);

export function FamilyProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const uid = session?.user.id;
  const [ready, setReady] = useState(false);
  const [circles, setCircles] = useState<Circle[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [memberRows, setMemberRows] = useState<CircleMember[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [locations, setLocations] = useState<Record<string, MemberLocation>>({});
  const [places, setPlaces] = useState<Place[]>([]);
  const [nicks, setNicks] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!uid) return;
    supabase
      .from('member_nicknames')
      .select('subject_id,nickname')
      .then(({ data }: { data: { subject_id: string; nickname: string }[] | null }) =>
        setNicks(Object.fromEntries((data ?? []).map((r) => [r.subject_id, r.nickname]))),
      );
  }, [uid]);

  const setNickname = useCallback(
    async (id: string, name: string | null) => {
      const nick = name?.trim() ?? '';
      if (!uid) return;
      const { error } = nick
        ? await supabase.from('member_nicknames').upsert({ owner_id: uid, subject_id: id, nickname: nick })
        : await supabase.from('member_nicknames').delete().eq('owner_id', uid).eq('subject_id', id);
      if (error) throw error;
      setNicks((prev) => {
        const next = { ...prev };
        if (nick) next[id] = nick;
        else delete next[id];
        return next;
      });
    },
    [uid],
  );

  const loadCircles = useCallback(async () => {
    if (!uid) {
      setCircles([]);
      setActiveId(null);
      setReady(true);
      return;
    }
    const { data } = await supabase
      .from('circle_members')
      .select('circles(*)')
      .eq('user_id', uid)
      .order('joined_at');
    const list = ((data ?? []) as unknown as { circles: Circle | null }[])
      .map((r) => r.circles)
      .filter((c): c is Circle => !!c);
    setCircles(list);
    const stored = await AsyncStorage.getItem(ACTIVE_KEY);
    const next = list.find((c) => c.id === stored)?.id ?? list[0]?.id ?? null;
    setActiveId(next);
    setReady(true);
  }, [uid]);

  const loadCircleData = useCallback(async (circleId: string | null) => {
    if (!circleId) {
      setMemberRows([]);
      setPlaces([]);
      return;
    }
    const [{ data: mem }, { data: pl }] = await Promise.all([
      supabase.from('circle_members').select('*').eq('circle_id', circleId).order('joined_at'),
      supabase.from('places').select('*').eq('circle_id', circleId).order('created_at'),
    ]);
    const rows = (mem ?? []) as CircleMember[];
    setMemberRows(rows);
    setPlaces((pl ?? []) as Place[]);
    const ids = rows.map((r) => r.user_id);
    if (ids.length) {
      const [{ data: profs }, { data: locs }] = await Promise.all([
        supabase.from('profiles').select('*').in('id', ids),
        supabase.from('member_locations').select('*').in('user_id', ids),
      ]);
      setProfiles(Object.fromEntries(((profs ?? []) as Profile[]).map((p) => [p.id, p])));
      setLocations(Object.fromEntries(((locs ?? []) as MemberLocation[]).map((l) => [l.user_id, l])));
    }
  }, []);

  useEffect(() => {
    setReady(false);
    loadCircles();
  }, [loadCircles]);

  useEffect(() => {
    loadCircleData(activeId);
  }, [activeId, loadCircleData]);

  useEffect(() => {
    syncPhotos(Object.values(profiles));
  }, [profiles]);

  // live updates
  useEffect(() => {
    if (!uid || !activeId) return;
    const ch = liveChannel(`family-${activeId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'member_locations' }, (payload) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<MemberLocation>;
          const gone = old.user_id;
          if (gone)
            setLocations((prev) => {
              const next = { ...prev };
              delete next[gone];
              return next;
            });
          return;
        }
        const row = payload.new as MemberLocation;
        if (row?.user_id) setLocations((prev) => ({ ...prev, [row.user_id]: row }));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'places', filter: `circle_id=eq.${activeId}` }, () => {
        supabase
          .from('places')
          .select('*')
          .eq('circle_id', activeId)
          .order('created_at')
          .then(({ data }) => setPlaces((data ?? []) as Place[]));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'circle_members', filter: `circle_id=eq.${activeId}` }, () => {
        loadCircleData(activeId);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, (payload) => {
        const p = payload.new as Profile;
        setProfiles((prev) => (prev[p.id] ? { ...prev, [p.id]: p } : prev));
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [uid, activeId, loadCircleData]);

  const selectCircle = useCallback(async (id: string) => {
    await AsyncStorage.setItem(ACTIVE_KEY, id);
    setActiveId(id);
  }, []);

  const reload = useCallback(async () => {
    await loadCircles();
    await loadCircleData(activeId);
  }, [loadCircles, loadCircleData, activeId]);

  const members = useMemo<Member[]>(
    () =>
      memberRows
        .filter((r) => profiles[r.user_id])
        .map((r) => {
          const p = profiles[r.user_id];
          return { ...p, display_name: nicks[r.user_id] ?? p.display_name, real_name: p.display_name, role: r.role, location: locations[r.user_id] ?? null };
        }),
    [memberRows, profiles, locations, nicks],
  );

  useEtaEngine(activeId, locations);

  const circle = circles.find((c) => c.id === activeId) ?? null;
  const isAdmin = memberRows.some((r) => r.user_id === uid && r.role === 'admin');
  const memberById = useCallback((id: string | null | undefined) => members.find((m) => m.id === id), [members]);
  const placeById = useCallback((id: string | null | undefined) => places.find((p) => p.id === id), [places]);

  const value = useMemo(
    () => ({ ready, circles, circle, members, places, isAdmin, selectCircle, reload, setNickname, memberById, placeById }),
    [ready, circles, circle, members, places, isAdmin, selectCircle, reload, setNickname, memberById, placeById],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFamily(): FamilyState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFamily outside FamilyProvider');
  return v;
}
