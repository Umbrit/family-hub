import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { addMinutes, DAYS, daysText, hhmm, onceDate, phoneZone, toMinutes, type InactivityAlert, type NoShowAlert } from '@/lib/safety';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useFamily } from '@/state/family';
import { Sheet } from './Sheet';
import { Button, Card, Chip, Divider, Row, SectionTitle, ToggleRow, type IconName } from './ui';

const HOURS = [3, 6, 9, 12];
const GRACE = [0, 5, 10, 15, 30];

/** No-show and inactivity alerts about one person, on their profile. Only you see and get these. */
export function SafetyAlerts({ memberId, name }: { memberId: string; name: string }) {
  const c = useColors();
  const { places, placeById } = useFamily();
  const [noShows, setNoShows] = useState<NoShowAlert[]>([]);
  const [idle, setIdle] = useState<InactivityAlert | null>(null);
  const [editing, setEditing] = useState<NoShowAlert | 'new' | null>(null);

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('no_show_alerts').select('*').eq('subject_id', memberId).order('at_time'),
      supabase.from('inactivity_alerts').select('*').eq('subject_id', memberId).maybeSingle(),
    ]);
    if (!a.error) setNoShows((a.data ?? []) as NoShowAlert[]);
    if (!b.error) setIdle((b.data as InactivityAlert | null) ?? null);
  }, [memberId]);
  useEffect(() => {
    load();
  }, [load]);

  const saveIdle = async (patch: { hours?: number; enabled?: boolean }) => {
    const before = idle;
    const next = { hours: idle?.hours ?? 6, enabled: true, ...patch };
    setIdle({ id: idle?.id ?? '', subject_id: memberId, ...next });
    const { error } = await supabase.from('inactivity_alerts').upsert({ subject_id: memberId, tz: phoneZone(), ...next }, { onConflict: 'owner_id,subject_id' });
    if (error) {
      setIdle(before);
      return ui.error('Couldn’t save', errorMessage(error));
    }
    load();
  };

  const add = () => {
    if (places.length > 0) return setEditing('new');
    ui.confirm({ title: 'Add a place first', message: 'No-show alerts need a place, like School or Work.', confirmLabel: 'Add a place', icon: 'location' }).then((ok) => {
      if (ok) router.push('/(tabs)/places');
    });
  };

  return (
    <>
      <SectionTitle>Alerts</SectionTitle>
      <Card>
        {noShows
          .filter((a) => placeById(a.place_id))
          .map((a) => (
            <View key={a.id}>
              <Row
                icon="alarm"
                iconColor={a.enabled ? undefined : c.textMuted}
                title={`${placeById(a.place_id)?.name} by ${a.at_time.slice(0, 5)}`}
                subtitle={a.enabled ? daysText(a.days, a.on_date) : a.days.length ? 'Off' : 'Finished'}
                onPress={() => setEditing(a)}
              />
              <Divider />
            </View>
          ))}
        <Row icon="add-circle" title="Add a no-show alert" subtitle={`If ${name} hasn’t arrived somewhere on time`} onPress={add} />
        <Divider />
        <ToggleRow
          icon="hourglass"
          title="Inactivity alert"
          subtitle={`If ${name} hasn’t moved or used their phone, 8am to 10pm`}
          value={!!idle?.enabled}
          onChange={(v) => saveIdle({ enabled: v })}
        />
        {idle?.enabled && (
          <View style={styles.chips}>
            {HOURS.map((h) => (
              <Chip key={h} label={`${h} hours`} active={idle.hours === h} onPress={() => saveIdle({ hours: h })} />
            ))}
          </View>
        )}
      </Card>
      {editing && (
        <NoShowSheet
          memberId={memberId}
          name={name}
          alert={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </>
  );
}

function NoShowSheet({ memberId, name, alert, onClose, onSaved }: { memberId: string; name: string; alert: NoShowAlert | null; onClose: () => void; onSaved: () => void }) {
  const c = useColors();
  const { places } = useFamily();
  const [place, setPlace] = useState(alert?.place_id ?? places[0]?.id);
  const [mins, setMins] = useState(alert ? toMinutes(alert.at_time) : 9 * 60);
  const [days, setDays] = useState<number[]>(alert?.days ?? [1, 2, 3, 4, 5]);
  const [grace, setGrace] = useState(alert?.grace_min ?? 10);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const row = {
      subject_id: memberId,
      place_id: place,
      at_time: hhmm(mins),
      tz: phoneZone(),
      days,
      on_date: days.length ? null : onceDate(mins),
      grace_min: grace,
      enabled: true,
      // the new time counts from now: never alert about a time that had already passed
      checked_on: null,
      created_at: new Date().toISOString(),
    };
    const { error } = alert ? await supabase.from('no_show_alerts').update(row).eq('id', alert.id) : await supabase.from('no_show_alerts').insert(row);
    setBusy(false);
    if (error) return ui.error('Couldn’t save', errorMessage(error));
    ui.toast('No-show alert is on');
    onSaved();
  };

  const remove = async () => {
    if (!alert) return;
    const { error } = await supabase.from('no_show_alerts').delete().eq('id', alert.id);
    if (error) return ui.error('Couldn’t delete', errorMessage(error));
    onSaved();
  };

  const label = [styles.label, { color: c.textMuted }];
  return (
    <Sheet visible onClose={onClose} title="No-show alert" subtitle={`Tells you if ${name} hasn’t arrived by this time.`}>
      <ScrollView style={{ maxHeight: 420 }}>
        <Text style={label}>PLACE</Text>
        <View style={styles.wrap}>
          {places.map((p) => (
            <Chip key={p.id} label={p.name} active={p.id === place} onPress={() => setPlace(p.id)} />
          ))}
        </View>
        <Text style={label}>EXPECTED BY</Text>
        <View style={styles.time}>
          <Step icon="remove" label="One hour earlier" onPress={() => setMins((m) => addMinutes(m, -60))} />
          <Text style={[styles.clock, { color: c.text }]}>{hhmm(mins).slice(0, 2)}</Text>
          <Step icon="add" label="One hour later" onPress={() => setMins((m) => addMinutes(m, 60))} />
          <Text style={[styles.clock, { color: c.text }]}>:</Text>
          <Step icon="remove" label="Five minutes earlier" onPress={() => setMins((m) => addMinutes(m, -5))} />
          <Text style={[styles.clock, { color: c.text }]}>{hhmm(mins).slice(3)}</Text>
          <Step icon="add" label="Five minutes later" onPress={() => setMins((m) => addMinutes(m, 5))} />
        </View>
        <Text style={label}>DAYS</Text>
        <View style={styles.wrap}>
          <Chip label="Just once" active={days.length === 0} onPress={() => setDays([])} />
          {DAYS.map((d, i) => (
            <Chip key={d} label={d} active={days.includes(i + 1)} onPress={() => setDays((x) => (x.includes(i + 1) ? x.filter((y) => y !== i + 1) : [...x, i + 1].sort()))} />
          ))}
        </View>
        <Text style={label}>EXTRA TIME BEFORE ALERTING</Text>
        <View style={styles.wrap}>
          {GRACE.map((g) => (
            <Chip key={g} label={g ? `${g} min` : 'None'} active={grace === g} onPress={() => setGrace(g)} />
          ))}
        </View>
      </ScrollView>
      <Button title="Save" onPress={save} loading={busy} disabled={!place} style={{ marginTop: 16 }} />
      {alert && <Button title="Delete alert" variant="ghost" onPress={remove} style={{ marginTop: 6 }} />}
    </Sheet>
  );
}

function Step({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} hitSlop={6} style={({ pressed }) => [styles.step, { backgroundColor: c.primarySoft, opacity: pressed ? 0.6 : 1 }]}>
      <Ionicons name={icon} size={20} color={c.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 14, paddingBottom: 14 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  label: { fontSize: 12, fontWeight: '800', marginTop: 16, marginBottom: 8, letterSpacing: 0.5 },
  time: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  clock: { fontSize: 30, fontWeight: '800', fontVariant: ['tabular-nums'] },
  step: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
