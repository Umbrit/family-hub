import * as Application from 'expo-application';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, Text, View } from 'react-native';
import { Avatar, Card, Divider, Row, SectionTitle, ToggleRow } from '@/components/ui';
import {
  getAndReportNow,
  getPermissionState,
  isBatterySaver,
  setBatterySaver,
  startSharing,
  stopSharing,
  type PermissionState,
} from '@/lib/location';
import { clearServerConfig, errorMessage, isBaked, makeSetupCode, serverConfig, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { checkForNewApk } from '@/lib/updates';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL;

export default function Settings() {
  const c = useColors();
  const { profile, updateProfile, signOut, session } = useAuth();
  const { circle, circles } = useFamily();
  const [perm, setPerm] = useState<PermissionState>('undetermined');
  const [saver, setSaver] = useState(false);

  useEffect(() => {
    getPermissionState().then(setPerm);
    isBatterySaver().then(setSaver);
  }, []);

  if (!profile) return null;

  const toggleSharing = async (on: boolean) => {
    try {
      await updateProfile({ sharing_paused: !on });
      if (on) {
        await startSharing();
        await getAndReportNow();
      } else {
        await stopSharing();
      }
    } catch (e) {
      Alert.alert('Could not update', errorMessage(e));
    }
  };

  const toggle = (field: 'notify_low_battery' | 'notify_chat' | 'notify_drives') => async (v: boolean) => {
    try {
      await updateProfile({ [field]: v });
    } catch (e) {
      Alert.alert('Could not update', errorMessage(e));
    }
  };

  const deleteAccount = () =>
    Alert.alert(
      'Delete your account?',
      'This permanently deletes your account, location history, trips and messages. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete forever',
          style: 'destructive',
          onPress: async () => {
            await stopSharing().catch(() => undefined);
            const { error } = await supabase.rpc('delete_account');
            if (error) return Alert.alert('Could not delete account', errorMessage(error));
            await signOut();
          },
        },
      ],
    );

  const permText =
    perm === 'granted' ? 'Always — working in the background' : perm === 'foreground-only' ? 'Only while using the app — tap to fix' : 'Off — tap to fix';

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Card style={{ paddingVertical: 4 }}>
        <Row
          title={profile.display_name}
          subtitle={session?.user.email ?? ''}
          onPress={() => router.push('/profile')}
          right={<Avatar name={profile.display_name} color={profile.avatar_color} size={40} />}
        />
      </Card>

      <SectionTitle>Circle</SectionTitle>
      <Card>
        <Row icon="people" title={circle?.name ?? 'Circle'} subtitle={`${circles.length} circle${circles.length === 1 ? '' : 's'} · invite, members & more`} onPress={() => router.push('/circle')} />
        <Divider />
        <Row icon="notifications" title="Activity" subtitle="Arrivals, departures, SOS & check-ins" onPress={() => router.push('/activity')} />
      </Card>

      <SectionTitle>Location</SectionTitle>
      <Card>
        <ToggleRow
          icon="location"
          title="Share my location"
          subtitle={profile.sharing_paused ? 'Paused — your family sees "Location sharing paused"' : 'Your circle can see where you are'}
          value={!profile.sharing_paused}
          onChange={toggleSharing}
        />
        <Divider />
        <Row
          icon="shield-checkmark"
          iconColor={perm === 'granted' ? c.accent : c.warning}
          title="Location permission"
          subtitle={permText}
          onPress={perm === 'granted' ? undefined : () => Linking.openSettings()}
        />
        <Divider />
        <ToggleRow
          icon="leaf"
          title="Battery saver"
          subtitle="Less frequent updates. Alerts may be a little slower."
          value={saver}
          onChange={async (v) => {
            setSaver(v);
            await setBatterySaver(v);
          }}
        />
        {Platform.OS === 'android' && (
          <>
            <Divider />
            <Row
              icon="battery-charging"
              title="Keep running in background"
              subtitle={'Set battery usage to "Unrestricted" for reliable alerts'}
              onPress={() => Linking.openSettings()}
            />
          </>
        )}
      </Card>

      <SectionTitle>Notify me about</SectionTitle>
      <Card>
        <Row icon="location" title="Place arrivals & departures" subtitle="Choose per person in each place" onPress={() => router.push('/(tabs)/places')} />
        <Divider />
        <ToggleRow icon="battery-dead" title="Low battery" subtitle="When someone's phone drops below 15%" value={profile.notify_low_battery} onChange={toggle('notify_low_battery')} />
        <Divider />
        <ToggleRow icon="chatbubbles" title="Chat messages" value={profile.notify_chat} onChange={toggle('notify_chat')} />
        <Divider />
        <ToggleRow icon="car" title="Drive started" subtitle="When someone starts driving" value={profile.notify_drives} onChange={toggle('notify_drives')} />
      </Card>

      {!isBaked && (
        <>
          <SectionTitle>Family server</SectionTitle>
          <Card>
            <Row
              icon="server"
              title="Connected server"
              subtitle={serverConfig()?.url.replace('https://', '') ?? 'Not connected'}
            />
            <Divider />
            <Row
              icon="copy"
              title="Copy setup code"
              subtitle="Family members paste this on first launch"
              onPress={async () => {
                const code = makeSetupCode();
                if (!code) return;
                await Clipboard.setStringAsync(code);
                Alert.alert('Copied', 'Send it to your family along with the circle invite code.');
              }}
            />
            <Divider />
            <Row
              icon="swap-horizontal"
              title="Use a different server"
              onPress={() =>
                Alert.alert('Disconnect from this server?', 'You will be signed out. Your data stays on the server.', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Disconnect',
                    style: 'destructive',
                    onPress: async () => {
                      await signOut();
                      await clearServerConfig();
                      Alert.alert('Disconnected', 'Close and reopen Family Hub to connect to another server.');
                    },
                  },
                ])
              }
            />
          </Card>
        </>
      )}

      <SectionTitle>About</SectionTitle>
      <Card>
        <Row
          icon="cloud-download"
          title="Check for updates"
          subtitle={`Version ${Application.nativeApplicationVersion ?? '1.0.0'} · updates install automatically`}
          onPress={() => checkForNewApk(true)}
        />
        <Divider />
        {!!PRIVACY_URL && (
          <>
            <Row icon="document-text" title="Privacy policy" onPress={() => Linking.openURL(PRIVACY_URL)} />
            <Divider />
          </>
        )}
        <Row icon="log-out" title="Sign out" onPress={() => Alert.alert('Sign out?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', onPress: signOut }])} />
        <Divider />
        <Row icon="trash" danger title="Delete account" onPress={deleteAccount} />
      </Card>
      <View style={{ alignItems: 'center', marginTop: 8 }}>
        <Text style={{ color: c.textMuted, fontSize: 12 }}>Family Hub · Free forever, no ads, no selling your data</Text>
      </View>
    </ScrollView>
  );
}
