import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { startEta } from '@/lib/eta';
import { errorMessage } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';
import { Sheet } from './Sheet';
import type { IconName } from './ui';

/** Pick where someone is heading (a saved place or any address) to see their live ETA. */
export function EtaSheet({ subjectId, onClose }: { subjectId: string | null; onClose: () => void }) {
  const c = useColors();
  const { session } = useAuth();
  const { circle, places, memberById } = useFamily();
  const m = memberById(subjectId);
  const isMe = subjectId === session?.user.id;
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  const go = async (dest: { name: string; lat: number; lng: number; place_id?: string | null }) => {
    if (!circle || !session || !subjectId) return;
    setBusy(true);
    try {
      await startEta({ circle_id: circle.id, subject_id: subjectId, dest_name: dest.name, dest_lat: dest.lat, dest_lng: dest.lng, place_id: dest.place_id ?? null }, session.user.id);
      setQ('');
      onClose();
      ui.toast(isMe ? `Sharing your ETA to ${dest.name}` : `Tracking ${m?.display_name ?? 'their'} ETA to ${dest.name}`);
    } catch (e) {
      ui.error('Couldn’t start', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const search = async () => {
    const text = q.trim();
    if (!text) return;
    setBusy(true);
    try {
      const [hit] = await Location.geocodeAsync(text);
      if (!hit) {
        setBusy(false);
        return ui.error('Address not found', 'Try a fuller address or a postcode.');
      }
      await go({ name: text, lat: hit.latitude, lng: hit.longitude });
    } catch (e) {
      setBusy(false);
      ui.error('Search failed', errorMessage(e));
    }
  };

  return (
    <Sheet
      visible={!!subjectId}
      onClose={onClose}
      title={isMe ? 'Share your ETA' : `${m?.display_name ?? 'Their'}’s ETA`}
      subtitle={isMe ? 'Where are you heading? Your family will see when you’ll get there.' : 'Where are they heading? You’ll see when they’ll get there, live.'}
    >
      <View style={[styles.search, { backgroundColor: c.input }]}>
        <Ionicons name="search" size={18} color={c.textMuted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          onSubmitEditing={search}
          returnKeyType="go"
          placeholder="Address or postcode"
          placeholderTextColor={c.textMuted}
          style={{ flex: 1, marginLeft: 8, color: c.text, fontSize: 16 }}
        />
        {busy ? (
          <ActivityIndicator color={c.primary} />
        ) : (
          !!q.trim() && (
            <Pressable onPress={search} hitSlop={8}>
              <Text style={{ color: c.primary, fontWeight: '800', fontSize: 15 }}>Go</Text>
            </Pressable>
          )
        )}
      </View>
      {places.length > 0 && <Text style={[styles.label, { color: c.textMuted }]}>YOUR PLACES</Text>}
      <ScrollView style={{ maxHeight: 280 }} keyboardShouldPersistTaps="handled">
        {places.map((p) => (
          <Pressable
            key={p.id}
            disabled={busy}
            onPress={() => go({ name: p.name, lat: p.lat, lng: p.lng, place_id: p.id })}
            style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
          >
            <View style={[styles.icon, { backgroundColor: c.primarySoft }]}>
              <Ionicons name={p.icon as IconName} size={20} color={c.primary} />
            </View>
            <Text style={{ flex: 1, color: c.text, fontSize: 16, fontWeight: '600' }}>{p.name}</Text>
            <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
          </Pressable>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', height: 50, borderRadius: 14, paddingHorizontal: 14 },
  label: { fontSize: 12, fontWeight: '800', marginTop: 18, marginBottom: 4, letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
