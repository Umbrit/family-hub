import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CircleMenu } from '@/components/CircleMenu';
import { FamilyMap, MapMarker, type FamilyMapRef } from '@/components/FamilyMap';
import { MapTypeSheet } from '@/components/MapTypeSheet';
import { PeopleMarkers } from '@/components/PeopleMarkers';
import { RideSheet } from '@/components/RideSheet';
import { CheckInModal, SosModal } from '@/components/SafetySheets';
import { openEvent } from '@/components/EventCard';
import { Avatar, BatteryBadge, IconButton, type IconName } from '@/components/ui';
import { TourTarget } from '@/components/Tour';
import { nextUp, whenText } from '@/lib/events';
import { getAndReportNow } from '@/lib/location';
import { groupRides, ridingWith } from '@/lib/rides';
import { memberStatus, STALE_MS } from '@/lib/status';
import { supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { Member } from '@/lib/types';
import { ui } from '@/lib/ui';
import { etaFor, etaText, useEtaWatches } from '@/lib/eta';
import { haversine } from '@/lib/format';
import { useUnits } from '@/lib/units';
import { useAuth } from '@/state/auth';
import { useEvents } from '@/state/events';
import { useFamily } from '@/state/family';
import { liveChannel } from '@/lib/realtime';

const ROW = 72;
const HANDLE = 26;
const EVENT = 68;

export default function MapScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { circle, members, places } = useFamily();
  const { profile } = useAuth();
  const { events } = useEvents();
  const map = useRef<FamilyMapRef>(null);
  const params = useLocalSearchParams<{ checkin?: string }>();
  const [screenH, setScreenH] = useState(0);
  const [menu, setMenu] = useState(false);
  const [mapType, setMapType] = useState(false);
  const [sos, setSos] = useState(false);
  const [checkIn, setCheckIn] = useState(false);
  const [unread, setUnread] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [onMe, setOnMe] = useState(false); // the last tap centred on you: the next shows everyone
  const [ride, setRide] = useState<Member[] | null>(null); // the shared car that was tapped
  const next = nextUp(events, now);
  const head = HANDLE + (next ? EVENT : 0);
  const PEEK = head + ROW * Math.min(2, Math.max(1, members.length)) + 8;
  const fitted = useRef<string | null>(null);

  useEffect(() => {
    if (params.checkin === '1') setCheckIn(true);
  }, [params.checkin]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // unread activity badge
  useEffect(() => {
    if (!session) return;
    const load = () =>
      supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', session.user.id)
        .eq('read', false)
        .then(({ count }: { count: number | null }) => setUnread(count ?? 0));
    load();
    const ch = liveChannel('notif-badge')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${session.user.id}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [session]);

  const me = members.find((m) => m.id === session?.user.id);
  const located = useMemo(() => members.filter((m) => m.location && !m.sharing_paused), [members]);
  // you first, then everyone else by most recently updated
  const sorted = useMemo(
    () =>
      [...members].sort((a, b) =>
        a.id === me?.id ? -1 : b.id === me?.id ? 1 : (b.location?.updated_at ?? '').localeCompare(a.location?.updated_at ?? ''),
      ),
    [members, me?.id],
  );

  const rides = useMemo(() => groupRides(members, now), [members, now]);

  const fitAll = useCallback(() => {
    map.current?.fit(
      located.map((m) => ({ lat: m.location!.lat, lng: m.location!.lng })),
      { top: insets.top + 90, right: 80, bottom: PEEK + 80, left: 50 },
      14.5, // the neighbourhood, even when everyone's at home
    );
  }, [located, insets.top, PEEK]);

  // frame everyone once per circle
  useEffect(() => {
    if (circle && fitted.current !== circle.id && located.length > 0) {
      fitted.current = circle.id;
      setTimeout(fitAll, 350);
    }
  }, [circle, located.length, fitAll]);

  const recenterMe = async () => {
    if (me?.location) map.current?.focus({ lat: me.location.lat, lng: me.location.lng }, 15);
    const fresh = await getAndReportNow();
    if (fresh) map.current?.focus({ lat: fresh.coords.latitude, lng: fresh.coords.longitude }, 15);
    else if (!me?.location) ui.error('Location unavailable', 'Allow location access in Settings to see yourself.');
  };

  // ---------- draggable people panel ----------
  const expandedH = Math.max(PEEK + 60, Math.min(screenH * 0.7, head + ROW * (members.length + 1) + 16));
  const travel = Math.max(0, expandedH - PEEK);
  const [y] = useState(() => new Animated.Value(10_000)); // positioned once layout is known
  const pos = useRef({ open: false, travel: 0, start: 0 });

  useEffect(() => {
    pos.current.travel = travel;
    if (!screenH) return;
    y.setValue(pos.current.open ? 0 : travel);
  }, [screenH, travel, y]);

  const snap = useCallback(
    (open: boolean) => {
      pos.current.open = open;
      Animated.spring(y, { toValue: open ? 0 : pos.current.travel, useNativeDriver: true, damping: 24, stiffness: 240, mass: 0.9 }).start();
    },
    [y],
  );

  const pan = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- gesture callbacks only run on touch, never during render
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 6 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderGrant: () => {
          y.stopAnimation((v) => (pos.current.start = v));
        },
        onPanResponderMove: (_e, g) => y.setValue(Math.min(pos.current.travel, Math.max(0, pos.current.start + g.dy))),
        onPanResponderRelease: (_e, g) => {
          const end = pos.current.start + g.dy;
          snap(g.vy < -0.5 ? true : g.vy > 0.5 ? false : end < pos.current.travel / 2);
        },
      }),
    [y, snap],
  );
  const togglePanel = useCallback(() => snap(!pos.current.open), [snap]);

  // people inside a place sit at its centre (a few together fan out a little), no zone circles on the map
  const snapped = useMemo(() => {
    const out: Record<string, { lat: number; lng: number }> = {};
    for (const p of places) {
      const here = located.filter(
        (m) => m.location?.place_id === p.id && !m.sharing_paused && haversine(m.location.lat, m.location.lng, p.lat, p.lng) <= p.radius + 200,
      );
      here.forEach((m, i) => {
        if (here.length === 1) return void (out[m.id] = { lat: p.lat, lng: p.lng });
        const a = (i / here.length) * 2 * Math.PI;
        const r = 18; // metres
        out[m.id] = { lat: p.lat + (r * Math.sin(a)) / 111_320, lng: p.lng + (r * Math.cos(a)) / (111_320 * Math.cos((p.lat * Math.PI) / 180)) };
      });
    }
    return out;
  }, [places, located]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} onLayout={(e) => setScreenH(e.nativeEvent.layout.height)}>
      <FamilyMap ref={map} style={StyleSheet.absoluteFill}>
        {places.map((p) => (
          <MapMarker key={`p-${p.id}`} coord={{ lat: p.lat, lng: p.lng }} onPress={() => router.push({ pathname: '/place/[id]', params: { id: p.id } })}>
            <View style={[styles.placePin, { backgroundColor: c.primary }]}>
              <Ionicons name={p.icon as IconName} size={13} color="#fff" />
            </View>
          </MapMarker>
        ))}
        <PeopleMarkers members={located} now={now} at={snapped} onRide={setRide} />
      </FamilyMap>

      {/* top bar */}
      <View style={[styles.top, { top: insets.top + 8 }]} pointerEvents="box-none">
        <TourTarget id="open-settings">
          <Pressable onPress={() => router.push('/settings')} accessibilityRole="button" accessibilityLabel="Settings" style={({ pressed }) => [styles.me, { backgroundColor: c.card, opacity: pressed ? 0.85 : 1 }]}>
            <Avatar id={me?.id} name={profile?.display_name ?? '?'} color={profile?.avatar_color ?? c.primary} size={42} />
            <View style={[styles.gear, { backgroundColor: c.card }]}>
              <Ionicons name="settings-sharp" size={13} color={c.text} />
            </View>
          </Pressable>
        </TourTarget>
        <Pressable
          onPress={() => setMenu(true)}
          accessibilityRole="button"
          accessibilityLabel="Switch circle"
          style={({ pressed }) => [styles.circlePill, { backgroundColor: c.card, opacity: pressed ? 0.85 : 1 }]}
        >
          <Text style={[styles.circleName, { color: c.text }]} numberOfLines={1}>
            {circle?.name ?? 'Family'}
          </Text>
          <Ionicons name="chevron-down" size={16} color={c.textMuted} />
        </Pressable>
        <View style={styles.shadow}>
          <IconButton icon="notifications" label="Activity" onPress={() => router.push('/activity')} badge={unread} size={48} />
        </View>
      </View>

      {/* buttons that ride along on top of the panel */}
      <Animated.View pointerEvents="box-none" style={[styles.controls, { bottom: expandedH + 12, transform: [{ translateY: y }] }]}>
        <Pressable onPress={() => setSos(true)} accessibilityRole="button" accessibilityLabel="SOS" style={({ pressed }) => [styles.float, styles.sos, { opacity: pressed ? 0.85 : 1 }]}>
          <Text style={styles.sosText}>SOS</Text>
        </Pressable>
        <Pressable onPress={() => setCheckIn(true)} accessibilityRole="button" style={({ pressed }) => [styles.float, { backgroundColor: c.card, opacity: pressed ? 0.85 : 1 }]}>
          <Ionicons name="checkmark-circle" size={20} color={c.accent} />
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>Check in</Text>
        </Pressable>
        <View style={{ flex: 1 }} pointerEvents="none" />
        <View style={styles.shadow}>
          <IconButton icon="layers" label="Map type" onPress={() => setMapType(true)} size={48} color={c.text} />
        </View>
        <View style={styles.shadow}>
          <IconButton
            icon={onMe ? 'people' : 'locate'}
            label={onMe ? 'Show everyone' : 'My location'}
            onPress={() => {
              setOnMe(!onMe);
              if (onMe) fitAll();
              else recenterMe();
            }}
            size={48}
            color={c.text}
          />
        </View>
      </Animated.View>

      {/* people panel */}
      <Animated.View style={[styles.panel, { height: expandedH, backgroundColor: c.card, transform: [{ translateY: y }] }]}>
        <View {...pan.panHandlers}>
          <Pressable onPress={togglePanel} style={styles.grab} accessibilityRole="button" accessibilityLabel="Show or hide people">
            <View style={[styles.handle, { backgroundColor: c.border }]} />
          </Pressable>
          {next && (
            <Pressable onPress={() => openEvent(next.id)} accessibilityRole="button" style={({ pressed }) => [styles.next, { backgroundColor: c.primarySoft, opacity: pressed ? 0.8 : 1 }]}>
              <Text style={{ fontSize: 24 }}>{next.emoji}</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '800' }} numberOfLines={1}>
                  {next.title}
                </Text>
                <Text style={{ color: c.primary, fontSize: 13, fontWeight: '700', marginTop: 1 }} numberOfLines={1}>
                  {[whenText(next, now), next.place_name].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={c.primary} />
            </Pressable>
          )}
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
          {sorted.map((m) => {
            const row = <PersonRow key={m.id} m={m} isMe={m.id === me?.id} me={me} riding={ridingWith(rides, m.id)} now={now} places={places} />;
            return m.id === sorted.find((x) => x.id !== me?.id)?.id ? (
              <TourTarget key={m.id} id="person-row">
                {row}
              </TourTarget>
            ) : (
              row
            );
          })}
          <Pressable onPress={() => setMenu(true)} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
            <View style={[styles.addIcon, { borderColor: c.primary }]}>
              <Ionicons name="person-add" size={20} color={c.primary} />
            </View>
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 16, marginLeft: 14 }}>Invite family</Text>
          </Pressable>
        </ScrollView>
      </Animated.View>

      <RideSheet people={ride} onClose={() => setRide(null)} />
      <CircleMenu visible={menu} onClose={() => setMenu(false)} />
      <MapTypeSheet visible={mapType} onClose={() => setMapType(false)} />
      <SosModal visible={sos} onClose={() => setSos(false)} />
      <CheckInModal visible={checkIn} circleId={circle?.id ?? null} onClose={() => setCheckIn(false)} />
    </View>
  );
}

