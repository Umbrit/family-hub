import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { fracToTime, segmentAt, timeToFrac, type Segment } from '@/lib/dayPath';
import { useColors } from '@/lib/theme';
import { clock } from './DayTimeline';

type Live = { day: Segment[]; sh: number[]; width: number; left: number; seg: number; onChange: (t: number) => void };

function makePan(live: RefObject<Live>, box: RefObject<ComponentRef<typeof View> | null>) {
  const to = (x: number) => {
    const s = live.current;
    if (!s.width || !s.day.length) return;
    const t = fracToTime(s.day, s.sh, (x - s.left) / s.width);
    const seg = segmentAt(s.day, t);
    if (seg !== s.seg) {
      s.seg = seg;
      Haptics.selectionAsync().catch(() => undefined); // a tick at each stop and journey
    }
    s.onChange(t);
  };
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => {
      const x = e.nativeEvent.pageX;
      // where the bar is on screen right now (it moves if the phone is turned)
      box.current?.measureInWindow((left: number) => {
        live.current.left = left;
        to(x);
      });
    },
    onPanResponderMove: (_e, g) => to(g.moveX),
  });
}

/** Drag through the day. The bar is made of its stops and journeys; the one being viewed is lit up. */
export function DaySlider({ day, sh, time, onChange }: { day: Segment[]; sh: number[]; time: number; onChange: (t: number) => void }) {
  const c = useColors();
  const box = useRef<ComponentRef<typeof View>>(null);
  const [width, setWidth] = useState(0);
  const live = useRef<Live>({ day, sh, width, left: 0, seg: -1, onChange });
  useEffect(() => {
    live.current = { ...live.current, day, sh, width, onChange };
  });

  // eslint-disable-next-line react-hooks/refs -- the refs are only read on touch, never during render
  const [pan] = useState(() => makePan(live, box));

  const at = segmentAt(day, time);
  const frac = timeToFrac(day, sh, time);
  const jump = (dir: 1 | -1) => {
    const n = day[Math.max(0, Math.min(day.length - 1, at + dir))];
    if (n) onChange(n.from);
  };

  return (
    <View
      ref={box}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      {...pan.panHandlers}
      style={styles.hit}
      accessibilityRole="adjustable"
      accessibilityLabel="Time of day"
      accessibilityValue={{ text: clock(time) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => jump(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
    >
      <View pointerEvents="none" style={styles.track}>
        {day.map((s, i) => {
          const tone = s.kind === 'move' ? c.primary : s.kind === 'stop' ? c.accent : c.textMuted;
          return <View key={s.id} style={{ flex: sh[i], height: i === at ? 14 : 8, borderRadius: 7, backgroundColor: tone, opacity: i === at ? 1 : s.kind === 'gap' ? 0.2 : 0.35 }} />;
        })}
      </View>
      <View pointerEvents="none" style={[styles.thumb, { left: frac * width - 14, borderColor: c.primary }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  hit: { height: 48, justifyContent: 'center' },
  track: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  thumb: {
    position: 'absolute', top: 10, width: 28, height: 28, borderRadius: 14, borderWidth: 4, backgroundColor: '#fff',
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 5,
  },
});
