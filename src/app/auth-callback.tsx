import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Button } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';

/** Target of email links (confirm sign-up, reset password): familyhub://auth-callback?code=... */
export default function AuthCallback() {
  const c = useColors();
  const { code, next, error_description } = useLocalSearchParams<{ code?: string; next?: string; error_description?: string }>();
  const [err, setErr] = useState<string | null>(error_description ?? null);

  useEffect(() => {
    if (!code) {
      if (!error_description) setErr('This link is invalid or has expired.');
      return;
    }
    supabase.auth.exchangeCodeForSession(code).then(({ error }) => {
      if (error) return setErr(errorMessage(error));
      router.replace(next === 'reset' ? '/reset-password' : '/');
    });
  }, [code, next, error_description]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: c.bg }}>
      {err ? (
        <>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 8 }}>Link didn&apos;t work</Text>
          <Text style={{ color: c.textMuted, textAlign: 'center', marginBottom: 20 }}>{err}</Text>
          <Button title="Back to app" onPress={() => router.replace('/')} />
        </>
      ) : (
        <ActivityIndicator size="large" color={c.primary} />
      )}
    </View>
  );
}
