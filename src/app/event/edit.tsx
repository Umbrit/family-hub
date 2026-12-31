import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MonthPick, TimePick } from '@/components/DateTimePick';
import { Button, Chip, type IconName } from '@/components/ui';
import { at, dayName, endAt, EVENT_EMOJIS, midnight, reminders, REPEATS, type FamilyEvent, type Repeat } from '@/lib/events';
import { hhmm, phoneZone } from '@/lib/safety';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { useEvents } from '@/state/events';
import { useFamily } from '@/state/family';

const minutes = (iso: string) => {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
};
/** the next full hour, unless that's silly o'clock */
const nextHour = () => {
  const h = new Date().getHours() + 1;
  return h < 8 || h > 21 ? 18 * 60 : h * 60;
};

export default function EditEvent() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { events, loaded } = useEvents();
  const old = id ? events.find((e) => e.id === id) : undefined;
  if (id && !old) return loaded ? <Text style={{ color: c.textMuted, textAlign: 'center', marginTop: 60 }}>This event is gone.</Text> : <ActivityIndicator color={c.primary} style={{ marginTop: 60 }} />;
  return <Form key={old?.id ?? 'new'} old={old} />;
}

function Form({ old }: { old?: FamilyEvent }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { circle, places } = useFamily();
  const { reload } = useEvents();
  const [title, setTitle] = useState(old?.title ?? '');
  const [emoji, setEmoji] = useState(old?.emoji ?? '📅');
  const [day, setDay] = useState(() => midnight(old ? new Date(old.starts_at) : new Date(Date.now() + (new Date().getHours() > 20 ? 86_400_000 : 0))));
  const [allDay, setAllDay] = useState(old?.all_day ?? false);
  const [start, setStart] = useState(() => (old && !old.all_day ? minutes(old.starts_at) : nextHour()));
  const [end, setEnd] = useState<number | null>(() => (old?.ends_at && !old.all_day ? minutes(old.ends_at) : null));
  const [place, setPlace] = useState<{ id: string | null; name: string; lat: number | null; lng: number | null } | null>(
    old?.place_name ? { id: old.place_id, name: old.place_name, lat: old.lat, lng: old.lng } : null,
  );
  const [address, setAddress] = useState(old?.place_name && !old.place_id ? old.place_name : '');
  const [repeats, setRepeats] = useState<Repeat>(old?.repeats ?? 'never');
  const [remind, setRemind] = useState<number | null>(old ? old.remind_min : 60);
  const [notes, setNotes] = useState(old?.notes ?? '');
  const [open, setOpen] = useState<'emoji' | 'day' | 'start' | 'end' | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = (what: NonNullable<typeof open>) => setOpen(open === what ? null : what);

  const save = async () => {
    if (!circle || !session) return;
    if (!title.trim()) return ui.error('Give it a name', 'Like “Dinner at Nan’s”.');
    setBusy(true);
    try {
      let where = place;
      const typed = address.trim();
      if (!place?.id && typed && typed !== place?.name) {
        // an address we can find goes on the map; anything else is kept as words
        const [hit] = await Location.geocodeAsync(typed).catch(() => []);
        where = { id: null, name: typed, lat: hit?.latitude ?? null, lng: hit?.longitude ?? null };
      } else if (!place?.id && !typed) where = null;
      const row = {
        title: title.trim(),
        emoji,
        starts_at: at(day, allDay ? 0 : start).toISOString(),
        ends_at: allDay || end == null ? null : endAt(day, start, end).toISOString(),
        all_day: allDay,
        tz: phoneZone(),
        place_id: where?.id ?? null,
        place_name: where?.name ?? null,
        lat: where?.lat ?? null,
        lng: where?.lng ?? null,
        notes: notes.trim() || null,
        repeats,
        remind_min: remind,
      };
      const { error } = old
        ? await supabase.from('events').update(row).eq('id', old.id)
        : await supabase.from('events').insert({ ...row, circle_id: circle.id, created_by: session.user.id });
      if (error) throw error;
      await reload();
      if (router.canGoBack()) router.back();
      else router.replace('/events');
      ui.toast(old ? 'Event saved' : 'Added for the whole family');
    } catch (e) {
      ui.error('Couldn’t save', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const changeAllDay = (v: boolean) => {
    setAllDay(v);
    setOpen(null);
    if (!reminders(v).some((r) => r.min === remind)) setRemind(v ? 0 : 60);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: old ? 'Edit event' : 'New event' }} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 24 }}>
        <Box>
          <View style={styles.titleRow}>
            <Pressable onPress={() => toggle('emoji')} accessibilityRole="button" accessibilityLabel="Choose an icon" style={[styles.emoji, { backgroundColor: c.primarySoft }]}>
              <Text style={{ fontSize: 26 }}>{emoji}</Text>
            </Pressable>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="What’s happening?"
              placeholderTextColor={c.textMuted}
              maxLength={80}
              autoFocus={!old}
              style={{ flex: 1, minWidth: 0, color: c.text, fontSize: 19, fontWeight: '700', height: 52 }}
            />
          </View>
          {open === 'emoji' && (
            <View style={styles.emojis}>
              {EVENT_EMOJIS.map((x) => (
                <Pressable
                  key={x}
                  onPress={() => {
                    setEmoji(x);
                    setOpen(null);
                  }}
                  style={[styles.emojiBtn, { backgroundColor: x === emoji ? c.primarySoft : c.input }]}
                >
                  <Text style={{ fontSize: 22 }}>{x}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </Box>

        <Box icon="time" title="When" right={<AllDay value={allDay} onChange={changeAllDay} />}>
          <View style={styles.wrap}>
            <Pick label={dayName(day.getTime())} on={open === 'day'} onPress={() => toggle('day')} />
            {!allDay && <Pick label={hhmm(start)} on={open === 'start'} onPress={() => toggle('start')} />}
            {!allDay &&
              (end == null ? (
                <Pick
                  label="Add end"
                  quiet
                  onPress={() => {
                    setEnd((start + 120) % 1440);
                    setOpen('end');
                  }}
                />
              ) : (
                <Pick label={`to ${hhmm(end)}`} on={open === 'end'} onPress={() => toggle('end')} onClear={() => (setEnd(null), setOpen(null))} />
              ))}
          </View>
          {open === 'day' && (
            <View style={styles.picker}>
              <MonthPick
                value={day}
                onChange={(d) => {
                  setDay(d);
                  setOpen(null);
                }}
              />
            </View>
          )}
          {open === 'start' && !allDay && (
            <View style={styles.picker}>
              <TimePick
                value={start}
                onChange={(m) => {
                  // keep the same length when the start moves
                  if (end != null) setEnd((((m + ((end - start + 1440) % 1440)) % 1440) + 1440) % 1440);
                  setStart(m);
                }}
              />
            </View>
          )}
          {open === 'end' && !allDay && end != null && (
            <View style={styles.picker}>
              <TimePick value={end} onChange={setEnd} />
            </View>
          )}
        </Box>

        <Box icon="location" title="Where">
          {places.length > 0 && (
            <View style={styles.wrap}>
              {places.slice(0, 8).map((p) => (
                <Chip
                  key={p.id}
                  label={p.name}
                  active={place?.id === p.id}
                  onPress={() => {
                    setAddress('');
                    setPlace(place?.id === p.id ? null : { id: p.id, name: p.name, lat: p.lat, lng: p.lng });
                  }}
                />
              ))}
            </View>
          )}
          <TextInput
            value={address}
            onChangeText={(t) => {
              setAddress(t);
              if (place?.id) setPlace(null);
            }}
            placeholder={places.length ? 'Or type an address' : 'Address or postcode'}
            placeholderTextColor={c.textMuted}
            maxLength={200}
            style={[styles.input, { backgroundColor: c.input, color: c.text, marginTop: places.length ? 10 : 0 }]}
          />
        </Box>

        <Box icon="notifications" title="Remind everyone">
          <View style={styles.wrap}>
            {reminders(allDay).map((r) => (
              <Chip key={String(r.min)} label={r.label} active={remind === r.min} onPress={() => setRemind(r.min)} />
            ))}
          </View>
        </Box>

        <Box icon="repeat" title="Repeat">
          <View style={styles.wrap}>
            {REPEATS.map((r) => (
              <Chip key={r.id} label={r.label} active={repeats === r.id} onPress={() => setRepeats(r.id)} />
            ))}
          </View>
        </Box>

        <Box>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="Notes (optional)"
            placeholderTextColor={c.textMuted}
            multiline
            maxLength={1000}
            style={{ color: c.text, fontSize: 16, minHeight: 44, textAlignVertical: 'top', paddingTop: 10 }}
          />
        </Box>
      </ScrollView>
      <View style={[styles.foot, { backgroundColor: c.bg, paddingBottom: insets.bottom + 12 }]}>
        <Button title={old ? 'Save changes' : 'Add event'} onPress={save} loading={busy} disabled={!title.trim()} />
      </View>
    </KeyboardAvoidingView>
  );
}

function Box({ icon, title, right, children }: { icon?: IconName; title?: string; right?: ReactNode; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={[styles.box, { backgroundColor: c.card }]}>
      {!!title && (
        <View style={styles.boxHead}>
          <Ionicons name={icon!} size={18} color={c.primary} />
          <Text style={{ flex: 1, color: c.text, fontSize: 15, fontWeight: '800' }}>{title}</Text>
          {right}
        </View>
      )}
      {children}
    </View>
  );
}

function AllDay({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 28 }}>
      <Text style={{ color: c.textMuted, fontSize: 14, fontWeight: '600' }}>All day</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: c.primary, false: c.border }} thumbColor="#fff" accessibilityLabel="All day" />
    </View>
  );
}

