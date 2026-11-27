import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, Alert, View } from 'react-native';
import { joinWithCode, setPendingCode } from '@/lib/invite';
import { useColors } from '@/lib/theme';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

/** Opened by invite links: familyhub://join?c=123456 */
export default function JoinLink() {
  const c = useColors();
  const { c: code } = useLocalSearchParams<{ c?: string }>();
  const { session } = useAuth();
  const { circles, reload, selectCircle } = useFamily();

  useEffect(() => {
    (async () => {
      if (!code) return router.replace('/');
      if (!session || circles.length === 0) {
        // not set up yet: onboarding picks the code up after sign-up
        await setPendingCode(code);
        return router.replace('/');
      }
      const res = await joinWithCode(code);
      if (res.circle) {
        await selectCircle(res.circle.id);
        await reload();
        Alert.alert('Joined!', `You're now in ${res.circle.name}.`);
      } else {
        Alert.alert('Could not join', res.error);
      }
      router.replace('/');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}>
      <ActivityIndicator size="large" color={c.primary} />
    </View>
  );
}
