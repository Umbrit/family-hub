import * as Application from 'expo-application';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as Updates from 'expo-updates';
import { useCallback, useEffect, useState } from 'react';
import { AppState, ScrollView, View } from 'react-native';
import { FeedbackSheet } from '@/components/FeedbackSheet';
import { MapTypePicker } from '@/components/MapTypeSheet';
import { TourTarget } from '@/components/Tour';
import { Card, Chip, Row, SectionTitle, ToggleRow } from '@/components/ui';
import type { FeedbackKind } from '@/lib/feedback';
import { timeAgo } from '@/lib/format';
import {
  askUnrestricted,
  flushNow,
  getAndReportNow,
  getPermissionState,
  getSharingHealth,
  getUnrestricted,
  isBatterySaver,
  refreshSharing,
  requestPermissions,
  setBatterySaver,
  startSharing,
  stopSharing,
  type PermissionState,
  type SharingHealth,
} from '@/lib/location';
import { clearServerConfig, errorMessage, isBaked, makeSetupCode, serverConfig, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { autoUnits, setUnits, UNIT_OPTIONS, useUnitChoice } from '@/lib/units';
import { checkForNewApk } from '@/lib/updates';
import { useToggleSharing } from '@/lib/useToggleSharing';
import { useAuth } from '@/state/auth';

const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL;

const PAGES: Record<string, { title: string; Body: () => React.ReactNode }> = {
  location: { title: 'Location & battery', Body: LocationPage },
  notifications: { title: 'Notifications', Body: NotificationsPage },
  map: { title: 'Map & units', Body: MapPage },
  help: { title: 'Help & feedback', Body: HelpPage },
  account: { title: 'Account & updates', Body: AccountPage },
};

export default function SettingsSection() {
  const c = useColors();
  const { section } = useLocalSearchParams<{ section: string }>();
  const page = PAGES[section] ?? PAGES.location;
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingTop: 8, paddingBottom: 32 }}>
      <Stack.Screen options={{ title: page.title }} />
      <page.Body />
    </ScrollView>
  );
}