function Pick({ label, on, quiet, onPress, onClear }: { label: string; on?: boolean; quiet?: boolean; onPress: () => void; onClear?: () => void }) {
  const c = useColors();
  return (
    <View style={[styles.pick, { backgroundColor: on ? c.primary : quiet ? 'transparent' : c.primarySoft }]}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={{ height: 42, justifyContent: 'center', paddingLeft: 16, paddingRight: onClear ? 6 : 16 }}>
        <Text style={{ color: on ? '#fff' : c.primary, fontSize: 16, fontWeight: '800' }}>{label}</Text>
      </Pressable>
      {onClear && (
        <Pressable onPress={onClear} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove end time" style={{ paddingRight: 10 }}>
          <Ionicons name="close" size={18} color={on ? '#fff' : c.primary} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 24, padding: 14, marginBottom: 10 },
  boxHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12, marginLeft: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  emoji: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  emojis: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginTop: 12 },
  emojiBtn: { width: '15%', height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pick: { flexDirection: 'row', alignItems: 'center', height: 42, borderRadius: 21 },
  picker: { marginTop: 14 },
  input: { height: 48, borderRadius: 24, paddingHorizontal: 16, fontSize: 15.5 },
  foot: { paddingHorizontal: 16, paddingTop: 8 },
});
