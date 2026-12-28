import { Ionicons } from '@expo/vector-icons';
import * as Application from 'expo-application';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import * as Updates from 'expo-updates';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CircleBadge } from '@/components/CircleMenu';
import { FeedbackSheet } from '@/components/FeedbackSheet';
import { MapTypeSheet } from '@/components/MapTypeSheet';
import { TourTarget } from '@/components/Tour';
import { Avatar, Card, Divider, Row, ScreenHeader, SectionTitle, ToggleRow, type IconName } from '@/components/ui';
import type { FeedbackKind } from '@/lib/feedback';
import {
  flushNow,
  getAndReportNow,
  getPermissionState,
  askUnrestricted,
  getSharingHealth,
  getUnrestricted,
  refreshSharing,
  type SharingHealth,
  requestPermissions,
  isBatterySaver,
  setBatterySaver,
  startSharing,
  stopSharing,
  type PermissionState,
} from '@/lib/location';
import { MAP_STYLES, useMapStyleId } from '@/lib/mapStyles';
import { clearServerConfig, errorMessage, isBaked, makeSetupCode, serverConfig, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { autoUnits, setUnits, UNIT_OPTIONS, useUnitChoice } from '@/lib/units';
import { timeAgo } from '@/lib/format';
import { checkForNewApk } from '@/lib/updates';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL;

const unitLabel = (id: string) => UNIT_OPTIONS.find((o) => o.id === id);

export default function Settings() {
  const c = useColors();
  const { profile, updateProfile, signOut, session } = useAuth();
  const { circle, circles, members } = useFamily();
  const mapStyle = useMapStyleId();
  const [perm, setPerm] = useState<PermissionState>('undetermined');
  const [saver, setSaver] = useState(false);
  const [mapSheet, setMapSheet] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackKind | null>(null);
  const units = useUnitChoice();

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

  if (!profile) return null;

  const toggleSharing = async (on: boolean) => {
    try {
      await updateProfile({ sharing_paused: !on });
      if (on) {
        await startSharing();
        await getAndReportNow();
        ui.toast('Location sharing is on');
      } else {
        await stopSharing();
        ui.toast('Location sharing paused', 'info');
      }
    } catch (e) {
      ui.error('Could not update', errorMessage(e));
    }
  };

  const toggle = (field: 'notify_low_battery' | 'notify_chat' | 'notify_drives') => async (v: boolean) => {
    try {
      await updateProfile({ [field]: v });
    } catch (e) {
      ui.error('Could not update', errorMessage(e));
    }
  };

  const doSignOut = async () => {
    if (await ui.confirm({ title: 'Sign out?', message: 'Your family will stop seeing your location on this phone.', confirmLabel: 'Sign out', icon: 'log-out' })) {
      await signOut();
    }
  };

  const deleteAccount = async () => {
    const ok = await ui.confirm({
      title: 'Delete your account?',
      message: 'This permanently deletes your account, location history, drives and messages. It can’t be undone.',
      confirmLabel: 'Delete forever',
      destructive: true,
    });
    if (!ok) return;
    await stopSharing().catch(() => undefined);
    const { error } = await supabase.rpc('delete_account');
    if (error) return ui.error('Could not delete account', errorMessage(error));
    await signOut();
  };

  const chooseUnits = async () => {
    const i = await ui.actions({
      title: 'Units',
      options: UNIT_OPTIONS.map((o) => ({
        label: o.id === 'auto' ? `Automatic (${unitLabel(autoUnits())?.label})` : o.label,
        hint: o.id === 'auto' ? `${o.hint} · ${unitLabel(autoUnits())?.hint}` : o.hint,
        icon: (o.id === units ? 'checkmark-circle' : 'ellipse-outline') as IconName,
      })),
    });
    if (i != null) setUnits(UNIT_OPTIONS[i].id);
  };

  const unitsText = units === 'auto' ? `Automatic · ${unitLabel(autoUnits())?.hint}` : `${unitLabel(units)?.label} · ${unitLabel(units)?.hint}`;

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

  const permText =
    perm === 'granted' ? 'Always on, works in the background' : perm === 'foreground-only' ? 'Only while the app is open. Tap to fix' : 'Off. Tap to fix';

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader title="Settings" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}>
        <Pressable onPress={() => router.push('/profile')} style={({ pressed }) => [styles.profile, { backgroundColor: c.card, opacity: pressed ? 0.85 : 1 }]}>
          <Avatar name={profile.display_name} color={profile.avatar_color} size={60} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }} numberOfLines={1}>
              {profile.display_name}
            </Text>
            <Text style={{ color: c.textMuted, fontSize: 14, marginTop: 2 }} numberOfLines={1}>
              {session?.user.email ?? ''}
            </Text>
          </View>
          <View style={[styles.editPill, { backgroundColor: c.primarySoft }]}>
            <Text style={{ color: c.primary, fontWeight: '800', fontSize: 13 }}>Edit</Text>
          </View>
        </Pressable>

        <SectionTitle>Circle</SectionTitle>
        <Card>
          <Pressable onPress={() => router.push('/circle')} style={({ pressed }) => [styles.circleRow, { opacity: pressed ? 0.6 : 1 }]}>
            {circle && <CircleBadge circle={circle} size={40} />}
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{circle?.name ?? 'Circle'}</Text>
              <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }}>
                {members.length} {members.length === 1 ? 'person' : 'people'}
                {circles.length > 1 ? ` · ${circles.length} circles` : ' · invite & manage'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
          </Pressable>
          <Divider />
          <Row icon="notifications" title="Activity" subtitle="Recent alerts & check-ins" onPress={() => router.push('/activity')} />
        </Card>

        <SectionTitle>Location</SectionTitle>
        <Card>
          <ToggleRow
            icon="location"
            title="Share my location"
            subtitle={profile.sharing_paused ? 'Paused for now' : 'Your circle can see you'}
            value={!profile.sharing_paused}
            onChange={toggleSharing}
          />
          <Divider />
<TourTarget id="settings-location">
          <Row
            icon="shield-checkmark"
            iconColor={perm === 'granted' ? c.accent : c.warning}
            title="Location permission"
            subtitle={permText}
            onPress={perm === 'granted' ? undefined : fixPermission}
          />
          </TourTarget>
          {sharing && (
            <>
              <Divider />
              <Row
                icon="pulse"
                iconColor={sharing.ok ? c.accent : c.warning}
                title="Sharing status"
                subtitle={sharing.text}
                onPress={sharing.ok ? undefined : fixSharing}
              />
            </>
          )}
          <Divider />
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
          {unrestricted != null && (
            <>
              <Divider />
              <Row
                icon="battery-charging"
                iconColor={unrestricted ? c.accent : c.warning}
                title="Keep running in background"
                subtitle={unrestricted ? 'Allowed' : 'Tap, then choose Allow'}
                onPress={unrestricted ? undefined : () => askUnrestricted().catch(() => Linking.openSettings())}
              />
            </>
          )}
        </Card>

        <SectionTitle>Map</SectionTitle>
        <Card>
          <Row
            icon="layers"
            title="Map type"
            subtitle={MAP_STYLES.find((s) => s.id === mapStyle)?.label}
            onPress={() => setMapSheet(true)}
          />
          <Divider />
          <Row icon="speedometer" title="Units" subtitle={unitsText} onPress={chooseUnits} />
        </Card>

        <SectionTitle>Notify me about</SectionTitle>
        <Card>
          <Row icon="location" title="Arrivals & departures" subtitle="Choose per person in each place" onPress={() => router.push('/(tabs)/places')} />
          <Divider />
          <ToggleRow icon="battery-dead" title="Low battery" subtitle="When a phone drops below 15%" value={profile.notify_low_battery} onChange={toggle('notify_low_battery')} />
          <Divider />
          <ToggleRow icon="chatbubbles" title="Chat messages" value={profile.notify_chat} onChange={toggle('notify_chat')} />
          <Divider />
          <ToggleRow icon="car" title="Drive started" subtitle="When someone starts driving" value={profile.notify_drives} onChange={toggle('notify_drives')} />
        </Card>

        {!isBaked && (
          <>
            <SectionTitle>Family server</SectionTitle>
            <Card>
              <Row icon="server" title="Connected server" subtitle={serverConfig()?.url.replace('https://', '') ?? 'Not connected'} />
              <Divider />
              <Row
                icon="copy"
                title="Copy setup code"
                subtitle="Family members paste this on first launch"
                onPress={async () => {
                  const code = makeSetupCode();
                  if (!code) return;
                  await Clipboard.setStringAsync(code);
                  ui.toast('Setup code copied');
                }}
              />
              <Divider />
              <Row
                icon="swap-horizontal"
                title="Use a different server"
                onPress={async () => {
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
                }}
              />
            </Card>
          </>
        )}

        <SectionTitle>Help</SectionTitle>
        <Card>
          <Row icon="bug" title="Report a bug" subtitle="Something not working right?" onPress={() => setFeedback('bug')} />
          <Divider />
          <Row icon="bulb" title="Feedback & ideas" subtitle="Suggest a feature or tell us what you think" onPress={() => setFeedback('idea')} />
          <Divider />
          <Row icon="chatbubbles" title="Your reports" subtitle="Replies and fixes for what you’ve sent" onPress={() => router.push('/reports')} />
        </Card>

        <SectionTitle>About</SectionTitle>
        <Card>
          <Row
            icon="cloud-download"
            title="Check for updates"
            subtitle={`Version ${Application.nativeApplicationVersion ?? '1.0.0'} · update ${Updates.updateId ? Updates.updateId.slice(0, 8) : 'built-in'}`}
            onPress={() => checkForNewApk(true)}
          />
          {!!PRIVACY_URL && (
            <>
              <Divider />
              <Row icon="document-text" title="Privacy policy" onPress={() => Linking.openURL(PRIVACY_URL)} />
            </>
          )}
          <Divider />
          <Row icon="log-out" title="Sign out" onPress={doSignOut} />
          <Divider />
          <Row icon="trash" danger title="Delete account" onPress={deleteAccount} />
        </Card>
      </ScrollView>
      <MapTypeSheet visible={mapSheet} onClose={() => setMapSheet(false)} />
      <FeedbackSheet kind={feedback} onClose={() => setFeedback(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 22, marginBottom: 8 },
  editPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12 },
  circleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
});
