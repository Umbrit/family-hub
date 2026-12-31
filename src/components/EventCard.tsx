import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { isOn, isPast, startOf, timeText, type FamilyEvent } from '@/lib/events';
import { useColors } from '@/lib/theme';
import { useFamily } from '@/state/family';
import { Avatar } from './ui';

export const openEvent = (id: string) => router.push({ pathname: '/event/[id]', params: { id } });

/** One event in the list: the date, what it is, and who's coming. */
export function EventCard({ event: e, now }: { event: FamilyEvent; now: number }) {
  const c = useColors();
  const { memberById } = useFamily();
  const d = new Date(startOf(e));
  const on = isOn(e, now);
  const going = (e.event_replies ?? []).filter((r) => r.status === 'yes').map((r) => memberById(r.user_id)).filter((m) => !!m);
  return (
    <Pressable onPress={() => openEvent(e.id)} accessibilityRole="button" accessibilityLabel={e.title} style={({ pressed }) => [styles.card, { backgroundColor: c.card, opacity: isPast(e, now) ? 0.6 : pressed ? 0.85 : 1 }]}>
      <View style={[styles.date, { backgroundColor: on ? c.primary : c.primarySoft }]}>
        <Text style={{ color: on ? '#fff' : c.primary, fontSize: 11.5, fontWeight: '800' }}>{d.toLocaleDateString([], { month: 'short' })}</Text>
        <Text style={{ color: on ? '#fff' : c.text, fontSize: 20, fontWeight: '800', marginTop: -1 }}>{d.getDate()}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontSize: 16.5, fontWeight: '700' }} numberOfLines={1}>
          {e.emoji} {e.title}
        </Text>
        <Text style={{ color: on ? c.primary : c.textMuted, fontSize: 13.5, marginTop: 3, fontWeight: on ? '700' : '400' }} numberOfLines={1}>
          {[on && !e.all_day ? 'On now' : null, timeText(e), e.place_name].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {going.slice(0, 3).map((m, i) => (
          <View key={m.id} style={{ marginLeft: i ? -9 : 0 }}>
            <Avatar id={m.id} name={m.display_name} color={m.avatar_color} size={27} ring={c.card} />
          </View>
        ))}
        {going.length > 3 && <Text style={{ color: c.textMuted, fontWeight: '700', fontSize: 13, alignSelf: 'center', marginLeft: 3 }}>+{going.length - 3}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 24, marginBottom: 10 },
  date: { width: 52, height: 54, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
