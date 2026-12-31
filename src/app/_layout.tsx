// '@/lib/location' must stay the first import: it registers the background
// location task at module load (needed when the OS relaunches the app headlessly).
import { getAndReportNow, getPermissionState, healSharing, offerUnrestricted, refreshSharing, startLiveWatch, takeDiag } from '@/lib/location';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import { router, SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import type { ErrorBoundaryProps } from 'expo-router';
import { installCrashReporter, reportError } from '@/lib/crashReport';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ensureChannels, registerPushToken } from '@/lib/notifications';
import { ServerSetup } from '@/components/ServerSetup';
import { DeviceSwitch } from '@/components/DeviceSwitch';
import { TourHost } from '@/components/Tour';
import { UIHost } from '@/components/UIHost';
import { showWhatsNewIfNeeded } from '@/lib/tour';
import { deliverLocalNotifications } from '@/lib/localAlerts';
import { startAutoUpdates } from '@/lib/updates';
import { ui } from '@/lib/ui';
import { ensureServerConfig, isBaked } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { AuthProvider, useAuth } from '@/state/auth';
import { EventsProvider } from '@/state/events';
import { FamilyProvider, useFamily } from '@/state/family';
import { usePermissionsDone } from '@/state/onboarding';

installCrashReporter();
SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** Shown instead of the app closing if a screen ever throws. The error is reported to us. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    reportError(error, { source: 'boundary' }).catch(() => undefined);
    SplashScreen.hideAsync().catch(() => undefined);
  }, [error]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: '#4F46E5' }}>
      <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', marginBottom: 10 }}>Something went wrong</Text>
      <Text style={{ color: '#E0E7FF', fontSize: 15, textAlign: 'center', lineHeight: 22, marginBottom: 24 }}>
        We&apos;ve been sent the details and will fix it in an automatic update.
      </Text>
      <Text onPress={retry} style={{ color: '#4F46E5', backgroundColor: '#fff', fontWeight: '800', fontSize: 17, paddingHorizontal: 32, paddingVertical: 14, borderRadius: 999, overflow: 'hidden' }}>
        Try again
      </Text>
    </View>
  );
}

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
            <EventsProvider>
              <Gate />
            </EventsProvider>
          </FamilyProvider>
        </AuthProvider>
      )}
      <UIHost />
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
    // what the background service did since last time (helps fix 'location stopped' reports)
    takeDiag().then((lines) => {
      if (lines.length) reportError(new Error(`diag\n${lines.join('\n')}`), { kind: 'location-diag' }).catch(() => undefined);
    });
    if (!profile?.sharing_paused) {
      refreshSharing(true).catch(() => undefined);
      getAndReportNow().catch(() => undefined);
      healSharing().catch(() => undefined);
    }
    deliverLocalNotifications().catch(() => undefined);
    // while open, pick up family alerts promptly even without push
    // app open: fast live location, and tell the family's phones someone is watching
    let stopLive: (() => void) | null = AppState.currentState === 'active' && !profile?.sharing_paused ? startLiveWatch() : null;
    const poll = setInterval(() => deliverLocalNotifications().catch(() => undefined), 20_000);
    const sub = AppState.addEventListener('change', async (s) => {
      stopLive?.();
      stopLive = null;
      if (s !== 'active') return;
      if (!profile?.sharing_paused) stopLive = startLiveWatch();
      deliverLocalNotifications().catch(() => undefined);
      if (profile?.sharing_paused) return;
      if ((await getPermissionState()) !== 'denied') {
        refreshSharing().catch(() => undefined);
        healSharing().catch(() => undefined);
        getAndReportNow().catch(() => undefined);
      }
    });
    return () => {
      stopLive?.();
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
      if (kind === 'chat' && d.private === true && typeof d.user_id === 'string') router.navigate({ pathname: '/(tabs)/chat', params: { with: d.user_id, t: String(Date.now()) } });
      else if (kind === 'chat' || kind === 'checkin') router.navigate('/(tabs)/chat');
      else if (kind === 'support' && d.feedback_id != null) router.push({ pathname: '/report/[id]', params: { id: String(d.feedback_id) } });
      else if (kind === 'event' && typeof d.event_id === 'string') router.push({ pathname: '/event/[id]', params: { id: d.event_id } });
      else if (kind === 'ping') router.push({ pathname: '/(tabs)', params: { checkin: '1' } });
      else if (typeof d.user_id === 'string') router.push({ pathname: '/member/[id]', params: { id: d.user_id } });
      else if (kind === 'place') router.push('/activity');
    };
    Notifications.getLastNotificationResponseAsync().then(open);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);

  // once the app is ready: explain what changed since the last time (one card per update)
  useEffect(() => {
    if (!booting && session && circles.length > 0 && permsDone) {
      const t = setTimeout(async () => {
        await offerUnrestricted(() =>
          ui.confirm({
            title: 'Keep location on?',
            message: 'Tap Allow on the next screen so your family can still see you when the app is closed.',
            confirmLabel: 'Continue',
            cancelLabel: 'Not now',
            icon: 'location',
          }),
        ).catch(() => undefined);
        showWhatsNewIfNeeded(false);
      }, 1500);
      return () => clearTimeout(t);
    }
  }, [booting, session, circles.length, permsDone]);

  if (booting) return <View style={{ flex: 1, backgroundColor: c.primary }} />;

  const signedIn = !!session;
  const onboarded = signedIn && circles.length > 0 && !!permsDone;
  // Where each guarded area sends you when you're not allowed in. Explicit, so the
  // router never falls back to a utility screen (that caused a redirect loop).
  const home = !signedIn ? '/welcome' : onboarded ? '/' : '/onboarding';

  return (
    <>
      <StatusBar style="auto" />
      <Stack
        screenOptions={({ navigation }) => ({
          // opened straight from a notification: there's nothing to go back to, so offer the map
          headerLeft: navigation.canGoBack()
            ? undefined
            : () => (
                <Pressable accessibilityLabel="Home" hitSlop={10} onPress={() => router.replace('/')} style={{ paddingRight: 16 }}>
                  <Ionicons name="home" size={22} color={c.text} />
                </Pressable>
              ),
          headerStyle: { backgroundColor: c.bg },
          headerShadowVisible: false,
          headerTintColor: c.text,
          headerTitleStyle: { color: c.text, fontWeight: '800', fontSize: 18 },
          contentStyle: { backgroundColor: c.bg },
          headerBackButtonDisplayMode: 'minimal',
        })}
      >
        <Stack.Protected guard={!signedIn} redirectTo={home}>
          <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && !onboarded} redirectTo={home}>
          <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={onboarded} redirectTo={home}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="member/[id]" options={{ title: '' }} />
          <Stack.Screen name="history/[id]" options={{ title: '' }} />
          <Stack.Screen name="place/[id]" options={{ title: 'Place' }} />
          <Stack.Screen name="list/[id]" options={{ title: 'List' }} />
          <Stack.Screen name="event/[id]" options={{ title: '' }} />
          <Stack.Screen name="event/edit" options={{ title: 'Event' }} />
          <Stack.Screen name="settings/index" options={{ title: 'Settings' }} />
          <Stack.Screen name="settings/[section]" options={{ title: '' }} />
          <Stack.Screen name="activity" options={{ title: 'Activity' }} />
          <Stack.Screen name="circle" options={{ title: 'Circle' }} />
          <Stack.Screen name="profile" options={{ title: 'Your profile' }} />
          <Stack.Screen name="reports" options={{ title: 'Your reports' }} />
          <Stack.Screen name="report/[id]" options={{ title: 'Report' }} />
        </Stack.Protected>
        <Stack.Screen name="auth-callback" options={{ headerShown: false }} />
        <Stack.Screen name="join" options={{ headerShown: false }} />
        <Stack.Screen name="reset-password" options={{ title: 'New password' }} />
      </Stack>
      {onboarded && <DeviceSwitch />}
      {onboarded && <TourHost />}
    </>
  );
}