function PersonRow({ m, isMe, me, now, places, riding }: { riding: string[]; m: Member; isMe: boolean; me?: Member; now: number; places: ReturnType<typeof useFamily>['places'] }) {
  const c = useColors();
  useUnits(); // re-render when units change in Settings
  const live = etaFor(useEtaWatches(), m.id);
  const base = memberStatus(m, places, now, riding);
  const st =
    live && live.eta_seconds != null
      ? { line: `${etaText(live.eta_seconds)} to ${live.dest_name}`, tone: 'moving' as const, icon: 'time' as IconName }
      : live
        ? { line: `Heading to ${live.dest_name}`, tone: 'moving' as const, icon: 'time' as IconName }
        : base;
  const l = m.location;
  const stale = !l || now - new Date(l.updated_at).getTime() > STALE_MS || m.sharing_paused;
  const tone = st.tone === 'moving' ? c.primary : l?.place_id && !stale ? c.accent : c.textMuted;
  const icon: IconName = st.icon;

  return (
    <Pressable
      onPress={() => router.push({ pathname: '/member/[id]', params: { id: m.id } })}
      onLongPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
        router.push({ pathname: '/member/[id]', params: { id: m.id } });
      }}
      delayLongPress={350}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.input : 'transparent' }]}
    >
      <View style={[styles.ring, { borderColor: stale ? c.border : tone }]}>
        <Avatar id={m.id} name={m.display_name} color={m.avatar_color} size={46} />
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 16 }} numberOfLines={1}>
            {m.display_name}
          </Text>
          {isMe && (
            <View style={[styles.you, { backgroundColor: c.primarySoft }]}>
              <Text style={{ color: c.primary, fontSize: 11, fontWeight: '800' }}>YOU</Text>
            </View>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3, gap: 4 }}>
          <Ionicons name={icon} size={13} color={tone} />
          <Text style={{ color: st.tone === 'moving' ? c.primary : c.textMuted, fontSize: 13.5, flexShrink: 1 }} numberOfLines={1}>
            {st.line}
          </Text>
        </View>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4, marginLeft: 8 }}>
        <BatteryBadge level={l?.battery} charging={l?.is_charging} />
      </View>
    </Pressable>
  );
}