function LocationPage() {
  const c = useColors();
  const { profile } = useAuth();
  const toggleSharing = useToggleSharing();
  const [perm, setPerm] = useState<PermissionState>('undetermined');
  const [saver, setSaver] = useState(false);
  const [health, setHealth] = useState<SharingHealth | null>(null);
  const [unrestricted, setUnrestricted] = useState<boolean | null>(null);

  const refreshHealth = useCallback(() => getSharingHealth().then(setHealth).catch(() => undefined), []);
  useEffect(() => {
    refreshHealth();
    const t = setInterval(refreshHealth, 8000);
    return () => clearInterval(t);
  }, [refreshHealth]);

  const refreshPerm = useCallback(() => {
    getPermissionState().then(setPerm);
    getUnrestricted().then(setUnrestricted).catch(() => undefined);
  }, []);
  useEffect(() => {
    refreshPerm();
    isBatterySaver().then(setSaver);
    // coming back from the phone's settings: pick up what was changed there
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') refreshPerm();
    });
    return () => sub.remove();
  }, [refreshPerm]);

  /** ask in the app first; only send people to the phone's settings when Android makes them */
  const fixPermission = async () => {
    const before = await getPermissionState();
    const after = await requestPermissions();
    setPerm(after);
    if (after === 'granted') {
      await startSharing().catch(() => undefined);
      await getAndReportNow().catch(() => undefined);
      ui.toast('Location is on');
      return;
    }
    if (after === 'foreground-only' && before !== 'foreground-only') {
      // Android shows "Allow all the time" on its own settings page: take them straight there
      ui.toast('Choose “Allow all the time”', 'info', 'Then come back to Family Hub');
      setTimeout(() => Linking.openSettings(), 900);
      return;
    }
    Linking.openSettings();
  };

  /** one tap: restart the background service and send anything waiting */
  const fixSharing = async () => {
    ui.toast('Checking location sharing…', 'info');
    await refreshSharing(true).catch(() => undefined);
    await getAndReportNow().catch(() => undefined);
    await flushNow().catch(() => undefined);
    await refreshHealth();
    const h = await getSharingHealth().catch(() => null);
    if (h && h.queued === 0 && h.serviceRunning) ui.toast('Location sharing is working');
    else ui.error('Still not sending', 'Check your internet connection, then try again.');
  };

  const sharing = (() => {
    if (!health || perm !== 'granted') return null;
    const last = health.lastOk ? timeAgo(health.lastOk) : null;
    const lateMs = health.lastOk ? health.checkedAt - new Date(health.lastOk).getTime() : Infinity;
    if (!health.serviceRunning) return { ok: false, text: 'Background sharing is off. Tap to fix' };
    if (health.queued > 20 && lateMs > 10 * 60_000) return { ok: false, text: `Not sending (${health.queued} waiting). Tap to fix` };
    return { ok: true, text: last ? `Working · last sent ${last}` : 'Working · waiting for the first update' };
  })();

  if (!profile) return null;
  return (
    <Card>
      <ToggleRow
        icon="location"
        title="Share my location"
        subtitle={profile.sharing_paused ? 'Paused for now' : 'Your circle can see you'}
        value={!profile.sharing_paused}
        onChange={toggleSharing}
      />
      <TourTarget id="settings-location">
        <Row
          icon="shield-checkmark"
          iconColor={perm === 'granted' ? c.accent : c.warning}
          title="Location permission"
          subtitle={perm === 'granted' ? 'Always on, works in the background' : perm === 'foreground-only' ? 'Only while the app is open. Tap to fix' : 'Off. Tap to fix'}
          onPress={perm === 'granted' ? undefined : fixPermission}
        />
      </TourTarget>
      {sharing && <Row icon="pulse" iconColor={sharing.ok ? c.accent : c.warning} title="Sharing status" subtitle={sharing.text} onPress={sharing.ok ? undefined : fixSharing} />}
      {unrestricted != null && (
        <Row
          icon="battery-charging"
          iconColor={unrestricted ? c.accent : c.warning}
          title="Keep running in background"
          subtitle={unrestricted ? 'Allowed' : 'Tap, then choose Allow'}
          onPress={unrestricted ? undefined : () => askUnrestricted().catch(() => Linking.openSettings())}
        />
      )}
      <ToggleRow
        icon="leaf"
        title="Battery saver"
        subtitle="Fewer updates, slightly slower alerts"
        value={saver}
        onChange={async (v) => {
          setSaver(v);
          await setBatterySaver(v);
          ui.toast(v ? 'Battery saver on' : 'Battery saver off', 'info');
        }}
      />
    </Card>
  );
}

function NotificationsPage() {
  const { profile, updateProfile } = useAuth();
  if (!profile) return null;
  const toggle = (field: 'notify_low_battery' | 'notify_chat' | 'notify_drives') => async (v: boolean) => {
    try {
      await updateProfile({ [field]: v });
    } catch (e) {
      ui.error('Could not update', errorMessage(e));
    }
  };
  return (
    <>
      <Card>
        <ToggleRow icon="chatbubbles" title="Chat messages" value={profile.notify_chat} onChange={toggle('notify_chat')} />
        <ToggleRow icon="battery-dead" title="Low battery" subtitle="When a phone drops below 15%" value={profile.notify_low_battery} onChange={toggle('notify_low_battery')} />
        <ToggleRow icon="car" title="Drive started" subtitle="Not sent to people in the same car" value={profile.notify_drives} onChange={toggle('notify_drives')} />
      </Card>
      <Card>
        <Row icon="location" title="Arrivals & departures" subtitle="Choose per person in each place" onPress={() => router.navigate('/(tabs)/places')} />
        <Row icon="time" title="Recent activity" onPress={() => router.push('/activity')} />
      </Card>
    </>
  );
}

