import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { Avatar, BatteryBadge, Button, Card, Chip, Divider, Empty, SectionTitle } from '@/components/ui';
import { clockTime, dayLabel, distance, duration, joinNames, speed, timeAgo } from '@/lib/format';
import { memberStatus } from '@/lib/status';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { PlaceEvent, Trip } from '@/lib/types';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

type Point = { lat: number; lng: number; recorded_at: string };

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
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const { memberById, places, placeById } = useFamily();
  const m = memberById(id);
  const map = useRef<MapView>(null);
  const [day, setDay] = useState(0);
  const [path, setPath] = useState<Point[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [events, setEvents] = useState<PlaceEvent[]>([]);
  const [address, setAddress] = useState<string | null>(null);
  const [pinging, setPinging] = useState(false);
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
    Promise.all([
      supabase.from('location_history').select('lat,lng,recorded_at').eq('user_id', id).gte('recorded_at', start).lt('recorded_at', end).order('recorded_at').limit(5000),
      supabase.from('trips').select('*').eq('user_id', id).gte('started_at', start).lt('started_at', end).order('started_at', { ascending: false }),
      supabase.from('place_events').select('*').eq('user_id', id).neq('status', 'pending').gte('occurred_at', start).lt('occurred_at', end).order('occurred_at', { ascending: false }),
    ]).then(([h, t, e]) => {
      const pts = (h.data ?? []) as Point[];
      setPath(pts);
      setTrips((t.data ?? []) as Trip[]);
      setEvents((e.data ?? []) as PlaceEvent[]);
      const coords = pts.map((p) => ({ latitude: p.lat, longitude: p.lng }));
      if (coords.length > 1) {
        setTimeout(() => map.current?.fitToCoordinates(coords, { edgePadding: { top: 40, left: 40, right: 40, bottom: 40 }, animated: true }), 250);
      } else if (loc) {
        map.current?.animateToRegion({ latitude: loc.lat, longitude: loc.lng, latitudeDelta: 0.01, longitudeDelta: 0.01 }, 300);
      }
    });
  }, [id, day]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = useMemo(() => (m ? memberStatus(m, places) : null), [m, places]);

  if (!m) return <Empty icon="person" title="Member not found" body="They may have left the circle." />;

  const ping = async () => {
    setPinging(true);
    const { error } = await supabase.rpc('ping_member', { p_user: id });
    setPinging(false);
    if (error) Alert.alert('Could not send', errorMessage(error));
    else Alert.alert('Sent', `${m.display_name} was asked to check in.`);
  };

  const directions = () => {
    if (!loc) return;
    const url =
      Platform.OS === 'ios'
        ? `maps://?daddr=${loc.lat},${loc.lng}`
        : `google.navigation:q=${loc.lat},${loc.lng}`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`));
  };

  const totalDriven = trips.reduce((s, t) => s + t.distance_m, 0);

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
      <Stack.Screen options={{ title: m.display_name }} />
      <View style={{ height: 260 }}>
        <MapView
          ref={map}
          style={StyleSheet.absoluteFill}
          initialRegion={
            loc ? { latitude: loc.lat, longitude: loc.lng, latitudeDelta: 0.02, longitudeDelta: 0.02 } : undefined
          }
        >
          {path.length > 1 && (
            <Polyline coordinates={path.map((p) => ({ latitude: p.lat, longitude: p.lng }))} strokeColor={m.avatar_color} strokeWidth={4} />
          )}
          {loc && day === 0 && (
            <Marker coordinate={{ latitude: loc.lat, longitude: loc.lng }} tracksViewChanges={false}>
              <Avatar name={m.display_name} color={m.avatar_color} size={36} ring="#fff" />
            </Marker>
          )}
        </MapView>
      </View>

      <View style={{ padding: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 14 }}>
          <Avatar name={m.display_name} color={m.avatar_color} size={56} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{m.display_name}</Text>
            <Text style={{ color: status?.tone === 'driving' ? c.primary : c.textMuted, marginTop: 2 }}>{status?.line}</Text>
            {!!address && <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }}>{address}</Text>}
          </View>
          <BatteryBadge level={loc?.battery} charging={loc?.is_charging} />
        </View>

        {!isMe && (
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 18 }}>
            <Button title="Ask to check in" icon="hand-left" variant="secondary" onPress={ping} loading={pinging} style={{ flex: 1 }} />
            <Button title="Directions" icon="navigate" variant="secondary" onPress={directions} disabled={!loc} style={{ flex: 1 }} />
          </View>
        )}

        {loc && (
          <Card style={{ paddingVertical: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
              <Stat label="Updated" value={timeAgo(loc.updated_at)} />
              <Stat label="Accuracy" value={loc.accuracy != null ? distance(loc.accuracy) : '—'} />
              <Stat label="Speed" value={speed(loc.speed)} />
            </View>
          </Card>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4, marginBottom: 12 }}>
          {Array.from({ length: 7 }, (_, i) => (
            <Chip key={i} label={i === 0 ? 'Today' : i === 1 ? 'Yesterday' : dayLabel(dayRange(i).start).split(',')[0]} active={day === i} onPress={() => setDay(i)} />
          ))}
        </ScrollView>

        <SectionTitle>Drives{trips.length ? ` · ${trips.length} · ${distance(totalDriven)}` : ''}</SectionTitle>
        {trips.length === 0 ? (
          <Text style={{ color: c.textMuted, marginBottom: 16, marginLeft: 4 }}>No drives.</Text>
        ) : (
          <Card>
            {trips.map((t, i) => {
              const pax = t.passengers.map((p) => memberById(p)?.display_name).filter((x): x is string => !!x);
              return (
                <View key={t.id}>
                  {i > 0 && <Divider />}
                  <View style={{ flexDirection: 'row', paddingVertical: 12, gap: 12 }}>
                    <View style={[styles.tripIcon, { backgroundColor: c.primarySoft }]}>
                      <Ionicons name="car" size={20} color={c.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: c.text, fontWeight: '700' }}>
                        {clockTime(t.started_at)} – {t.ended_at ? clockTime(t.ended_at) : 'now'}
                        {t.status === 'active' ? '  · driving' : ''}
                      </Text>
                      <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }}>
                        {distance(t.distance_m)} · {duration(t.started_at, t.ended_at)} · top {speed(t.max_speed)}
                      </Text>
                      {pax.length > 0 && (
                        <Text style={{ color: c.primary, fontSize: 13, marginTop: 2 }}>With {joinNames(pax)}</Text>
                      )}
                    </View>
                  </View>
                </View>
              );
            })}
          </Card>
        )}

        <SectionTitle>Places</SectionTitle>
        {events.length === 0 ? (
          <Text style={{ color: c.textMuted, marginLeft: 4 }}>No arrivals or departures.</Text>
        ) : (
          <Card>
            {events.map((e, i) => {
              const together = e.companions.filter((u) => u !== e.user_id).map((u) => memberById(u)?.display_name).filter((x): x is string => !!x);
              return (
                <View key={e.id}>
                  {i > 0 && <Divider />}
                  <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 }}>
                    <Ionicons name={e.event_type === 'arrive' ? 'enter' : 'exit'} size={22} color={e.event_type === 'arrive' ? c.accent : c.warning} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: c.text, fontWeight: '600' }}>
                        {e.event_type === 'arrive' ? 'Arrived at' : 'Left'} {placeById(e.place_id)?.name ?? 'a place'}
                      </Text>
                      {together.length > 0 && <Text style={{ color: c.textMuted, fontSize: 13 }}>with {joinNames(together)}</Text>}
                    </View>
                    <Text style={{ color: c.textMuted, fontSize: 13 }}>{clockTime(e.occurred_at)}</Text>
                  </View>
                </View>
              );
            })}
          </Card>
        )}
      </View>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const c = useColors();
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{value}</Text>
      <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 2 }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tripIcon: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