const shadow = {
  shadowColor: '#000',
  shadowOpacity: 0.14,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 6,
};

const styles = StyleSheet.create({
  top: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  circlePill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 48, paddingHorizontal: 18, borderRadius: 24, maxWidth: '60%', ...shadow },
  circleName: { fontSize: 17, fontWeight: '800', flexShrink: 1, letterSpacing: -0.2 },
  shadow: { borderRadius: 24, ...shadow },
  controls: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  float: { height: 48, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, ...shadow },
  sos: { backgroundColor: '#EF4444' },
  me: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', ...shadow },
  gear: { position: 'absolute', right: -4, bottom: -4, width: 21, height: 21, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  next: { flexDirection: 'row', alignItems: 'center', gap: 12, height: EVENT - 8, marginHorizontal: 14, marginBottom: 8, paddingHorizontal: 16, borderRadius: 24 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 28, borderTopRightRadius: 28, ...shadow, shadowOpacity: 0.16, shadowOffset: { width: 0, height: -2 } },
  grab: { alignItems: 'center', justifyContent: 'center', height: HANDLE },
  handle: { width: 40, height: 5, borderRadius: 3 },
  sosText: { color: '#fff', fontWeight: '900', fontSize: 14, letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', height: ROW, paddingHorizontal: 14, marginHorizontal: 6, borderRadius: 24 },
  ring: { borderWidth: 2.5, borderRadius: 30, padding: 2 },
  you: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  addIcon: { width: 54, height: 54, borderRadius: 27, borderWidth: 2, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  placePin: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
});
