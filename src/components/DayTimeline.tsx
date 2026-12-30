import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TRIP_MODE } from '@/lib/activity';
import type { Segment } from '@/lib/dayPath';
import { clockTime, distance, duration, joinNames, speed } from '@/lib/format';
import { useColors, type Colors } from '@/lib/theme';
import type { IconName } from './ui';

const iso = (t: number) => new Date(t).toISOString();
export const clock = (t: number) => clockTime(iso(t));
export const span = (s: Segment) => (s.to - s.from < 60_000 ? clock(s.from) : `${clock(s.from)} – ${clock(s.to)}`);

export function segmentLook(s: Segment, c: Colors): { icon: IconName; tone: string; title: string; detail: string } {
  const brief = s.to - s.from < 60_000;
  if (s.kind === 'gap') return { icon: 'cloud-offline', tone: c.textMuted, title: 'No updates', detail: duration(iso(s.from), iso(s.to)) };
  if (s.kind === 'stop') return { icon: s.place ? ((s.place.icon || 'location') as IconName) : 'pause', tone: c.accent, title: s.place ? `At ${s.place.name}` : brief ? 'Seen here' : 'Stopped', detail: brief ? '' : duration(iso(s.from), iso(s.to)) };
  const m = TRIP_MODE[s.mode];
  return {
    icon: m.icon, tone: c.primary, title: s.active ? m.now : `${m.past} ${distance(s.distance)}`,
    detail: [duration(iso(s.from), iso(s.to)), s.topSpeed ? `top ${speed(s.topSpeed)}` : null].filter(Boolean).join(' · '),
  };
}

/** The day as a list: when each stop and journey started and ended. Tap one to see it on the map. */
export function DayTimeline({ segments, selected, onPress, onRow, nameOf }: { segments: Segment[]; selected?: string; onPress: (s: Segment) => void; onRow?: (id: string, y: number) => void; nameOf: (id: string) => string | undefined }) {
  const c = useColors();
  return (
    <>
      {segments.map((s, i) => {
        const l = segmentLook(s, c);
        const who = (s.kind === 'move' ? s.passengers : s.kind === 'stop' ? s.with : []).map(nameOf).filter((x): x is string => !!x);
        return (
          <Pressable
            key={s.id}
            onPress={() => onPress(s)}
            onLayout={onRow ? (e) => onRow(s.id, e.nativeEvent.layout.y) : undefined}
            accessibilityLabel={`${l.title}, ${span(s)}`}
            style={({ pressed }) => [styles.row, { backgroundColor: selected === s.id ? c.primarySoft : 'transparent', opacity: pressed ? 0.6 : 1 }]}
          >
            <View style={{ alignItems: 'center', width: 36 }}>
              <View style={[styles.icon, { backgroundColor: l.tone + '1F' }]}>
                <Ionicons name={l.icon} size={18} color={l.tone} />
              </View>
              {i < segments.length - 1 && <View style={[styles.line, { backgroundColor: c.border }]} />}
            </View>
            <View style={{ flex: 1, paddingBottom: 14 }}>
              <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>{span(s)}</Text>
              <Text style={{ color: c.text, fontSize: 14, marginTop: 2 }}>
                {l.title}
                {l.detail ? <Text style={{ color: c.textMuted }}> · {l.detail}</Text> : null}
              </Text>
              {who.length > 0 && <Text style={{ color: c.primary, fontSize: 13, marginTop: 2, fontWeight: '600' }}>With {joinNames(who)}</Text>}
            </View>
          </Pressable>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, paddingHorizontal: 10, paddingTop: 8, borderRadius: 14 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  line: { width: 2, flex: 1, marginTop: 4, borderRadius: 1 },
});
