import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import MapView, { Circle as MapCircle, type Region } from 'react-native-maps';
import { Avatar, Button, Card, Chip, Divider, Field, SectionTitle, type IconName } from '@/components/ui';
import { distance } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import { PLACE_ICONS, useColors } from '@/lib/theme';
import type { AlertPref } from '@/lib/types';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

const RADII = [75, 150, 250, 500, 1000, 2000];

export default function PlaceEditor() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const { session } = useAuth();
  const { circle, places, members } = useFamily();
  const existing = places.find((p) => p.id === id);
  const map = useRef<MapView>(null);

  const [name, setName] = useState(existing?.name ?? '');
  const [icon, setIcon] = useState<string>(existing?.icon ?? 'home');
  const [radius, setRadius] = useState(existing?.radius ?? 150);
  const [center, setCenter] = useState({ latitude: existing?.lat ?? 0, longitude: existing?.lng ?? 0 });
  const [address, setAddress] = useState(existing?.address ?? '');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<Record<string, AlertPref>>({});
  const [haveCenter, setHaveCenter] = useState(!!existing);

  // start new places at the user's current position
  useEffect(() => {
    if (!isNew) return;
    (async () => {
      const me = members.find((m) => m.id === session?.user.id)?.location;
      let lat = me?.lat;
      let lng = me?.lng;
      if (lat == null) {
        const last = await Location.getLastKnownPositionAsync().catch(() => null);
        lat = last?.coords.latitude;
        lng = last?.coords.longitude;
      }
      if (lat != null && lng != null) {
        setCenter({ latitude: lat, longitude: lng });
        map.current?.animateToRegion({ latitude: lat, longitude: lng, latitudeDelta: 0.008, longitudeDelta: 0.008 }, 1);
        setHaveCenter(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew]);

  useEffect(() => {
    if (isNew || !session) return;
    supabase
      .from('place_alert_prefs')
      .select('*')
      .eq('user_id', session.user.id)
      .eq('place_id', id)
      .then(({ data }) => setPrefs(Object.fromEntries(((data ?? []) as AlertPref[]).map((p) => [p.subject_id, p]))));
  }, [id, isNew, session]);

  const onRegion = async (r: Region) => {
    setCenter({ latitude: r.latitude, longitude: r.longitude });
    // zoomed out to country level = no real spot chosen yet
    const precise = r.latitudeDelta < 0.5;
    setHaveCenter(precise);
    if (!precise) return;
    try {
      const [g] = await Location.reverseGeocodeAsync({ latitude: r.latitude, longitude: r.longitude });
      if (g) setAddress([g.streetNumber, g.street].filter(Boolean).join(' ') || g.name || g.city || '');
    } catch {
      // geocoding is best-effort
    }
  };

  const doSearch = async () => {
    if (!search.trim()) return;
    try {
      const [hit] = await Location.geocodeAsync(search.trim());
      if (!hit) return Alert.alert('Address not found', 'Try a fuller address, or move the map to the spot.');
      map.current?.animateToRegion({ latitude: hit.latitude, longitude: hit.longitude, latitudeDelta: 0.006, longitudeDelta: 0.006 }, 500);
    } catch (e) {
      Alert.alert('Search failed', errorMessage(e));
    }
  };

  const save = async () => {
    if (!circle || !session) return;
    if (!name.trim()) return Alert.alert('Give this place a name');
    if (!haveCenter) return Alert.alert('Choose the spot', 'Search for an address or zoom the map in to the exact place.');
    setBusy(true);
    const row = {
      name: name.trim(),
      icon,
      radius,
      lat: center.latitude,
      lng: center.longitude,
      address: address || null,
    };
    const { error } = isNew
      ? await supabase.from('places').insert({ ...row, circle_id: circle.id, created_by: session.user.id })
      : await supabase.from('places').update(row).eq('id', id);
    setBusy(false);
    if (error) return Alert.alert('Could not save', errorMessage(error));
    router.back();
  };

  const remove = () => {
    Alert.alert('Delete place?', `Alerts for ${existing?.name} will stop for everyone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('places').delete().eq('id', id);
          if (error) return Alert.alert('Could not delete', errorMessage(error));
          router.back();
        },
      },
    ]);
  };

  const setPref = async (subject: string, field: 'notify_arrive' | 'notify_leave', value: boolean) => {
    if (!session) return;
    const cur = prefs[subject] ?? { user_id: session.user.id, place_id: id, subject_id: subject, notify_arrive: true, notify_leave: true };
    const next = { ...cur, [field]: value };
    setPrefs((p) => ({ ...p, [subject]: next }));
    const { error } = await supabase.from('place_alert_prefs').upsert(next);
    if (error) Alert.alert('Could not save', errorMessage(error));
  };

  const others = members.filter((m) => m.id !== session?.user.id);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: isNew ? 'New place' : existing?.name ?? 'Place' }} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={{ height: 300 }}>
          <MapView
            ref={map}
            style={StyleSheet.absoluteFill}
            initialRegion={{
              latitude: center.latitude || 39.5,
              longitude: center.longitude || -98.35,
              latitudeDelta: existing ? 0.008 : 30,
              longitudeDelta: existing ? 0.008 : 30,
            }}
            onRegionChangeComplete={onRegion}
            showsUserLocation
          >
            <MapCircle center={center} radius={radius} strokeColor="rgba(79,70,229,0.8)" fillColor="rgba(79,70,229,0.18)" strokeWidth={2} />
          </MapView>
          <View pointerEvents="none" style={styles.centerPin}>
            <Ionicons name="location" size={40} color={c.primary} />
          </View>
          <View style={[styles.searchBar, { backgroundColor: c.card }]}>
            <Ionicons name="search" size={18} color={c.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              onSubmitEditing={doSearch}
              returnKeyType="search"
              placeholder="Search address"
              placeholderTextColor={c.textMuted}
              style={{ flex: 1, marginLeft: 8, color: c.text, fontSize: 15 }}
            />
          </View>
        </View>

        <View style={{ padding: 16 }}>
          {!!address && <Text style={{ color: c.textMuted, marginBottom: 12 }}>📍 {address}</Text>}
          <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Home, School, Grandma's" maxLength={40} />

          <SectionTitle>Icon</SectionTitle>
          <View style={styles.icons}>
            {PLACE_ICONS.map((i) => (
              <Pressable
                key={i}
                onPress={() => setIcon(i)}
                style={[styles.iconBtn, { backgroundColor: icon === i ? c.primary : c.input }]}
              >
                <Ionicons name={i as IconName} size={22} color={icon === i ? '#fff' : c.text} />
              </Pressable>
            ))}
          </View>

          <SectionTitle>Alert radius · {distance(radius)}</SectionTitle>
          <View style={styles.chips}>
            {RADII.map((r) => (
              <Chip key={r} label={distance(r)} active={radius === r} onPress={() => setRadius(r)} />
            ))}
          </View>
          <Text style={{ color: c.textMuted, fontSize: 13, marginBottom: 20 }}>
            Bigger is more reliable in areas with weak GPS; smaller is more precise.
          </Text>

          <Button title={isNew ? 'Save place' : 'Save changes'} onPress={save} loading={busy} />

          {!isNew && others.length > 0 && (
            <>
              <SectionTitle>Your alerts for this place</SectionTitle>
              <Card>
                {others.map((m, i) => {
                  const p = prefs[m.id];
                  return (
                    <View key={m.id}>
                      {i > 0 && <Divider />}
                      <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 10 }}>
                        <Avatar name={m.display_name} color={m.avatar_color} size={36} />
                        <Text style={{ flex: 1, color: c.text, fontWeight: '600', fontSize: 15 }}>{m.display_name}</Text>
                        <Chip label="Arrives" active={p?.notify_arrive ?? true} onPress={() => setPref(m.id, 'notify_arrive', !(p?.notify_arrive ?? true))} />
                        <Chip label="Leaves" active={p?.notify_leave ?? true} onPress={() => setPref(m.id, 'notify_leave', !(p?.notify_leave ?? true))} />
                      </View>
                    </View>
                  );
                })}
              </Card>
            </>
          )}

          {!isNew && <Button title="Delete place" variant="ghost" onPress={remove} style={{ marginTop: 4 }} />}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  centerPin: { position: 'absolute', left: '50%', top: '50%', marginLeft: -20, marginTop: -38 },
  searchBar: {
    position: 'absolute', top: 12, left: 12, right: 12, height: 44, borderRadius: 12, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, elevation: 4,
  },
  icons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 },
  iconBtn: { width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
});
