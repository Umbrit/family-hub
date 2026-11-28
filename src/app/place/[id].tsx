import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { DraggablePin, FamilyMap, type FamilyMapRef, type LatLng } from '@/components/FamilyMap';
import { Slider } from '@/components/Slider';
import { Avatar, Button, Card, Chip, Divider, Field, SectionTitle, type IconName } from '@/components/ui';
import { distance, haversine } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import { PLACE_ICONS, useColors } from '@/lib/theme';
import type { AlertPref } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useUnits } from '@/lib/units';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

const ZONE_MIN = 50;
const ZONE_MAX = 2000;
/** snap to tidy sizes: 10 m steps when small, coarser when big */
const roundZone = (v: number) => (v < 200 ? Math.round(v / 10) * 10 : v < 1000 ? Math.round(v / 25) * 25 : Math.round(v / 100) * 100);

async function currentPosition(): Promise<LatLng | null> {
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 8000));
  const fresh = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null), timeout]);
  if (fresh) return { lat: fresh.coords.latitude, lng: fresh.coords.longitude };
  const last = await Location.getLastKnownPositionAsync().catch(() => null);
  return last ? { lat: last.coords.latitude, lng: last.coords.longitude } : null;
}

export default function PlaceEditor() {
  const c = useColors();
  useUnits(); // re-render when units change in Settings
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const { session } = useAuth();
  const { circle, places, members } = useFamily();
  const existing = places.find((p) => p.id === id);
  const map = useRef<FamilyMapRef>(null);
  // open the map where the place is, or where you last were, never on a default view
  const [start] = useState(() => {
    if (existing) return { lat: existing.lat, lng: existing.lng, zoom: 16 };
    const last = members.find((m) => m.id === session?.user.id)?.location;
    return last ? { lat: last.lat, lng: last.lng, zoom: 15.5 } : undefined;
  });
  /** the user has placed the pin themselves: don't move it from under them */
  const userMoved = useRef(false);

  const [name, setName] = useState(existing?.name ?? '');
  const [icon, setIcon] = useState<string>(existing?.icon ?? 'home');
  const [radius, setRadius] = useState(existing?.radius ?? 150);
  const [pin, setPin] = useState<LatLng | null>(existing ? { lat: existing.lat, lng: existing.lng } : null);
  const [address, setAddress] = useState(existing?.address ?? '');
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(isNew);
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<Record<string, AlertPref>>({});

  const lookupAddress = useCallback(async (p: LatLng) => {
    try {
      const [g] = await Location.reverseGeocodeAsync({ latitude: p.lat, longitude: p.lng });
      if (g) setAddress([[g.streetNumber, g.street].filter(Boolean).join(' '), g.city].filter(Boolean).join(', ') || g.name || '');
    } catch {
      // best effort
    }
  }, []);

  /** frame the whole zone with a little room around it */
  const fitZone = useCallback((p: LatLng | null, r: number) => {
    if (!p) return;
    const dLat = (r * 1.7) / 111_320;
    const dLng = (r * 1.7) / (111_320 * Math.cos((p.lat * Math.PI) / 180));
    map.current?.fit(
      [
        { lat: p.lat - dLat, lng: p.lng - dLng },
        { lat: p.lat + dLat, lng: p.lng + dLng },
      ],
      { top: 70, bottom: 40, left: 30, right: 30 },
    );
  }, []);

  const moveTo = useCallback(
    (p: LatLng, frame: boolean) => {
      setPin(p);
      lookupAddress(p);
      if (frame) fitZone(p, radius);
    },
    [lookupAddress, fitZone, radius],
  );

  const locateMe = useCallback(
    async (auto = false) => {
      setLocating(true);
      if (!auto) userMoved.current = false;
      // a recent fix first so the pin lands straight away, then refine with a fresh one
      const quick = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 }).catch(() => null);
      let shown: LatLng | null = null;
      if (quick && !userMoved.current) {
        shown = { lat: quick.coords.latitude, lng: quick.coords.longitude };
        moveTo(shown, true);
      }
      let p = await currentPosition();
      if (!p && !shown) {
        const me = members.find((m) => m.id === session?.user.id)?.location;
        if (me) p = { lat: me.lat, lng: me.lng };
      }
      setLocating(false);
      if (userMoved.current) return;
      if (p && (!shown || haversine(shown.lat, shown.lng, p.lat, p.lng) > 20)) moveTo(p, true);
      else if (!p && !shown) ui.error('Couldn’t find your location', 'Search for an address or tap the map to drop the pin.');
    },
    [members, session?.user.id, moveTo],
  );

  // new places start where you are right now
  useEffect(() => {
    if (isNew) locateMe(true);
    else if (existing) fitZone({ lat: existing.lat, lng: existing.lng }, existing.radius);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew]);

  useEffect(() => {
    if (isNew || !session) return;
    supabase
      .from('place_alert_prefs')
      .select('*')
      .eq('user_id', session.user.id)
      .eq('place_id', id)
      .then(({ data }: { data: AlertPref[] | null }) => setPrefs(Object.fromEntries((data ?? []).map((p) => [p.subject_id, p]))));
  }, [id, isNew, session]);

  const doSearch = async () => {
    const q = search.trim();
    if (!q) return;
    setSearching(true);
    try {
      const [hit] = await Location.geocodeAsync(q);
      if (!hit) return ui.error('Address not found', 'Try a fuller address, or tap the map to drop the pin.');
      userMoved.current = true;
      moveTo({ lat: hit.latitude, lng: hit.longitude }, true);
      setSearch('');
    } catch (e) {
      ui.error('Search failed', errorMessage(e));
    } finally {
      setSearching(false);
    }
  };

  const save = async () => {
    if (!circle || !session) return;
    if (!name.trim()) return ui.error('Give this place a name');
    if (!pin) return ui.error('Choose the spot', 'Search for an address, or tap the map to drop the pin.');
    setBusy(true);
    const row = { name: name.trim(), icon, radius, lat: pin.lat, lng: pin.lng, address: address || null };
    const { error } = isNew
      ? await supabase.from('places').insert({ ...row, circle_id: circle.id, created_by: session.user.id })
      : await supabase.from('places').update(row).eq('id', id);
    setBusy(false);
    if (error) return ui.error('Could not save', errorMessage(error));
    router.back();
    ui.toast(isNew ? `${name.trim()} added` : 'Place saved');
  };

  const remove = async () => {
    const ok = await ui.confirm({
      title: `Delete ${existing?.name ?? 'place'}?`,
      message: 'Arrival and departure alerts for this place will stop for everyone.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('places').delete().eq('id', id);
    if (error) return ui.error('Could not delete', errorMessage(error));
    router.back();
    ui.toast('Place deleted');
  };

  const setPref = async (subject: string, field: 'notify_arrive' | 'notify_leave', value: boolean) => {
    if (!session) return;
    const cur = prefs[subject] ?? { user_id: session.user.id, place_id: id, subject_id: subject, notify_arrive: true, notify_leave: true };
    const next = { ...cur, [field]: value };
    setPrefs((p) => ({ ...p, [subject]: next }));
    const { error } = await supabase.from('place_alert_prefs').upsert(next);
    if (error) ui.error('Could not save', errorMessage(error));
  };

  const others = members.filter((m) => m.id !== session?.user.id);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: isNew ? 'New place' : existing?.name ?? 'Place' }} />

      {/* map stays put (not inside the scroll view) so dragging the pin never scrolls the page */}
      <View style={styles.mapBox}>
        <FamilyMap
          ref={map}
          style={StyleSheet.absoluteFill}
          initial={start}
          places={pin ? [{ id: 'editing', lat: pin.lat, lng: pin.lng, radius }] : []}
          onPress={(p) => {
            userMoved.current = true;
            moveTo(p, false);
          }}
          attributionPosition={{ bottom: 62, left: 14 }}
        >
          {pin ? (
            <DraggablePin
              key={icon}
              coord={pin}
              onDrag={(p) => {
                userMoved.current = true;
                setPin(p);
              }}
              onDragEnd={(p) => moveTo(p, false)}
            >
              <View style={styles.pinWrap}>
                <View style={[styles.pinHead, { backgroundColor: c.primary }]}>
                  <Ionicons name={icon as IconName} size={20} color="#fff" />
                </View>
                <View style={[styles.pinTail, { borderTopColor: c.primary }]} />
              </View>
            </DraggablePin>
          ) : undefined}
        </FamilyMap>

        <View style={[styles.searchBar, { backgroundColor: c.card }]}>
          <Ionicons name="search" size={18} color={c.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={doSearch}
            returnKeyType="search"
            placeholder="Search for an address"
            placeholderTextColor={c.textMuted}
            style={{ flex: 1, marginLeft: 8, color: c.text, fontSize: 15 }}
          />
          {searching && <ActivityIndicator size="small" color={c.primary} />}
        </View>

        <View style={styles.hintRow} pointerEvents="box-none">
          <View style={[styles.hint, { backgroundColor: c.card }]}>
            {locating ? <ActivityIndicator size="small" color={c.primary} /> : <Ionicons name="hand-left" size={14} color={c.primary} />}
            <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
              {locating ? 'Finding your location…' : 'Drag the pin or tap the map'}
            </Text>
          </View>
          <Pressable
            onPress={() => locateMe()}
            accessibilityLabel="Use my location"
            style={({ pressed }) => [styles.myLoc, { backgroundColor: c.card, opacity: pressed ? 0.7 : 1 }]}
          >
            <Ionicons name="locate" size={22} color={c.primary} />
          </Pressable>
        </View>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <View style={[styles.addr, { backgroundColor: c.card }]}>
          <Ionicons name="location" size={18} color={c.primary} />
          <Text style={{ color: address ? c.text : c.textMuted, flex: 1, fontSize: 14.5 }} numberOfLines={2}>
            {address || (pin ? 'Spot chosen on the map' : 'Pick a spot on the map')}
          </Text>
        </View>

        <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Home, School, Grandma’s" maxLength={40} />

        <SectionTitle>Icon</SectionTitle>
        <View style={styles.icons}>
          {PLACE_ICONS.map((i) => (
            <Pressable key={i} onPress={() => setIcon(i)} style={[styles.iconBtn, { backgroundColor: icon === i ? c.primary : c.input }]}>
              <Ionicons name={i as IconName} size={22} color={icon === i ? '#fff' : c.text} />
            </Pressable>
          ))}
        </View>

        <View style={styles.zoneHead}>
          <Text style={[styles.zoneTitle, { color: c.textMuted }]}>ZONE</Text>
          <View style={[styles.zonePill, { backgroundColor: c.primarySoft }]}>
            <Text style={{ color: c.primary, fontWeight: '800', fontSize: 14 }}>{distance(radius)} around the pin</Text>
          </View>
        </View>
        <View style={[styles.zoneCard, { backgroundColor: c.card }]}>
          <Slider
            value={radius}
            min={ZONE_MIN}
            max={ZONE_MAX}
            round={roundZone}
            onChange={setRadius}
            onComplete={(r) => fitZone(pin, r)}
            accessibilityLabel="Zone size"
          />
          <View style={styles.zoneScale}>
            <Text style={{ color: c.textMuted, fontSize: 12 }}>{distance(ZONE_MIN)}</Text>
            <Text style={{ color: c.textMuted, fontSize: 12 }}>{distance(ZONE_MAX)}</Text>
          </View>
          <Text style={{ color: c.textMuted, fontSize: 13, lineHeight: 18, marginTop: 6 }}>
            You’ll get an alert when someone enters or leaves this zone. A bigger zone works better where GPS is weak.
          </Text>
        </View>

        <Button title={isNew ? 'Save place' : 'Save changes'} onPress={save} loading={busy} style={{ marginTop: 16 }} />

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
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  mapBox: { height: 330 },
  searchBar: {
    position: 'absolute', top: 12, left: 12, right: 12, height: 46, borderRadius: 14, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, elevation: 4,
  },
  hintRow: { position: 'absolute', left: 12, right: 12, bottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 10 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 34, borderRadius: 17, elevation: 3, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4 },
  myLoc: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6 },
  pinWrap: { alignItems: 'center', width: 44, height: 54 },
  pinHead: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: '#fff' },
  pinTail: { width: 0, height: 0, borderLeftWidth: 7, borderRightWidth: 7, borderTopWidth: 10, borderLeftColor: 'transparent', borderRightColor: 'transparent', marginTop: -2 },
  addr: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, marginBottom: 14 },
  icons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 6 },
  iconBtn: { width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  zoneHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16, marginBottom: 8, marginHorizontal: 4 },
  zoneTitle: { fontSize: 13, fontWeight: '700', letterSpacing: 0.6 },
  zonePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  zoneCard: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 10 },
  zoneScale: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -4 },
});
