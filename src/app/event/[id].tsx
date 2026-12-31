import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FamilyMap, MapMarker } from '@/components/FamilyMap';
import { PeopleMarkers } from '@/components/PeopleMarkers';
import { RideSheet } from '@/components/RideSheet';
import { Avatar, Button, Card, Empty, SectionTitle, type IconName } from '@/components/ui';
import { distanceTo, isLive, isPast, reminders, REPEATS, whenText, type Reply } from '@/lib/events';
import { startEta } from '@/lib/eta';
import { distance } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { Member } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useUnits } from '@/lib/units';
import { useAuth } from '@/state/auth';
import { useEvents } from '@/state/events';
import { useFamily } from '@/state/family';

const REPLIES: { id: Reply; label: string; icon: IconName }[] = [
  { id: 'yes', label: 'Going', icon: 'checkmark-circle' },
  { id: 'maybe', label: 'Maybe', icon: 'help-circle' },
  { id: 'no', label: 'Can’t', icon: 'close-circle' },
];

export default function EventScreen() {
  const c = useColors();
  useUnits();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const { members, isAdmin, memberById } = useFamily();
  const { events, loaded, reload, reply } = useEvents();
  const [now, setNow] = useState(() => Date.now());
  const [ride, setRide] = useState<Member[] | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const e = events.find((x) => x.id === id);
  const me = session?.user.id;

  if (!e)
    return loaded ? (
      <Empty icon="calendar" title="This event is gone" body="It may have been deleted, or belong to another circle." />
    ) : (
      <ActivityIndicator color={c.primary} style={{ marginTop: 60 }} />
    );

  const canEdit = e.created_by === me || isAdmin;
  const statusOf = (u: string) => e.event_replies?.find((r) => r.user_id === u)?.status;
  const mine = me ? statusOf(me) : undefined;
  const spot = e.lat != null && e.lng != null ? { lat: e.lat, lng: e.lng } : null;
  const live = isLive(e, now);
  const over = isPast(e, now);
  const extra = [e.repeats !== 'never' ? `Repeats ${e.repeats}` : null, e.remind_min != null ? `Reminder: ${reminders(e.all_day).find((r) => r.min === e.remind_min)?.label ?? `${e.remind_min} min`}${e.all_day || !e.remind_min ? '' : ' before'}` : null].filter(Boolean).join(' · ');

  const answer = async (s: Reply) => {
    Haptics.selectionAsync().catch(() => undefined);
    try {
      await reply(e.id, s);
    } catch (err) {
      ui.error('Couldn’t save your answer', errorMessage(err));
    }
  };

  const navigate = () => {
    if (!spot) return;
    const url = Platform.OS === 'ios' ? `maps://?daddr=${spot.lat},${spot.lng}` : `google.navigation:q=${spot.lat},${spot.lng}`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.openstreetmap.org/directions?route=%3B${spot.lat}%2C${spot.lng}`));
  };

  const shareEta = async () => {
    if (!spot || !me) return;
    try {
      await startEta({ circle_id: e.circle_id, subject_id: me, dest_name: e.place_name || e.title, dest_lat: spot.lat, dest_lng: spot.lng, place_id: e.place_id }, me);
      ui.toast('Your family can see when you’ll get there');
    } catch (err) {
      ui.error('Couldn’t share your ETA', errorMessage(err));
    }
  };

  const remove = async () => {
    const ok = await ui.confirm({
      title: `Delete ${e.title}?`,
      message: e.repeats === 'never' ? 'It will be removed for everyone.' : 'Every repeat will be removed for everyone.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('events').delete().eq('id', e.id);
    if (error) return ui.error('Couldn’t delete', errorMessage(error));
    if (router.canGoBack()) router.back();
    else router.replace('/events');
    reload();
    ui.toast('Event deleted');
  };

  const order: Record<string, number> = { yes: 0, maybe: 1, none: 2, no: 3 };
  const people = [...members].sort((a, b) => order[statusOf(a.id) ?? 'none'] - order[statusOf(b.id) ?? 'none']);
  const line = (m: (typeof members)[number]) => {
    const s = statusOf(m.id);
    const d = live && s !== 'no' ? distanceTo(e, m) : null;
    if (d === 0) return { text: 'Here', tone: c.accent, icon: 'location' as IconName };
    if (d != null) return { text: `${distance(d)} away`, tone: c.primary, icon: 'navigate' as IconName };
    const r = REPLIES.find((x) => x.id === s);
    return { text: r?.label ?? 'No answer yet', tone: s === 'yes' ? c.accent : s === 'no' ? c.danger : c.textMuted, icon: r?.icon ?? ('ellipse-outline' as IconName) };
  };

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ paddingBottom: 32 }}>
      <Stack.Screen
        options={{
          title: '',
          headerRight: canEdit
            ? () => (
                <Pressable onPress={() => router.push({ pathname: '/event/edit', params: { id: e.id } })} hitSlop={10} accessibilityRole="button" accessibilityLabel="Edit event" style={{ paddingHorizontal: 8 }}>
                  <Text style={{ color: c.primary, fontSize: 16, fontWeight: '800' }}>Edit</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      {spot && (
        <View style={styles.map}>
          <FamilyMap style={StyleSheet.absoluteFill} initial={{ ...spot, zoom: 14 }}>
            <MapMarker coord={spot} anchor="center">
              <View style={[styles.pin, { backgroundColor: c.card }]}>
                <Text style={{ fontSize: 20 }}>{e.emoji}</Text>
              </View>
            </MapMarker>
            {live ? (
              <PeopleMarkers members={members.filter((m) => m.location && !m.sharing_paused && statusOf(m.id) !== 'no' && distanceTo(e, m) !== 0)} now={now} onRide={setRide} />
            ) : undefined}
          </FamilyMap>
        </View>
      )}
      <View style={{ paddingHorizontal: 16 }}>
        <View style={[styles.hero, { backgroundColor: c.card, marginTop: spot ? -28 : 8 }]}>
          {!spot && <Text style={{ fontSize: 40, marginBottom: 6 }}>{e.emoji}</Text>}
          <Text style={{ color: c.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.4 }}>{e.title}</Text>
          <Text style={{ color: c.primary, fontSize: 16, fontWeight: '700', marginTop: 4 }}>{whenText(e, now)}</Text>
          {!!e.place_name && <Text style={{ color: c.textMuted, fontSize: 15, marginTop: 4 }}>{e.place_name}</Text>}
          {!!extra && <Text style={{ color: c.textMuted, fontSize: 13.5, marginTop: 4 }}>{extra}</Text>}
          {!!e.notes && <Text style={{ color: c.text, fontSize: 15, lineHeight: 21, marginTop: 12 }}>{e.notes}</Text>}
          {spot && !over && (
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <Button title="Navigate" icon="navigate" variant="secondary" onPress={navigate} style={{ flex: 1, height: 46, paddingHorizontal: 8 }} />
              {live && mine !== 'no' && <Button title="Share ETA" icon="time" variant="secondary" onPress={shareEta} style={{ flex: 1, height: 46, paddingHorizontal: 8 }} />}
            </View>
          )}
        </View>

        {!over && (
          <>
            <SectionTitle>Are you coming?</SectionTitle>
            <View style={styles.replies}>
              {REPLIES.map((r) => {
                const on = mine === r.id;
                const tone = r.id === 'yes' ? c.accent : r.id === 'no' ? c.danger : c.primary;
                return (
                  <Pressable key={r.id} onPress={() => answer(r.id)} accessibilityRole="button" accessibilityState={{ selected: on }} style={({ pressed }) => [styles.reply, { backgroundColor: on ? tone : c.card, opacity: pressed ? 0.8 : 1 }]}>
                    <Ionicons name={r.icon} size={20} color={on ? '#fff' : tone} />
                    <Text style={{ color: on ? '#fff' : c.text, fontWeight: '800', fontSize: 15 }}>{r.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}

        <SectionTitle>{live ? 'Who’s there' : 'Family'}</SectionTitle>
        <Card>
          {people.map((m) => {
            const l = line(m);
            return (
              <View key={m.id} style={styles.person}>
                <Avatar id={m.id} name={m.display_name} color={m.avatar_color} size={38} />
                <Text style={{ flex: 1, color: c.text, fontSize: 16, fontWeight: '700' }} numberOfLines={1}>
                  {m.id === me ? 'You' : m.display_name}
                </Text>
                <Ionicons name={l.icon} size={16} color={l.tone} />
                <Text style={{ color: l.tone, fontWeight: '700', fontSize: 14 }}>{l.text}</Text>
              </View>
            );
          })}
        </Card>
        {!!memberById(e.created_by) && <Text style={{ color: c.textMuted, fontSize: 13, textAlign: 'center' }}>Added by {e.created_by === me ? 'you' : memberById(e.created_by)?.display_name}</Text>}
        {canEdit && <Button title="Delete event" variant="ghost" color={c.danger} onPress={remove} />}
      </View>
      <RideSheet people={ride} onClose={() => setRide(null)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  map: { height: 210, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  pin: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', elevation: 5, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 5, shadowOffset: { width: 0, height: 2 } },
  hero: { borderRadius: 28, padding: 20, marginBottom: 8, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  replies: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  reply: { flex: 1, height: 52, borderRadius: 26, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
});
