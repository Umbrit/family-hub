import { Ionicons } from '@expo/vector-icons';
import * as Battery from 'expo-battery';
import * as Linking from 'expo-linking';
import { useEffect, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Field, type IconName } from '@/components/ui';
import { askUnrestricted, getPermissionState, requestPermissions, startSharing, type PermissionState } from '@/lib/location';
import { getNotificationStatus, requestNotifications } from '@/lib/notifications';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import type { Circle } from '@/lib/types';
import { cleanCode, getPendingCode, joinWithCode } from '@/lib/invite';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';
import { setPermissionsDone } from '@/state/onboarding';

export default function Onboarding() {
  const { circles } = useFamily();
  return circles.length === 0 ? <CircleStep /> : <PermissionsStep />;
}

function CircleStep() {
  const c = useColors();
  const { profile, signOut } = useAuth();
  const { reload, selectCircle } = useFamily();
  const [mode, setMode] = useState<'choose' | 'create' | 'join'>('choose');
  const [name, setName] = useState(profile ? `${profile.display_name}'s Family` : 'Our Family');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const done = async (circle: Circle) => {
    await selectCircle(circle.id);
    await reload();
  };

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('create_circle', { p_name: name.trim() });
    setBusy(false);
    if (error) return ui.error('Could not create circle', errorMessage(error));
    await done(data as Circle);
  };

  const join = async (value = code) => {
    setBusy(true);
    const res = await joinWithCode(value);
    setBusy(false);
    if (!res.circle) return ui.error('Could not join', res.error);
    await done(res.circle);
  };

  // came from a tapped invite link: fill in the code and join straight away
  useEffect(() => {
    getPendingCode().then((p) => {
      if (p && p.length === 6) {
        setCode(p);
        setMode('join');
        join(p);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <SafeAreaView style={{ flex: 1 }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 24, flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <Text style={[styles.h1, { color: c.text }]}>Hi {profile?.display_name ?? 'there'} 👋</Text>
          <Text style={[styles.p, { color: c.textMuted }]}>
            A circle is your private family group. Everyone in it can see each other on the map.
          </Text>

          {mode === 'choose' && (
            <View style={{ gap: 14, marginTop: 12 }}>
              <Choice icon="add-circle" title="Create a new circle" body="Start one and invite your family." onPress={() => setMode('create')} />
              <Choice icon="enter" title="Join my family" body="Enter the 6-digit code they sent you." onPress={() => setMode('join')} />
            </View>
          )}

          {mode === 'create' && (
            <View style={{ marginTop: 12 }}>
              <Field label="Circle name" value={name} onChangeText={setName} maxLength={40} autoFocus />
              <Button title="Create circle" onPress={create} loading={busy} />
              <Button title="Back" variant="ghost" onPress={() => setMode('choose')} style={{ marginTop: 8 }} />
            </View>
          )}

          {mode === 'join' && (
            <View style={{ marginTop: 12 }}>
              <Field
                label="6-digit family code"
                value={code}
                onChangeText={(t) => {
                  const v = cleanCode(t);
                  setCode(v);
                  if (v.length === 6) join(v);
                }}
                keyboardType="number-pad"
                maxLength={6}
                autoCorrect={false}
                autoFocus
                placeholder="123456"
                style={{ fontSize: 24, letterSpacing: 6, textAlign: 'center', fontWeight: '700' }}
              />
              <Button title="Join" onPress={() => join()} loading={busy} />
              <Button title="Back" variant="ghost" onPress={() => setMode('choose')} style={{ marginTop: 8 }} />
            </View>
          )}
          <View style={{ flex: 1 }} />
          <Button title="Sign out" variant="ghost" onPress={signOut} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Choice({ icon, title, body, onPress }: { icon: IconName; title: string; body: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
    <Card style={{ paddingVertical: 4, marginBottom: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 }}>
        <Ionicons name={icon} size={34} color={c.primary} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: c.text }}>{title}</Text>
          <Text style={{ fontSize: 14, color: c.textMuted, marginTop: 2 }}>{body}</Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
      </View>
    </Card>
    </Pressable>
  );
}

function PermissionsStep() {
  const c = useColors();
  const [loc, setLoc] = useState<PermissionState>('undetermined');
  const [notif, setNotif] = useState<'granted' | 'denied' | 'undetermined'>('undetermined');
  const [batteryOpt, setBatteryOpt] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    setLoc(await getPermissionState());
    setNotif(await getNotificationStatus());
    if (Platform.OS === 'android') setBatteryOpt(await Battery.isBatteryOptimizationEnabledAsync().catch(() => false));
  };

  useEffect(() => {
    refresh();
    // back from one of Android's own screens
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, []);

  const askLocation = async () => {
    if (loc === 'denied') return Linking.openSettings();
    if (Platform.OS === 'android' && loc === 'foreground-only') {
      await ui.notice('One more step', 'On the next screen choose “Allow all the time” so your family still sees you when the app is closed.', 'location');
      await requestPermissions();
      refresh();
      return;
    }
    setBusy(true);
    await requestPermissions();
    setBusy(false);
    refresh();
  };

  const askNotif = async () => {
    if (notif === 'denied') return Linking.openSettings();
    await requestNotifications();
    refresh();
  };

  const finish = async () => {
    if (loc === 'foreground-only' || loc === 'denied' || loc === 'undetermined') {
      const go = await ui.confirm({
        title: 'Background location is off',
        message: 'Without “Always” location your family only sees you while Family Hub is open, and arrival alerts won’t work.',
        confirmLabel: 'Continue anyway',
        cancelLabel: 'Fix it',
        icon: 'location',
      });
      if (!go) return;
    }
    await startSharing().catch(() => undefined);
    await setPermissionsDone(true);
  };

  return (
    <SafeAreaView style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 24 }}>
        <Text style={[styles.h1, { color: c.text }]}>Set up sharing</Text>
        <Text style={[styles.p, { color: c.textMuted }]}>
          Family Hub needs a few permissions to work like it should. You can pause sharing any time.
        </Text>

        <PermCard
          icon="location"
          title="Location — Always"
          body={
            Platform.OS === 'ios'
              ? 'Tap Allow While Using, then choose "Change to Always Allow" when asked. Keep Precise Location on.'
              : 'Allow location, then choose "Allow all the time" so alerts work when the app is closed.'
          }
          state={loc === 'granted' ? 'done' : loc === 'foreground-only' ? 'partial' : 'todo'}
          action={loc === 'denied' ? 'Open Settings' : loc === 'foreground-only' ? 'Allow always' : 'Allow'}
          onPress={askLocation}
          busy={busy}
        />
        <PermCard
          icon="notifications"
          title="Notifications"
          body="Get arrivals, departures, SOS alerts and family messages."
          state={notif === 'granted' ? 'done' : 'todo'}
          action={notif === 'denied' ? 'Open Settings' : 'Allow'}
          onPress={askNotif}
        />
        {Platform.OS === 'android' && batteryOpt && (
          <PermCard
            icon="battery-charging"
            title="Keep running in background"
            body="Lets your family see you when the app is closed."
            state="todo"
            action="Allow"
            onPress={() => askUnrestricted().catch(() => Linking.openSettings())}
          />
        )}
        <Button title="Continue" onPress={finish} style={{ marginTop: 8 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

function PermCard(props: {
  icon: IconName;
  title: string;
  body: string;
  state: 'done' | 'partial' | 'todo';
  action: string;
  onPress: () => void;
  busy?: boolean;
}) {
  const c = useColors();
  return (
    <Card style={{ paddingVertical: 16 }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Ionicons name={props.icon} size={28} color={c.primary} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: c.text }}>{props.title}</Text>
          <Text style={{ fontSize: 14, color: c.textMuted, marginTop: 4, lineHeight: 20 }}>{props.body}</Text>
          {props.state === 'done' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12, gap: 6 }}>
              <Ionicons name="checkmark-circle" size={20} color={c.accent} />
              <Text style={{ color: c.accent, fontWeight: '700' }}>Allowed</Text>
            </View>
          ) : (
            <Button title={props.action} onPress={props.onPress} loading={props.busy} variant="secondary" style={{ marginTop: 12, height: 44 }} />
          )}
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  h1: { fontSize: 28, fontWeight: '800', marginBottom: 8, marginTop: 12 },
  p: { fontSize: 16, lineHeight: 23, marginBottom: 20 },
});
