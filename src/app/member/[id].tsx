import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FamilyMap, MapMarker, type FamilyMapRef } from '@/components/FamilyMap';
import { EtaSheet } from '@/components/EtaSheet';
import { RenameSheet } from '@/components/RenameSheet';
import { RingSheet } from '@/components/RingSheet';
import { SafetyAlerts } from '@/components/SafetyAlerts';
import { TourTarget } from '@/components/Tour';
import { Avatar, BatteryBadge, Chip, Empty, SectionTitle, type IconName } from '@/components/ui';
import { TRIP_MODE, tripMode } from '@/lib/activity';
import { clockTime, dayLabel, distance, duration, haversine, joinNames, speed, timeAgo } from '@/lib/format';
import { etaFor, etaText, stopEta, useEtaWatches } from '@/lib/eta';
import { memberStatus } from '@/lib/status';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { PlaceEvent, Trip } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useUnits } from '@/lib/units';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

type Point = { lat: number; lng: number; recorded_at: string };
type TimelineItem = { key: string; at: string; icon: IconName; tone: string; title: string; detail?: string; accent?: string };

function dayRange(offset: number) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - offset);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

export default function MemberDetail() {
  const c = useColors();
  useUnits(); // re-render when units change in Settings
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const { memberById, places, placeById } = useFamily();
  const meLoc = memberById(session?.user.id)?.location;
  const m = memberById(id);
  const map = useRef<FamilyMapRef>(null);
  const [day, setDay] = useState(0);
  const [path, setPath] = useState<Point[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [events, setEvents] = useState<PlaceEvent[]>([]);
  const [loadingDay, setLoadingDay] = useState(true);
  const [address, setAddress] = useState<string | null>(null);
  const [pinging, setPinging] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [etaPick, setEtaPick] = useState(false);
  const [ringing, setRinging] = useState(false);
  const eta = etaFor(useEtaWatches(), id);
  const isMe = id === session?.user.id;

  const loc = m?.location;
  useEffect(() => {
    if (!loc) return;
    Location.reverseGeocodeAsync({ latitude: loc.lat, longitude: loc.lng })
      .then(([g]) => g && setAddress([[g.streetNumber, g.street].filter(Boolean).join(' '), g.city].filter(Boolean).join(', ') || g.name || null))
      .catch(() => undefined);
  }, [loc?.lat, loc?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const { start, end } = dayRange(day);
    setLoadingDay(true);
    Promise.all([
      supabase.from('location_history').select('lat,lng,recorded_at').eq('user_id', id).or('accuracy.is.null,accuracy.lte.100').gte('recorded_at', start).lt('recorded_at', end).order('recorded_at').limit(5000),
      supabase.from('trips').select('*').eq('user_id', id).gte('started_at', start).lt('started_at', end).order('started_at', { ascending: false }),
      supabase.from('place_events').select('*').eq('user_id', id).neq('status', 'pending').gte('occurred_at', start).lt('occurred_at', end).order('occurred_at', { ascending: false }),
    ]).then(([h, t, e]) => {
      // draw the route only if the person really went somewhere: GPS wobble while sitting still isn't a path
      const raw = (h.data ?? []) as Point[];
      const pts: Point[] = [];
      for (const p of raw) {
        const last = pts[pts.length - 1];
        if (!last || haversine(last.lat, last.lng, p.lat, p.lng) >= 25) pts.push(p);
      }
      setPath(pts.length < 3 ? [] : pts);
      setTrips((t.data ?? []) as Trip[]);
      setEvents((e.data ?? []) as PlaceEvent[]);
      setLoadingDay(false);
      if (pts.length > 1) setTimeout(() => map.current?.fit(pts, { top: 50, left: 40, right: 40, bottom: 70 }), 250);
      else if (loc) map.current?.focus({ lat: loc.lat, lng: loc.lng }, 15);
    });
  }, [id, day]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = useMemo(() => (m ? memberStatus(m, places) : null), [m, places]);

  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [];
    for (const t of trips) {
      const pax = t.passengers.map((p) => memberById(p)?.display_name).filter((x): x is string => !!x);
      const mode = TRIP_MODE[tripMode(t)];
      items.push({
        key: `t-${t.id}`,
        at: t.started_at,
        icon: mode.icon,
        tone: c.primary,
        title: t.status === 'active' ? mode.now : `${mode.past} ${distance(t.distance_m)}`,
        detail: `${clockTime(t.started_at)} – ${t.ended_at ? clockTime(t.ended_at) : 'now'} · ${duration(t.started_at, t.ended_at)} · top ${speed(t.max_speed)}`,
        accent: pax.length ? `With ${joinNames(pax)}` : undefined,
      });
    }
    for (const e of events) {
      const together = e.companions.filter((u) => u !== e.user_id).map((u) => memberById(u)?.display_name).filter((x): x is string => !!x);
      const arrive = e.event_type === 'arrive';
      items.push({
        key: `e-${e.id}`,
        at: e.occurred_at,
        icon: arrive ? 'enter' : 'exit',
        tone: arrive ? c.accent : c.warning,
        title: `${arrive ? 'Arrived at' : 'Left'} ${placeById(e.place_id)?.name ?? 'a place'}`,
        detail: clockTime(e.occurred_at),
        accent: together.length ? `Together with ${joinNames(together)}` : undefined,
      });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at));
  }, [trips, events, memberById, placeById, c.primary, c.accent, c.warning]);

  if (!m) return <Empty icon="person" title="Person not found" body="They may have left the circle." />;

  const ping = async () => {
    setPinging(true);
    const { error } = await supabase.rpc('ping_member', { p_user: id });
    setPinging(false);
    if (error) ui.error('Could not send', errorMessage(error));
    else ui.toast(`${m.display_name} was asked to check in`);
  };

  const directions = () => {
    if (!loc) return;
    const url = Platform.OS === 'ios' ? `maps://?daddr=${loc.lat},${loc.lng}` : `google.navigation:q=${loc.lat},${loc.lng}`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.openstreetmap.org/directions?route=%3B${loc.lat}%2C${loc.lng}`));
  };

  // inside a place they sit at its centre (no wobbling around the house)
  const atPlaceRaw = loc?.place_id ? placeById(loc.place_id) : undefined;
  const atPlace = atPlaceRaw && loc && haversine(loc.lat, loc.lng, atPlaceRaw.lat, atPlaceRaw.lng) <= atPlaceRaw.radius + 200 ? atPlaceRaw : undefined;
  const snap = atPlace ? { lat: atPlace.lat, lng: atPlace.lng } : undefined;

  const totalDriven = trips.reduce((s, t) => s + t.distance_m, 0);

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 40 }} style={{ backgroundColor: c.bg }}>
      <Stack.Screen
        options={{
          title: isMe ? 'You' : m.display_name,
          headerRight: isMe
            ? undefined
            : () => (
                <TourTarget id="member-menu">
                  <Pressable
                    accessibilityLabel="More options"
                    hitSlop={10}
                    onPress={async () => {
                      const i = await ui.actions({ title: m.display_name, options: [{ label: 'Change name', icon: 'pencil', hint: 'Only you see this name' }] });
                      if (i === 0) setRenaming(true);
                    }}
                    style={{ padding: 8 }}
                  >
                    <Ionicons name="ellipsis-vertical" size={22} color={c.text} />
                  </Pressable>
                </TourTarget>
              ),
        }}
      />
      <RenameSheet memberId={renaming ? m.id : null} onClose={() => setRenaming(false)} />
      <EtaSheet subjectId={etaPick ? m.id : null} onClose={() => setEtaPick(false)} />
      <RingSheet memberId={ringing ? m.id : null} name={m.display_name} onClose={() => setRinging(false)} />
      <View style={{ height: 290 }}>
        <FamilyMap
          ref={map}
          style={StyleSheet.absoluteFill}
          initial={loc ? { lat: loc.lat, lng: loc.lng, zoom: 14 } : undefined}
          path={path}
          pathColor={m.avatar_color}
          route={eta?.route?.map(([lng, lat]) => ({ lat, lng }))}
        >
          {eta ? (
            <MapMarker coord={{ lat: eta.dest_lat, lng: eta.dest_lng }} anchor="bottom">
              <View style={[styles.flag, { backgroundColor: c.primary }]}>
                <Ionicons name="flag" size={16} color="#fff" />
              </View>
            </MapMarker>
          ) : undefined}
          {loc && day === 0 ? (
            <MapMarker coord={snap ?? { lat: loc.lat, lng: loc.lng }}>
              <Avatar name={m.display_name} color={m.avatar_color} size={38} ring="#fff" />
            </MapMarker>
          ) : undefined}
        </FamilyMap>
      </View>

      <View style={{ paddingHorizontal: 16 }}>
        <View style={[styles.hero, { backgroundColor: c.card }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={[styles.ring, { borderColor: status?.tone === 'moving' ? c.primary : loc?.place_id ? c.accent : c.border }]}>
              <Avatar name={m.display_name} color={m.avatar_color} size={56} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 22, fontWeight: '800', letterSpacing: -0.3 }} numberOfLines={1}>
                {m.display_name}
              </Text>
              <Text style={{ color: status?.tone === 'moving' ? c.primary : c.textMuted, marginTop: 2, fontWeight: '600' }} numberOfLines={1}>
                {status?.line}
              </Text>
              {(!!address || (!isMe && meLoc && loc)) && (
                <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
                  {[!isMe && meLoc && loc ? `${distance(haversine(meLoc.lat, meLoc.lng, loc.lat, loc.lng))} away` : null, address].filter(Boolean).join(' · ')}
                </Text>
              )}
            </View>
            <BatteryBadge level={loc?.battery} charging={loc?.is_charging} />
          </View>

          {!isMe ? (
            <View style={styles.actions}>
              <Action icon="hand-left" label="Check in" onPress={ping} busy={pinging} />
              <View style={{ flex: 1, maxWidth: 96 }}>
                <TourTarget id="eta-button">
                  <Action icon="time" label="Live ETA" onPress={() => setEtaPick(true)} disabled={!loc} />
                </TourTarget>
              </View>
              <View style={{ flex: 1, maxWidth: 96 }}>
                <TourTarget id="ring-button">
                  <Action icon="volume-high" label="Ring" onPress={() => setRinging(true)} />
                </TourTarget>
              </View>
              <Action icon="navigate" label="Navigate" onPress={directions} disabled={!loc} />
              <Action icon="chatbubbles" label="Message" onPress={() => router.navigate({ pathname: '/(tabs)/chat', params: { with: m.id, t: String(Date.now()) } })} />
            </View>
          ) : (
            !eta && (
              <View style={styles.actions}>
                <Action icon="time" label="Share my ETA" onPress={() => setEtaPick(true)} disabled={!loc} />
              </View>
            )
          )}
        </View>

        {eta && (
          <View style={[styles.eta, { backgroundColor: c.card }]}>
            <View style={[styles.etaIcon, { backgroundColor: c.primary }]}>
              <Ionicons name="flag" size={20} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>
                Heading to {eta.dest_name}
              </Text>
              {eta.eta_seconds != null ? (
                <>
                  <Text style={{ color: c.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.4 }}>{etaText(eta.eta_seconds)}</Text>
                  <Text style={{ color: c.textMuted, fontSize: 13 }}>
                    Arrives about {clockTime(new Date(new Date(eta.computed_at ?? eta.created_at).getTime() + eta.eta_seconds * 1000).toISOString())}
                    {eta.distance_m != null ? ` · ${distance(eta.distance_m)}` : ''}
                  </Text>
                </>
              ) : (
                <Text style={{ color: c.text, fontSize: 17, fontWeight: '700', marginTop: 2 }}>Working it out…</Text>
              )}
            </View>
            <Pressable onPress={() => stopEta(eta.id)} hitSlop={8} accessibilityLabel="Stop ETA" style={[styles.etaStop, { backgroundColor: c.input }]}>
              <Text style={{ color: c.text, fontWeight: '700', fontSize: 13 }}>Stop</Text>
            </Pressable>
          </View>
        )}

        {loc && (
          <View style={styles.stats}>
            <Stat icon="time" label="Updated" value={timeAgo(loc.updated_at)} />
            <Stat icon="locate" label="Accuracy" value={loc.accuracy != null ? distance(loc.accuracy) : '—'} />
            <Stat icon="speedometer" label="Speed" value={speed(loc.speed)} />
          </View>
        )}

        {!isMe && (
          <TourTarget id="safety-alerts">
            <SafetyAlerts memberId={m.id} name={m.display_name} />
          </TourTarget>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }} style={{ marginTop: 14, marginHorizontal: -16 }}>
          <View style={{ width: 8 }} />
          {Array.from({ length: 7 }, (_, i) => (
            <Chip key={i} label={i === 0 ? 'Today' : i === 1 ? 'Yesterday' : dayLabel(dayRange(i).start).split(',')[0]} active={day === i} onPress={() => setDay(i)} />
          ))}
          <View style={{ width: 8 }} />
        </ScrollView>

        <SectionTitle>{trips.length ? `Timeline · ${trips.length} ${trips.length === 1 ? 'journey' : 'journeys'} · ${distance(totalDriven)}` : 'Timeline'}</SectionTitle>
        {loadingDay ? (
          <ActivityIndicator color={c.primary} style={{ marginTop: 16 }} />
        ) : timeline.length === 0 ? (
          <View style={[styles.emptyDay, { backgroundColor: c.card }]}>
            <Ionicons name="moon" size={20} color={c.textMuted} />
            <Text style={{ color: c.textMuted, fontSize: 14 }}>No journeys or place visits this day.</Text>
          </View>
        ) : (
          <View style={[styles.timeline, { backgroundColor: c.card }]}>
            {timeline.map((t, i) => (
              <View key={t.key} style={styles.tlRow}>
                <View style={{ alignItems: 'center', width: 36 }}>
                  <View style={[styles.tlIcon, { backgroundColor: t.tone + '1F' }]}>
                    <Ionicons name={t.icon} size={18} color={t.tone} />
                  </View>
                  {i < timeline.length - 1 && <View style={[styles.tlLine, { backgroundColor: c.border }]} />}
                </View>
                <View style={{ flex: 1, paddingBottom: i < timeline.length - 1 ? 18 : 0 }}>
                  <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{t.title}</Text>
                  {!!t.detail && <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }}>{t.detail}</Text>}
                  {!!t.accent && <Text style={{ color: c.primary, fontSize: 13, marginTop: 2, fontWeight: '600' }}>{t.accent}</Text>}
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

function Action({ icon, label, onPress, disabled, busy }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean; busy?: boolean }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} disabled={disabled || busy} style={({ pressed }) => [styles.action, { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}>
      <View style={[styles.actionIcon, { backgroundColor: c.primarySoft }]}>
        {busy ? <ActivityIndicator color={c.primary} /> : <Ionicons name={icon} size={22} color={c.primary} />}
      </View>
      <Text style={{ color: c.text, fontSize: 12.5, fontWeight: '700', textAlign: 'center' }} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

function Stat({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  const c = useColors();
  return (
    <View style={[styles.stat, { backgroundColor: c.card }]}>
      <Ionicons name={icon} size={16} color={c.textMuted} />
      <Text style={{ color: c.text, fontWeight: '800', fontSize: 15, marginTop: 6 }} numberOfLines={1}>
        {value}
      </Text>
      <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 1 }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  eta: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, marginTop: 12 },
  etaIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  etaStop: { paddingHorizontal: 14, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  flag: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: '#fff' },
  hero: { borderRadius: 24, padding: 16, marginTop: -28, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  ring: { borderWidth: 3, borderRadius: 34, padding: 2 },
  actions: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 16 },
  action: { alignItems: 'center', gap: 6, flex: 1, maxWidth: 96 },
  actionIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  stats: { flexDirection: 'row', gap: 10, marginTop: 12 },
  stat: { flex: 1, borderRadius: 18, padding: 12 },
  emptyDay: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderRadius: 18 },
  timeline: { borderRadius: 20, padding: 16 },
  tlRow: { flexDirection: 'row', gap: 12 },
  tlIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  tlLine: { width: 2, flex: 1, marginTop: 4, borderRadius: 1 },
});
