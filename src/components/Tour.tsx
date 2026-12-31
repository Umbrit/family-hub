import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { endTour, nextStep, RELEASES, startTour, useTour } from '@/lib/tour';
import { useColors } from '@/lib/theme';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';
import type { IconName } from './ui';

const targets = new Map<string, ComponentRef<typeof View>>();

/** Wrap a button so the tour can point at it. */
export function TourTarget({ id, style, children }: { id: string; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    const v = ref.current;
    if (v) targets.set(id, v);
    return () => {
      if (targets.get(id) === v) targets.delete(id);
    };
  }, [id]);
  return (
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  );
}

type Rect = { x: number; y: number; w: number; h: number };

/** The "what's new" card and the guided tour on top of the whole app. */
export function TourHost() {
  const c = useColors();
  const { release, touring, step } = useTour();
  const { session } = useAuth();
  const { members } = useFamily();
  const win = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [rect, setRect] = useState<Rect | null>(null);
  const [bob] = useState(() => new Animated.Value(0));
  const s = release?.steps[step];
  const other = members.find((m) => m.id !== session?.user.id)?.id;

  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([Animated.timing(bob, { toValue: 1, duration: 450, useNativeDriver: true }), Animated.timing(bob, { toValue: 0, duration: 450, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [bob]);

  // open the step's screen, then find the thing to point at
  useEffect(() => {
    if (!touring || !s) return;
    let dead = false;
    setRect(null);
    if (s.route) {
      try {
        router.navigate(s.route({ otherMemberId: other }) as never);
      } catch {
        // ignore
      }
    }
    let tries = 0;
    const find = () => {
      if (dead || !s.target) return;
      const v = targets.get(s.target);
      if (v)
        v.measureInWindow((x, y, w, h) => {
          if (dead) return;
          if (w > 0 && h > 0) setRect({ x, y, w, h });
          else if (tries++ < 20) setTimeout(find, 250);
        });
      else if (tries++ < 20) setTimeout(find, 250);
    };
    setTimeout(find, 450);
    return () => {
      dead = true;
    };
  }, [touring, step, s, other]);

  if (!release) return null;

  if (!touring) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.dim, { justifyContent: 'center', padding: 24 }]}>
        <View style={[styles.card, { backgroundColor: c.card }]}>
          <View style={[styles.badge, { backgroundColor: c.primarySoft }]}>
            <Ionicons name="sparkles" size={26} color={c.primary} />
          </View>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '800', textAlign: 'center', marginTop: 12 }}>{release.title}</Text>
          <View style={{ marginTop: 14, gap: 12 }}>
            {release.points.map((p) => (
              <View key={p.text} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                <Ionicons name={p.icon as IconName} size={20} color={c.primary} />
                <Text style={{ color: c.text, fontSize: 15, flex: 1, lineHeight: 21 }}>{p.text}</Text>
              </View>
            ))}
          </View>
          <Pressable onPress={release.steps.length ? startTour : endTour} style={[styles.primary, { backgroundColor: c.primary }]}>
            <Text style={{ color: '#fff', fontSize: 16, fontWeight: '800' }}>{release.steps.length ? 'Show me' : 'Got it'}</Text>
          </Pressable>
          {release.steps.length > 0 && (
            <Pressable onPress={endTour} style={{ padding: 14, alignItems: 'center' }}>
              <Text style={{ color: c.textMuted, fontSize: 15, fontWeight: '700' }}>Skip</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  const last = !!release && step + 1 >= release.steps.length;
  const pad = 6;
  const r = rect ? { x: rect.x - pad, y: rect.y - pad, w: rect.w + pad * 2, h: rect.h + pad * 2 } : null;
  const below = r ? r.y + r.h / 2 < win.height * 0.55 : false; // target in the top half → text under it
  const arrowY = bob.interpolate({ inputRange: [0, 1], outputRange: [0, below ? -8 : 8] });
  const textTop = r ? (below ? r.y + r.h + 46 : undefined) : win.height * 0.4;
  const textBottom = r && !below ? win.height - r.y + 46 : undefined;
  const arrowX = r ? Math.min(Math.max(r.x + r.w / 2 - 15, 12), win.width - 42) : 0;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="auto">
      {r ? (
        <>
          <View style={[styles.dim, { left: 0, right: 0, top: 0, height: Math.max(0, r.y) }]} />
          <View style={[styles.dim, { left: 0, right: 0, top: r.y + r.h, bottom: 0 }]} />
          <View style={[styles.dim, { left: 0, width: Math.max(0, r.x), top: r.y, height: r.h }]} />
          <View style={[styles.dim, { left: r.x + r.w, right: 0, top: r.y, height: r.h }]} />
          <View pointerEvents="none" style={[styles.ring, { left: r.x, top: r.y, width: r.w, height: r.h }]} />
          <Animated.View pointerEvents="none" style={{ position: 'absolute', left: arrowX, top: below ? r.y + r.h + 6 : r.y - 40, transform: [{ translateY: arrowY }] }}>
            <Ionicons name={below ? 'arrow-up' : 'arrow-down'} size={34} color="#fff" />
          </Animated.View>
        </>
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.dim]} />
      )}
      <View style={[styles.tip, { backgroundColor: c.card, top: textTop, bottom: textBottom, marginTop: r ? 0 : insets.top }]}>
        <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '800', marginBottom: 4 }}>
          STEP {step + 1} OF {RELEASES.find((x) => x.id === release.id)?.steps.length}
        </Text>
        <Text style={{ color: c.text, fontSize: 16.5, fontWeight: '700', lineHeight: 23 }}>{s?.text}</Text>
        <View style={styles.tipButtons}>
          <Pressable onPress={endTour} hitSlop={8}>
            <Text style={{ color: c.textMuted, fontSize: 15, fontWeight: '700' }}>Skip</Text>
          </Pressable>
          <Pressable onPress={nextStep} style={[styles.next, { backgroundColor: c.primary }]}>
            <Text style={{ color: '#fff', fontSize: 15, fontWeight: '800' }}>{last ? 'Done' : 'Next'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dim: { position: 'absolute', backgroundColor: 'rgba(8,10,20,0.72)' },
  card: { borderRadius: 26, padding: 22 },
  badge: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  primary: { height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  ring: { position: 'absolute', borderRadius: 14, borderWidth: 3, borderColor: '#fff' },
  tip: { position: 'absolute', left: 16, right: 16, borderRadius: 20, padding: 16 },
  tipButtons: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 },
  next: { paddingHorizontal: 22, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
