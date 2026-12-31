import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DaySlider } from '@/components/DaySlider';
import { clock, DayTimeline, segmentLook, span } from '@/components/DayTimeline';
import { FamilyMap, MapMarker, type FamilyMapRef, type LatLng } from '@/components/FamilyMap';
import { Avatar, Chip, Empty } from '@/components/ui';
import { dayRange, useDayHistory } from '@/lib/dayHistory';
import { positionAt, segmentAt, shares, type Segment } from '@/lib/dayPath';
import { dayLabel, duration, haversine } from '@/lib/format';
import { useColors } from '@/lib/theme';
import { useUnits } from '@/lib/units';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

const iso = (t: number) => new Date(t).toISOString();
const PAD = { top: 70, left: 78, right: 78, bottom: 48 };

/** Where someone went on a day: every stop and journey timed, with a slider from first update to last. */
export default function DayMap() {
  const c = useColors();
  useUnits();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; day?: string; t?: string }>();
  const { session } = useAuth();
  const { memberById, places } = useFamily();
  const m = memberById(params.id);
  const [day, setDay] = useState(Number(params.day ?? 0) || 0);
  const { segments, loading, failed } = useDayHistory(params.id, day, places);
  const [picked, setPicked] = useState<number | null>(params.t ? Number(params.t) : null);
  const map = useRef<FamilyMapRef>(null);
  const shown = useRef<string | null>(null); // the part the map is zoomed to

  const sh = useMemo(() => shares(segments), [segments]);
  const first = segments[0]?.from ?? 0;
  const last = segments[segments.length - 1]?.to ?? 0;
  // until the slider is touched: the end of the day, i.e. where they are now
  const time = picked == null ? last : Math.max(first, Math.min(last, picked));
  const at = segments.length ? segmentAt(segments, time) : -1;
  const cur: Segment | undefined = segments[at];
  const pos = cur ? positionAt(cur, time) : null;

  const lines = useMemo(() => segments.filter((s) => s.kind === 'move').map((s) => s.points as LatLng[]), [segments]);
  const journeys = useMemo(() => ({ lines, active: cur?.kind === 'move' ? (cur.points as LatLng[]) : null }), [lines, cur]);

  // the list follows the slider
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const rowY = useRef<Record<string, number>>({});
  const curId = picked == null ? undefined : cur?.id;
  useEffect(() => {
    if (curId) list.current?.scrollTo({ y: Math.max(0, (rowY.current[curId] ?? 0) - 40), animated: true });
  }, [curId]);

  const showAll = useCallback(() => {
    shown.current = null;
    const pts: LatLng[] = segments.flatMap((s) => (s.kind === 'move' ? s.points : [{ lat: s.lat, lng: s.lng }]));
    if (!pts.length) return;
    const spread = Math.max(...pts.map((p) => haversine(pts[0].lat, pts[0].lng, p.lat, p.lng)));
    if (spread < 60) map.current?.focus(pts[0], 15);
    else map.current?.fit(pts, PAD);
  }, [segments]);
  useEffect(() => {
    if (!segments.length) return;
    const t = setTimeout(showAll, 200);
    return () => clearTimeout(t);
  }, [segments, showAll]);

  const zoomTo = (s: Segment) => {
    if (shown.current === s.id) return;
    shown.current = s.id;
    if (s.kind === 'move') map.current?.fit(s.points, PAD);
    else map.current?.focus({ lat: s.lat, lng: s.lng }, 15.5);
  };
  /** tapped in the list or on the map: jump there */
  const open = (s: Segment) => {
    setPicked(s.from);
    zoomTo(s);
  };
  const slide = (t: number) => {
    setPicked(t);
    zoomTo(segments[segmentAt(segments, t)]);
  };

  // one label per spot: coming back to the same place later doesn't stack labels on top of each other
  const spots = useMemo(() => {
    const out: { lat: number; lng: number; stops: Segment[] }[] = [];
    for (const s of segments) {
      if (s.kind !== 'stop') continue;
      const same = out.find((o) => haversine(o.lat, o.lng, s.lat, s.lng) < 80);
      if (same) same.stops.push(s);
      else out.push({ lat: s.lat, lng: s.lng, stops: [s] });
    }
    return out;
  }, [segments]);
  // Labels that would land on top of one already shown are left off; the list below has them all.
  const labels = useMemo(() => {
    const near = picked == null ? segments : segments.slice(Math.max(0, at - 1), at + 2); // zoomed in: this part and either side
    const span0 = near.flatMap((s) => (s.kind === 'move' ? s.points : [{ lat: s.lat, lng: s.lng }]));
    const wide = span0.length ? Math.max(...span0.map((p) => haversine(span0[0].lat, span0[0].lng, p.lat, p.lng))) : 0;
    const room = Math.max(60, wide * 0.17);
    const out: { s: Segment; at: LatLng; more: number }[] = [];
    const add = (s: Segment, p: LatLng, more: number) => {
      if (s.id === cur?.id || (pos && haversine(pos.lat, pos.lng, p.lat, p.lng) < room)) return;
      if (out.every((o) => haversine(o.at.lat, o.at.lng, p.lat, p.lng) >= room)) out.push({ s, at: p, more });
    };
    for (const o of spots) {
      const s = o.stops.find((x) => near.includes(x));
      if (s) add(s, { lat: o.lat, lng: o.lng }, picked == null ? o.stops.length - 1 : 0);
    }
    for (const s of near) if (s.kind === 'move') add(s, positionAt(s, (s.from + s.to) / 2), 0);
    return out;
  }, [segments, spots, picked, at, cur, pos]);

  if (!m) return <Empty icon="person" title="Person not found" body="They may have left the circle." />;
  const look = cur ? segmentLook(cur, c) : null;
  const isMe = m.id === session?.user.id;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: isMe ? 'Your day' : `${m.display_name}’s day` }} />
      <View style={{ flex: 1.1 }}>
        <FamilyMap
          ref={map}
          style={StyleSheet.absoluteFill}
          initial={m.location ? { lat: m.location.lat, lng: m.location.lng, zoom: 13 } : undefined}
          journeys={journeys}
          pathColor={c.primary}
        >
          {labels.map(({ s, at: p, more }) => (
            <MapMarker key={s.id} coord={p} onPress={() => open(s)}>
              <Stamp icon={segmentLook(s, c).icon} text={clock(s.from) + (more ? ` +${more}` : '')} tone={segmentLook(s, c).tone} />
            </MapMarker>
          ))}
          {pos && cur && look ? (
            <MapMarker coord={pos}>
              <View style={{ alignItems: 'center', paddingBottom: 28 }}>
                <Stamp icon={look.icon} text={span(cur)} tone={look.tone} on />
                <View style={{ height: 4 }} />
                <Avatar id={m.id} name={m.display_name} color={m.avatar_color} size={36} ring="#fff" />
              </View>
            </MapMarker>
          ) : null}
        </FamilyMap>
        <Pressable accessibilityLabel="Show the whole day" onPress={() => {
            setPicked(null);
            showAll();
          }} style={[styles.all, { backgroundColor: c.card }]}>
          <Ionicons name="expand" size={20} color={c.text} />
        </Pressable>
      </View>

      <View style={[styles.panel, { backgroundColor: c.card }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }} style={{ flexGrow: 0 }}>
          {Array.from({ length: 7 }, (_, i) => (
            <Chip
              key={i}
              label={i === 0 ? 'Today' : i === 1 ? 'Yesterday' : dayLabel(dayRange(i).start).split(',')[0]}
              active={day === i}
              onPress={() => {
                setDay(i);
                setPicked(null);
              }}
            />
          ))}
        </ScrollView>
        {loading ? (
          <ActivityIndicator color={c.primary} style={{ flex: 1 }} />
        ) : !cur || !look ? (
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <Empty icon={failed ? 'cloud-offline' : 'moon'} title={failed ? 'Couldn’t load this day' : 'Nothing recorded'} body={failed ? 'Check your internet connection and try again.' : 'No location updates on this day.'} />
          </View>
        ) : (
          <>
            <View style={{ paddingHorizontal: 20, paddingTop: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={[styles.time, { color: c.text }]}>{clock(time)}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: look.tone, fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
                    {look.title}
                  </Text>
                  <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 1 }} numberOfLines={1}>
                    {span(cur)} · {duration(iso(cur.from), iso(cur.to))}
                  </Text>
                </View>
              </View>
              <DaySlider day={segments} sh={sh} time={time} onChange={slide} />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: -4 }}>
                <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '600' }}>{clock(first)}</Text>
                <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '600' }}>{clock(last)}</Text>
              </View>
            </View>
            <ScrollView ref={list} style={{ flex: 1, marginTop: 8 }} contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: insets.bottom + 16 }}>
              <DayTimeline segments={segments} selected={cur.id} onPress={open} onRow={(sid, y) => (rowY.current[sid] = y)} nameOf={(u) => memberById(u)?.display_name} />
            </ScrollView>
          </>
        )}
      </View>
    </View>
  );
}

function Stamp({ icon, text, on, tone }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string; on?: boolean; tone: string }) {
  const c = useColors();
  return (
    <View style={[styles.stamp, { backgroundColor: on ? tone : c.card, borderColor: tone }]}>
      <Ionicons name={icon} size={12} color={on ? '#fff' : tone} />
      <Text style={{ color: on ? '#fff' : c.text, fontSize: 11.5, fontWeight: '800' }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1.2, borderTopLeftRadius: 24, borderTopRightRadius: 24, marginTop: -20, paddingTop: 16 },
  time: { fontSize: 30, fontWeight: '800', letterSpacing: -0.6, fontVariant: ['tabular-nums'] },
  all: { position: 'absolute', right: 14, bottom: 34, width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  stamp: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, height: 24, borderRadius: 12, borderWidth: 1.5 },
});