function MapPage() {
  const units = useUnitChoice();
  const hint = UNIT_OPTIONS.find((o) => o.id === (units === 'auto' ? autoUnits() : units))?.hint;
  return (
    <>
      <SectionTitle>Map type</SectionTitle>
      <Card style={{ paddingVertical: 16 }}>
        <MapTypePicker />
      </Card>
      <SectionTitle>{`Units · ${hint}`}</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {UNIT_OPTIONS.map((o) => (
          <Chip key={o.id} label={o.label} active={o.id === units} onCard onPress={() => setUnits(o.id)} />
        ))}
      </View>
    </>
  );
}

function HelpPage() {
  const [feedback, setFeedback] = useState<FeedbackKind | null>(null);
  return (
    <>
      <Card>
        <Row icon="bug" title="Report a bug" subtitle="Something not working right?" onPress={() => setFeedback('bug')} />
        <Row icon="bulb" title="Feedback & ideas" subtitle="Suggest a feature or tell us what you think" onPress={() => setFeedback('idea')} />
        <Row icon="chatbubbles" title="Your reports" subtitle="Replies and fixes for what you’ve sent" onPress={() => router.push('/reports')} />
      </Card>
      <FeedbackSheet kind={feedback} onClose={() => setFeedback(null)} />
    </>
  );
}

function AccountPage() {
  const { signOut } = useAuth();

  const doSignOut = async () => {
    if (await ui.confirm({ title: 'Sign out?', message: 'Your family will stop seeing your location on this phone.', confirmLabel: 'Sign out', icon: 'log-out' })) await signOut();
  };

  const deleteAccount = async () => {
    const ok = await ui.confirm({
      title: 'Delete your account?',
      message: 'This permanently deletes your account, photo, location history, drives and messages. It can’t be undone.',
      confirmLabel: 'Delete forever',
      destructive: true,
    });
    if (!ok) return;
    await stopSharing().catch(() => undefined);
    const { error } = await supabase.rpc('delete_account');
    if (error) return ui.error('Could not delete account', errorMessage(error));
    await signOut();
  };

  const copySetup = async () => {
    const code = makeSetupCode();
    if (!code) return;
    await Clipboard.setStringAsync(code);
    ui.toast('Setup code copied');
  };

  const changeServer = async () => {
    const ok = await ui.confirm({
      title: 'Disconnect from this server?',
      message: 'You’ll be signed out. Your data stays on the server.',
      confirmLabel: 'Disconnect',
      destructive: true,
      icon: 'swap-horizontal',
    });
    if (!ok) return;
    await signOut();
    await clearServerConfig();
    ui.notice('Disconnected', 'Close and reopen Family Hub to connect to another server.', 'checkmark-circle');
  };

  return (
    <>
      <Card>
        <Row icon="person" title="Photo, name & colour" onPress={() => router.push('/profile')} />
        <Row
          icon="cloud-download"
          title="Check for updates"
          subtitle={`Version ${Application.nativeApplicationVersion ?? '1.0.0'} · update ${Updates.updateId ? Updates.updateId.slice(0, 8) : 'built-in'}`}
          onPress={() => checkForNewApk(true)}
        />
        {!!PRIVACY_URL && <Row icon="document-text" title="Privacy policy" onPress={() => Linking.openURL(PRIVACY_URL)} />}
      </Card>
      {!isBaked && (
        <Card>
          <Row icon="server" title="Connected server" subtitle={serverConfig()?.url.replace('https://', '') ?? 'Not connected'} />
          <Row icon="copy" title="Copy setup code" subtitle="Family members paste this on first launch" onPress={copySetup} />
          <Row icon="swap-horizontal" title="Use a different server" onPress={changeServer} />
        </Card>
      )}
      <Card>
        <Row icon="log-out" title="Sign out" onPress={doSignOut} />
        <Row icon="trash" danger title="Delete account" onPress={deleteAccount} />
      </Card>
    </>
  );
}
