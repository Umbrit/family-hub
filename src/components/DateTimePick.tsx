import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { midnight, monthGrid } from '@/lib/events';
import { hhmm } from '@/lib/safety';
import { useColors } from '@/lib/theme';

/** A month at a time; tap a day. */
export function MonthPick({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  const c = useColors();
  const [at, setAt] = useState({ y: value.getFullYear(), m: value.getMonth() });
  const today = midnight(new Date()).getTime();
  const step = (n: number) => {
    const d = new Date(at.y, at.m + n, 1);
    setAt({ y: d.getFullYear(), m: d.getMonth() });
  };
  const days = monthGrid(at.y, at.m);
  // most months need five rows, not six
  const shown = days[35].getMonth() === at.m ? days : days.slice(0, 35);
  return (
    <View>
      <View style={styles.head}>
        <Arrow icon="chevron-back" label="Previous month" onPress={() => step(-1)} />
        <Text style={[styles.month, { color: c.text }]}>{new Date(at.y, at.m, 1).toLocaleDateString([], { month: 'long', year: 'numeric' })}</Text>
        <Arrow icon="chevron-forward" label="Next month" onPress={() => step(1)} />
      </View>
      <View style={styles.grid}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <Text key={i} style={[styles.dow, { color: c.textMuted }]}>
            {d}
          </Text>
        ))}
        {shown.map((d) => {
          const on = d.toDateString() === value.toDateString();
          const other = d.getMonth() !== at.m;
          return (
            <Pressable key={d.toDateString()} onPress={() => onChange(d)} accessibilityRole="button" accessibilityLabel={d.toDateString()} accessibilityState={{ selected: on }} style={styles.cell}>
              <View style={[styles.day, on && { backgroundColor: c.primary }, !on && d.getTime() === today && { backgroundColor: c.primarySoft }]}>
                <Text style={{ fontSize: 15, fontWeight: '700', color: on ? '#fff' : d.getTime() === today ? c.primary : c.text, opacity: other || d.getTime() < today ? 0.35 : 1 }}>{d.getDate()}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Arrow({ icon, label, onPress }: { icon: 'chevron-back' | 'chevron-forward'; label: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.arrow, { backgroundColor: c.input, opacity: pressed ? 0.6 : 1 }]}>
      <Ionicons name={icon} size={18} color={c.text} />
    </Pressable>
  );
}

/** Tap an hour, then the minutes. Everything is on screen at once: no spinning wheels. */
export function TimePick({ value, onChange }: { value: number; onChange: (mins: number) => void }) {
  const c = useColors();
  const h = Math.floor(value / 60);
  const m = value % 60;
  const cell = (key: string, label: string, on: boolean, press: () => void, said: string) => (
    <Pressable key={key} onPress={press} accessibilityRole="button" accessibilityLabel={said} accessibilityState={{ selected: on }} style={styles.time}>
      <View style={[styles.timeIn, { backgroundColor: on ? c.primary : c.input }]}>
        <Text style={{ color: on ? '#fff' : c.text, fontWeight: '700', fontSize: 15 }}>{label}</Text>
      </View>
    </Pressable>
  );
  return (
    <View>
      <Text style={[styles.what, { color: c.textMuted }]}>Hour</Text>
      <View style={styles.grid}>{Array.from({ length: 24 }, (_, i) => cell(`h${i}`, String(i).padStart(2, '0'), i === h, () => onChange(i * 60 + m), `${i} hours`))}</View>
      <Text style={[styles.what, { color: c.textMuted, marginTop: 10 }]}>Minutes</Text>
      <View style={styles.grid}>
        {Array.from({ length: 12 }, (_, i) => cell(`m${i}`, `:${String(i * 5).padStart(2, '0')}`, i * 5 === m, () => onChange(h * 60 + i * 5), `${i * 5} minutes, ${hhmm(h * 60 + i * 5)}`))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  month: { fontSize: 16, fontWeight: '800' },
  arrow: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  dow: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 12, fontWeight: '700', paddingVertical: 6 },
  cell: { width: `${100 / 7}%`, height: 42, alignItems: 'center', justifyContent: 'center' },
  day: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  what: { fontSize: 13, fontWeight: '700', marginBottom: 4, marginLeft: 4 },
  time: { width: `${100 / 6}%`, padding: 3 },
  timeIn: { height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
});
