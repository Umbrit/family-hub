import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { joinWithCode, setPendingCode } from '@/lib/invite';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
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
      if (!session) {
        if (code) await setPendingCode(code); // used right after sign-up
        return router.replace('/welcome');
      }
      if (!code) return router.replace(circles.length ? '/' : '/onboarding');
      if (circles.length === 0) {
        await setPendingCode(code);
        return router.replace('/onboarding');
      }
      const res = await joinWithCode(code);
      if (res.circle) {
        await selectCircle(res.circle.id);
        await reload();
        ui.toast(`You joined ${res.circle.name} 🎉`);
      } else {
        ui.error('Could not join', res.error);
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
