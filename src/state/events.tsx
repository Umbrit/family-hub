import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { FamilyEvent, Reply } from '@/lib/events';
import { liveChannel } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import { useAuth } from './auth';
import { useFamily } from './family';

type EventsState = {
  events: FamilyEvent[];
  loaded: boolean;
  reload: () => Promise<void>;
  /** say whether you're coming */
  reply: (id: string, status: Reply) => Promise<void>;
};
const Ctx = createContext<EventsState | null>(null);
const KEEP_MS = 180 * 86_400_000;

export function EventsProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const { circle } = useFamily();
  const uid = session?.user.id;
  const cid = circle?.id;
  const [got, setGot] = useState<{ circle: string; events: FamilyEvent[] } | null>(null);

  const reload = useCallback(async () => {
    if (!cid) return;
    const { data, error } = await supabase
      .from('events')
      .select('*, event_replies(user_id, status)')
      .eq('circle_id', cid)
      .gte('starts_at', new Date(Date.now() - KEEP_MS).toISOString())
      .order('starts_at')
      .limit(500);
    if (!error) setGot({ circle: cid, events: (data ?? []) as FamilyEvent[] });
  }, [cid]);

  useEffect(() => {
    if (!cid) return;
    reload();
    // several changes often arrive together (an event and its first reply)
    let t: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (t) clearTimeout(t);
      t = setTimeout(reload, 250);
    };
    const ch = liveChannel(`events-${cid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_replies' }, soon)
      .subscribe();
    return () => {
      if (t) clearTimeout(t);
      supabase.removeChannel(ch);
    };
  }, [cid, reload]);

  const reply = useCallback(
    async (id: string, status: Reply) => {
      if (!uid) return;
      setGot((g) => g && { ...g, events: g.events.map((e) => (e.id === id ? { ...e, event_replies: [...(e.event_replies ?? []).filter((r) => r.user_id !== uid), { user_id: uid, status }] } : e)) });
      const { error } = await supabase.from('event_replies').upsert({ event_id: id, user_id: uid, status, updated_at: new Date().toISOString() });
      if (error) {
        await reload();
        throw error;
      }
    },
    [uid, reload],
  );

  const mine = got && got.circle === cid ? got : null;
  const value = useMemo(() => ({ events: mine?.events ?? [], loaded: !!mine, reload, reply }), [mine, reload, reply]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useEvents(): EventsState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useEvents outside EventsProvider');
  return v;
}
