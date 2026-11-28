import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useColors } from '@/lib/theme';

/**
 * Pure-JS slider (no native module). Uses a square-root scale so small values
 * get fine control: half way along ≈ a quarter of the range.
 */
export function Slider({
  value,
  min,
  max,
  onChange,
  onComplete,
  round = (v) => Math.round(v),
  accessibilityLabel,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  onComplete?: (v: number) => void;
  round?: (v: number) => number;
  accessibilityLabel?: string;
}) {
  const c = useColors();
  const [width, setWidth] = useState(0);
  const box = useRef<ComponentRef<typeof View>>(null);
  const [left, setLeft] = useState(0);
  const toFrac = (v: number) => Math.sqrt(Math.max(0, Math.min(1, (v - min) / (max - min))));
  const toValue = (f: number) => round(min + (max - min) * Math.max(0, Math.min(1, f)) ** 2);
  const frac = toFrac(value);

  // latest inputs for the gesture callbacks (synced after each render)
  const live = useRef({ value, width, left, onChange, onComplete, latest: value });
  useEffect(() => {
    live.current = { ...live.current, value, width, left, onChange, onComplete };
  });

  const pan = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- gesture callbacks only run on touch, never during render
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          const s = live.current;
          if (!s.width) return;
          const v = toValue((e.nativeEvent.pageX - s.left) / s.width);
          s.latest = v;
          if (v !== s.value) s.onChange(v);
          Haptics.selectionAsync().catch(() => undefined);
        },
        onPanResponderMove: (_e, g) => {
          const s = live.current;
          if (!s.width) return;
          const v = toValue((g.moveX - s.left) / s.width);
          if (v !== s.latest) {
            s.latest = v;
            s.onChange(v);
          }
        },
        onPanResponderRelease: () => live.current.onComplete?.(live.current.latest),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [min, max],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    setWidth(e.nativeEvent.layout.width);
    box.current?.measureInWindow((x: number) => setLeft(x));
  };
  const step = (dir: 1 | -1) => {
    const v = toValue(frac + dir * 0.04);
    onChange(v);
    onComplete?.(v);
  };

  return (
    <View
      ref={box}
      onLayout={onLayout}
      {...pan.panHandlers}
      style={styles.hit}
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min, max, now: Math.round(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
    >
      <View style={[styles.track, { backgroundColor: c.input }]}>
        <View style={[styles.fill, { width: frac * width, backgroundColor: c.primary }]} />
      </View>
      <View pointerEvents="none" style={[styles.thumb, { left: frac * width - 15, borderColor: c.primary, backgroundColor: '#fff' }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  hit: { height: 44, justifyContent: 'center' },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  thumb: {
    position: 'absolute',
    top: 7,
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 3,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
});
