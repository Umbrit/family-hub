import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DayTimeline } from '@/components/DayTimeline';
import { FamilyMap, MapMarker, type FamilyMapRef, type LatLng } from '@/components/FamilyMap';
import { EtaSheet } from '@/components/EtaSheet';
import { RenameSheet } from '@/components/RenameSheet';
import { RingSheet } from '@/components/RingSheet';
import { SafetyAlerts } from '@/components/SafetyAlerts';
import { TourTarget } from '@/components/Tour';
import { Avatar, BatteryBadge, Empty, IconButton, type IconName } from '@/components/ui';
import { dayRange, useDayHistory } from '@/lib/dayHistory';
import { clockTime, dayLabel, distance, haversine } from '@/lib/format';
import { etaFor, etaText, stopEta, useEtaWatches } from '@/lib/eta';
import { memberStatus } from '@/lib/status';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useUnits } from '@/lib/units';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

/** The background service opens /member/<user_id> for alerts it doesn't know; events use "event:<id>". */
export default function MemberRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  if (id?.startsWith('event:')) return <Redirect href={{ pathname: '/event/[id]', params: { id: id.slice(6) } }} />;
  return <MemberDetail />;
}

function MemberDetail() {
  const c = useColors();
  useUnits(); // re-render when units change in Settings
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const { memberById, places, placeById } = useFamily();
  const meLoc = memberById(session?.user.id)?.location;
  const m = memberById(id);
  const map = useRef<FamilyMapRef>(null);
  const [day, setDay] = useState(0);
  const [tab, setTab] = useState<'day' | 'alerts'>('day');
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

  const { segments, loading: loadingDay } = useDayHistory(id, day, places);
  const moves = useMemo(() => segments.filter((s) => s.kind === 'move'), [segments]);
  const journeys = useMemo(() => ({ lines: moves.map((s) => s.points as LatLng[]), active: null }), [moves]);
  useEffect(() => {
    if (loadingDay) return;
    const pts = moves.flatMap((s) => s.points);
    const t = setTimeout(() => {
      if (pts.length > 1) map.current?.fit(pts, { top: 50, left: 40, right: 40, bottom: 70 });
      else if (loc) map.current?.focus({ lat: loc.lat, lng: loc.lng }, 15);
    }, 250);
    return () => clearTimeout(t);
  }, [moves, loadingDay]); // eslint-disable-line react-hooks/exhaustive-deps
  const newestFirst = useMemo(() => [...segments].reverse(), [segments]);
  const openDay = (t?: number) => router.push({ pathname: '/history/[id]', params: { id, day: String(day), ...(t ? { t: String(t) } : null) } });

  const status = useMemo(() => (m ? memberStatus(m, places) : null), [m, places]);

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

  const travelled = moves.reduce((s, t) => s + (t.kind === 'move' ? t.distance : 0), 0);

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
      <View style={{ height: 270 }}>
        <FamilyMap
          ref={map}
          style={StyleSheet.absoluteFill}
          initial={loc ? { lat: loc.lat, lng: loc.lng, zoom: 14 } : undefined}
          journeys={journeys}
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
              <Avatar id={m.id} name={m.display_name} color={m.avatar_color} size={38} ring="#fff" />
            </MapMarker>
          ) : undefined}
        </FamilyMap>
        <View style={styles.dayButton}>
          <TourTarget id="day-map">
            <Pressable onPress={() => openDay()} accessibilityLabel="See the day on the map" style={({ pressed }) => [styles.dayPill, { backgroundColor: c.card, opacity: pressed ? 0.7 : 1 }]}>
              <Ionicons name="time" size={17} color={c.primary} />
              <Text style={{ color: c.text, fontWeight: '800', fontSize: 13.5 }}>See the day</Text>
            </Pressable>
          </TourTarget>
        </View>
      </View>

      <View style={{ paddingHorizontal: 16 }}>
        <View style={[styles.hero, { backgroundColor: c.card }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={[styles.ring, { borderColor: status?.tone === 'moving' ? c.primary : loc?.place_id ? c.accent : c.border }]}>
              <Avatar id={m.id} name={m.display_name} color={m.avatar_color} size={56} />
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

        {!isMe && (
          <View style={[styles.tabs, { backgroundColor: c.card }]}>
            <Tab label="Day" on={tab === 'day'} onPress={() => setTab('day')} />
            <TourTarget id="safety-alerts" style={{ flex: 1 }}>
              <Tab label="Alerts" on={tab === 'alerts'} onPress={() => setTab('alerts')} />
            </TourTarget>
          </View>
        )}
        {tab === 'alerts' && !isMe && <SafetyAlerts memberId={m.id} name={m.display_name} />}
        {(tab === 'day' || isMe) && (
          <>
            <View style={styles.dayRow}>
              <IconButton icon="chevron-back" label="Day before" size={40} color={day < 6 ? c.text : c.border} onPress={() => setDay(Math.min(6, day + 1))} />
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>{day === 0 ? 'Today' : day === 1 ? 'Yesterday' : dayLabel(dayRange(day).start)}</Text>
                {moves.length > 0 && (
                  <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 1 }}>
                    {moves.length} {moves.length === 1 ? 'journey' : 'journeys'} · {distance(travelled)}
                  </Text>
                )}
              </View>
              <IconButton icon="chevron-forward" label="Day after" size={40} color={day > 0 ? c.text : c.border} onPress={() => setDay(Math.max(0, day - 1))} />
            </View>
            {loadingDay ? (
              <ActivityIndicator color={c.primary} style={{ marginTop: 16 }} />
            ) : segments.length === 0 ? (
              <View style={[styles.emptyDay, { backgroundColor: c.card }]}>
                <Ionicons name="moon" size={20} color={c.textMuted} />
                <Text style={{ color: c.textMuted, fontSize: 14 }}>No location updates this day.</Text>
              </View>
            ) : (
              <View style={[styles.timeline, { backgroundColor: c.card }]}>
                <DayTimeline segments={newestFirst} onPress={(s) => openDay(s.from)} nameOf={(u) => memberById(u)?.display_name} />
              </View>
            )}
          </>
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

function Tab({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.tab, on && { backgroundColor: c.primary }]}>
      <Text style={{ color: on ? '#fff' : c.textMuted, fontWeight: '800', fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  eta: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 24, marginTop: 12 },
  etaIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  etaStop: { paddingHorizontal: 14, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  flag: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: '#fff' },
  hero: { borderRadius: 28, padding: 16, marginTop: -28, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  ring: { borderWidth: 3, borderRadius: 34, padding: 2 },
  actions: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 16 },
  action: { alignItems: 'center', gap: 6, flex: 1, maxWidth: 96 },
  actionIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  tabs: { flexDirection: 'row', padding: 4, borderRadius: 25, marginTop: 12 },
  tab: { flex: 1, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  dayRow: { flexDirection: 'row', alignItems: 'center', marginTop: 14, marginBottom: 10 },
  emptyDay: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 18, borderRadius: 24 },
  timeline: { borderRadius: 24, padding: 8 },
  dayButton: { position: 'absolute', top: 12, right: 12 },
  dayPill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, borderRadius: 19, paddingHorizontal: 14, elevation: 4, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
});
