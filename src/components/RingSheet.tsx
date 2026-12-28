import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { ringPhone, ringsLeft, ringStatus, type RingStatus } from '@/lib/safety';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { Sheet } from './Sheet';
import { Button } from './ui';

/** Find a phone: rings it at full volume, even on silent. */
export function RingSheet({ memberId, name, onClose }: { memberId: string | null; name: string; onClose: () => void }) {
  const c = useColors();
  const [left, setLeft] = useState<number | null>(null);
  const [ring, setRing] = useState<{ id: string; status: RingStatus } | null>(null);
  const [busy, setBusy] = useState(false);
  const open = !!memberId;
  const live = ring?.status === 'waiting' || ring?.status === 'ringing';
  const ringId = ring?.id;

  useEffect(() => {
    if (!open) return;
    setRing(null);
    ringsLeft().then(setLeft);
  }, [open]);

  // follow the ring while it's going, also if the sheet stays open for a while
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    if (!open || !ringId || !live) return;
    const t = setInterval(async () => {
      const s = await ringStatus(ringId).catch(() => null);
      if (s && alive.current) setRing((r) => (r?.id === ringId ? { ...r, status: s } : r));
    }, 2000);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [open, ringId, live]);

  const start = async () => {
    if (!memberId) return;
    setBusy(true);
    try {
      const r = await ringPhone(memberId);
      setLeft(r.left);
      setRing({ id: r.id, status: r.status });
    } catch (e) {
      ui.error('Couldn’t ring', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!ring) return;
    await supabase.rpc('stop_ring', { p_ring: ring.id });
    setRing({ ...ring, status: 'stopped' });
  };

  const leftText = left == null ? '' : left === 0 ? 'No rings left today' : `${left} of 3 left today`;
  const text = !ring
    ? 'It rings at full volume, even on silent.'
    : ring.status === 'waiting'
      ? 'Reaching the phone. This can take a couple of minutes if it’s asleep.'
      : ring.status === 'ringing'
        ? 'Ringing now!'
        : ring.status === 'missed'
          ? 'Couldn’t reach the phone. It may be off, offline, or on an older version of the app. This one didn’t count.'
          : 'Ringing stopped.';

  return (
    <Sheet visible={open} onClose={onClose} title={`Ring ${name}’s phone`} subtitle={leftText}>
      <View style={{ alignItems: 'center', paddingVertical: 18, gap: 14 }}>
        <View style={[styles.icon, { backgroundColor: ring?.status === 'ringing' ? c.primary : c.primarySoft }]}>
          {ring?.status === 'waiting' ? <ActivityIndicator size="large" color={c.primary} /> : <Ionicons name="volume-high" size={40} color={ring?.status === 'ringing' ? '#fff' : c.primary} />}
        </View>
        <Text style={{ color: c.text, fontSize: 16, textAlign: 'center', lineHeight: 22 }}>{text}</Text>
      </View>
      {live ? <Button title="Stop" variant="secondary" onPress={stop} /> : <Button title={ring ? 'Ring again' : 'Ring'} icon="volume-high" onPress={start} loading={busy} disabled={left === 0} />}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  icon: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center' },
});
