import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  Alert,
  LayoutAnimation,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MapView, { Circle as MapCircle, Marker, type Region } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MemberMarker } from '@/components/MemberMarker';
import { CheckInModal, SosModal } from '@/components/SafetySheets';
import { Avatar, BatteryBadge, type IconName } from '@/components/ui';
import { getAndReportNow } from '@/lib/location';
import { memberStatus, STALE_MS } from '@/lib/status';
import { supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

export default function MapScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { circle, circles, members, places, selectCircle } = useFamily();
  const map = useRef<MapView>(null);
  const params = useLocalSearchParams<{ checkin?: string }>();
  const [expanded, setExpanded] = useState(false);
  const [sos, setSos] = useState(false);
  const [checkIn, setCheckIn] = useState(false);
  const [unread, setUnread] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const fitted = useRef(false);

  useEffect(() => {
    if (params.checkin === '1') setCheckIn(true);
  }, [params.checkin]);

  // refresh "x min ago" labels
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
        .then(({ count }) => setUnread(count ?? 0));
    load();
    const ch = supabase
      .channel('notif-badge')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${session.user.id}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [session]);

  const located = useMemo(() => members.filter((m) => m.location && !m.sharing_paused), [members]);

  const fitAll = useCallback(() => {
    const coords = located.map((m) => ({ latitude: m.location!.lat, longitude: m.location!.lng }));
    if (coords.length === 0) return;
    if (coords.length === 1) {
      map.current?.animateToRegion({ ...coords[0], latitudeDelta: 0.02, longitudeDelta: 0.02 }, 400);
      return;
    }
    map.current?.fitToCoordinates(coords, {
      edgePadding: { top: 140, right: 60, bottom: expanded ? 420 : 260, left: 60 },
      animated: true,
    });
  }, [located, expanded]);

  useEffect(() => {
    if (!fitted.current && located.length > 0) {
      fitted.current = true;
      setTimeout(fitAll, 300);
    }
  }, [located.length, fitAll]);

  const focus = (lat: number, lng: number) => {
    const region: Region = { latitude: lat, longitude: lng, latitudeDelta: 0.012, longitudeDelta: 0.012 };
    map.current?.animateToRegion(region, 450);
  };

  const recenterMe = async () => {
    const me = members.find((m) => m.id === session?.user.id)?.location;
    if (me) focus(me.lat, me.lng);
    const fresh = await getAndReportNow();
    if (fresh) focus(fresh.coords.latitude, fresh.coords.longitude);
    else if (!me) Alert.alert('Location unavailable', 'Allow location access in Settings to see yourself on the map.');
  };

  const switchCircle = () => {
    const names = [...circles.map((x) => x.name), 'Manage circles', 'Cancel'];
    const handle = (i: number) => {
      if (i < circles.length) {
        fitted.current = false;
        selectCircle(circles[i].id);
      } else if (i === circles.length) router.push('/circle');
    };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ options: names, cancelButtonIndex: names.length - 1, title: 'Switch circle' }, handle);
    } else {
      Alert.alert('Switch circle', undefined, [
        ...circles.map((x, i) => ({ text: (x.id === circle?.id ? '✓ ' : '') + x.name, onPress: () => handle(i) })),
        { text: 'Manage circles', onPress: () => handle(circles.length) },
        { text: 'Cancel', style: 'cancel' as const },
      ]);
    }
  };

  const toggle = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((e) => !e);
  };

  return (
    <View style={{ flex: 1 }}>
      <MapView
        ref={map}
        style={StyleSheet.absoluteFill}
        showsUserLocation
        showsMyLocationButton={false}
        showsCompass={false}
        toolbarEnabled={false}
        initialRegion={{ latitude: 39.5, longitude: -98.35, latitudeDelta: 40, longitudeDelta: 40 }}
      >
        {places.map((p) => (
          <MapCircle
            key={`c-${p.id}`}
            center={{ latitude: p.lat, longitude: p.lng }}
            radius={p.radius}
            strokeColor="rgba(79,70,229,0.6)"
            fillColor="rgba(79,70,229,0.12)"
            strokeWidth={2}
          />
        ))}
        {places.map((p) => (
          <Marker
            key={`p-${p.id}`}
            coordinate={{ latitude: p.lat, longitude: p.lng }}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
            onPress={() => router.push({ pathname: '/place/[id]', params: { id: p.id } })}
          >
            <View style={styles.placePin}>
              <Ionicons name={p.icon as IconName} size={14} color="#fff" />
            </View>
          </Marker>
        ))}
        {located.map((m) => (
          <MemberMarker
            key={m.id}
            member={m}
            stale={now - new Date(m.location!.updated_at).getTime() > STALE_MS}
            onPress={() => router.push({ pathname: '/member/[id]', params: { id: m.id } })}
          />
        ))}
      </MapView>

      {/* top bar */}
      <View style={[styles.top, { top: insets.top + 8 }]}>
        <Pressable onPress={switchCircle} style={[styles.circlePill, { backgroundColor: c.card }]}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16, maxWidth: 200 }} numberOfLines={1}>
            {circle?.name ?? 'Family'}
          </Text>
          <Ionicons name="chevron-down" size={18} color={c.textMuted} style={{ marginLeft: 4 }} />
        </Pressable>
        <Pressable onPress={() => router.push('/activity')} style={[styles.roundBtn, { backgroundColor: c.card }]}>
          <Ionicons name="notifications" size={22} color={c.primary} />
          {unread > 0 && (
            <View style={styles.dot}>
              <Text style={styles.dotText}>{unread > 9 ? '9+' : unread}</Text>
            </View>
          )}
        </Pressable>
      </View>

      {/* side controls */}
      <View style={[styles.side, { bottom: expanded ? 440 : 250 }]}>
        <FloatBtn icon="people" onPress={fitAll} label="Show everyone" />
        <FloatBtn icon="navigate" onPress={recenterMe} label="My location" />
        <FloatBtn icon="checkmark-done" onPress={() => setCheckIn(true)} label="Check in" />
        <Pressable accessibilityLabel="SOS" onPress={() => setSos(true)} style={[styles.sos]}>
          <Text style={styles.sosText}>SOS</Text>
        </Pressable>
      </View>

      {/* members panel */}
      <View style={[styles.panel, { backgroundColor: c.card, height: expanded ? 430 : 240 }]}>
        <Pressable onPress={toggle} style={styles.handleArea}>
          <View style={[styles.handle, { backgroundColor: c.border }]} />
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 17 }}>
            {members.length} {members.length === 1 ? 'member' : 'members'}
          </Text>
          <Ionicons name={expanded ? 'chevron-down' : 'chevron-up'} size={18} color={c.textMuted} />
        </Pressable>
        <ScrollView contentContainerStyle={{ paddingBottom: 12 }}>
          {members.map((m) => {
            const st = memberStatus(m, places, now);
            return (
              <Pressable
                key={m.id}
                onPress={() => (m.location ? focus(m.location.lat, m.location.lng) : null)}
                onLongPress={() => router.push({ pathname: '/member/[id]', params: { id: m.id } })}
                style={({ pressed }) => [styles.memberRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Avatar name={m.display_name} color={m.avatar_color} size={46} />
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={{ color: c.text, fontWeight: '700', fontSize: 16 }}>
                    {m.display_name}
                    {m.id === session?.user.id ? ' (you)' : ''}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                    {st.tone === 'driving' && <Ionicons name="car" size={14} color={c.primary} style={{ marginRight: 4 }} />}
                    <Text
                      style={{ color: st.tone === 'driving' ? c.primary : c.textMuted, fontSize: 14, flexShrink: 1 }}
                      numberOfLines={1}
                    >
                      {st.line}
                    </Text>
                  </View>
                </View>
                <BatteryBadge level={m.location?.battery} charging={m.location?.is_charging} />
                <Pressable
                  hitSlop={10}
                  onPress={() => router.push({ pathname: '/member/[id]', params: { id: m.id } })}
                  style={{ marginLeft: 10 }}
                >
                  <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
                </Pressable>
              </Pressable>
            );
          })}
          <Pressable onPress={() => router.push('/circle')} style={styles.memberRow}>
            <View style={[styles.addIcon, { backgroundColor: c.primarySoft }]}>
              <Ionicons name="person-add" size={20} color={c.primary} />
            </View>
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 16, marginLeft: 12 }}>Invite family</Text>
          </Pressable>
        </ScrollView>
      </View>

      <SosModal visible={sos} onClose={() => setSos(false)} />
      <CheckInModal visible={checkIn} circleId={circle?.id ?? null} onClose={() => setCheckIn(false)} />
    </View>
  );
}

function FloatBtn({ icon, onPress, label }: { icon: IconName; onPress: () => void; label: string }) {
  const c = useColors();
  return (
    <Pressable accessibilityLabel={label} onPress={onPress} style={[styles.roundBtn, { backgroundColor: c.card }]}>
      <Ionicons name={icon} size={22} color={c.primary} />
    </Pressable>
  );
}

const shadow = {
  shadowColor: '#000',
  shadowOpacity: 0.15,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 2 },
  elevation: 5,
};

const styles = StyleSheet.create({
  top: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  circlePill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, height: 46, borderRadius: 23, ...shadow },
  roundBtn: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', ...shadow },
  dot: { position: 'absolute', top: 4, right: 4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  dotText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  side: { position: 'absolute', right: 16, gap: 12, alignItems: 'center' },
  sos: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: '#fff', ...shadow },
  sosText: { color: '#fff', fontWeight: '900', fontSize: 15 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, ...shadow },
  handleArea: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 20, paddingBottom: 8 },
  handle: { position: 'absolute', top: 8, left: '50%', marginLeft: -20, width: 40, height: 5, borderRadius: 3 },
  memberRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  addIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  placePin: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#4F46E5', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
});
