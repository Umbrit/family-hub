// '@/lib/location' must stay the first import: it registers the background
// location task at module load (needed when the OS relaunches the app headlessly).
import { getAndReportNow, getPermissionState, startSharing } from '@/lib/location';
import * as Notifications from 'expo-notifications';
import { router, SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ensureChannels, registerPushToken } from '@/lib/notifications';
import { ServerSetup } from '@/components/ServerSetup';
import { deliverLocalNotifications } from '@/lib/localAlerts';
import { startAutoUpdates } from '@/lib/updates';
import { ensureServerConfig, isBaked } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { AuthProvider, useAuth } from '@/state/auth';
import { FamilyProvider, useFamily } from '@/state/family';
import { usePermissionsDone } from '@/state/onboarding';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const c = useColors();
  const [server, setServer] = useState<boolean | null>(isBaked ? true : null);
  // bumping this remounts everything with the freshly configured client
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    if (!isBaked) ensureServerConfig().then(setServer);
    return startAutoUpdates();
  }, []);
  useEffect(() => {
    if (server === false) SplashScreen.hideAsync().catch(() => undefined);
  }, [server]);

  return (
    <SafeAreaProvider>
      {server === null ? (
        <View style={{ flex: 1, backgroundColor: c.primary }} />
      ) : !server ? (
        <ServerSetup
          onDone={() => {
            setEpoch((e) => e + 1);
            setServer(true);
          }}
        />
      ) : (
        <AuthProvider key={epoch}>
          <FamilyProvider>
            <Gate />
          </FamilyProvider>
        </AuthProvider>
      )}
    </SafeAreaProvider>
  );
}

function Gate() {
  const c = useColors();
  const { session, profile, loading } = useAuth();
  const { ready, circles } = useFamily();
  const permsDone = usePermissionsDone();

  const booting = loading || (session && (!ready || permsDone === null));
  useEffect(() => {
    if (!booting) SplashScreen.hideAsync().catch(() => undefined);
  }, [booting]);

  // keep sharing running + register for push whenever signed in
  useEffect(() => {
    if (!session || !permsDone) return;
    ensureChannels();
    registerPushToken(session.user.id);
    if (!profile?.sharing_paused) {
      startSharing().catch(() => undefined);
      getAndReportNow().catch(() => undefined);
    }
    deliverLocalNotifications().catch(() => undefined);
    // while open, pick up family alerts promptly even without push
    const poll = setInterval(() => deliverLocalNotifications().catch(() => undefined), 20_000);
    const sub = AppState.addEventListener('change', async (s) => {
      if (s !== 'active') return;
      deliverLocalNotifications().catch(() => undefined);
      if (profile?.sharing_paused) return;
      if ((await getPermissionState()) !== 'denied') {
        startSharing().catch(() => undefined);
        getAndReportNow().catch(() => undefined);
      }
    });
    return () => {
      clearInterval(poll);
      sub.remove();
    };
  }, [session, permsDone, profile?.sharing_paused]);

  // notification taps
  useEffect(() => {
    const open = (resp: Notifications.NotificationResponse | null) => {
      const d = (resp?.notification.request.content.data ?? {}) as Record<string, unknown>;
      const kind = d.kind as string | undefined;
      if (!kind) return;
      if (kind === 'chat' || kind === 'checkin') router.push('/(tabs)/chat');
      else if (kind === 'ping') router.push({ pathname: '/(tabs)', params: { checkin: '1' } });
      else if (typeof d.user_id === 'string') router.push({ pathname: '/member/[id]', params: { id: d.user_id } });
      else if (kind === 'place') router.push('/activity');
    };
    Notifications.getLastNotificationResponseAsync().then(open);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);

  if (booting) return <View style={{ flex: 1, backgroundColor: c.primary }} />;

  const signedIn = !!session;
  const onboarded = signedIn && circles.length > 0 && !!permsDone;

  return (
    <>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.card },
          headerTintColor: c.primary,
          headerTitleStyle: { color: c.text, fontWeight: '700' },
          contentStyle: { backgroundColor: c.bg },
          headerBackButtonDisplayMode: 'minimal',
        }}
      >
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && !onboarded}>
          <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={onboarded}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="member/[id]" options={{ title: '' }} />
          <Stack.Screen name="place/[id]" options={{ title: 'Place' }} />
          <Stack.Screen name="list/[id]" options={{ title: 'List' }} />
          <Stack.Screen name="activity" options={{ title: 'Activity' }} />
          <Stack.Screen name="circle" options={{ title: 'Circle' }} />
          <Stack.Screen name="profile" options={{ title: 'Your profile' }} />
        </Stack.Protected>
        <Stack.Screen name="auth-callback" options={{ headerShown: false }} />
        <Stack.Screen name="join" options={{ headerShown: false }} />
        <Stack.Screen name="reset-password" options={{ title: 'New password' }} />
      </Stack>
    </>
  );
}
