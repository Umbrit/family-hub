import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { Button, Field } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';

export default function Forgot() {
  const c = useColors();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!email.trim()) return;
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: Linking.createURL('/auth-callback', { queryParams: { next: 'reset' } }),
    });
    setBusy(false);
    if (error) return ui.error('Could not send email', errorMessage(error));
    ui.notice('Email sent', 'Open the link in the email on this phone to choose a new password.', 'mail');
    router.back();
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 24 }} keyboardShouldPersistTaps="handled">
      <Text style={{ fontSize: 28, fontWeight: '800', color: c.text, marginBottom: 6 }}>Reset password</Text>
      <Text style={{ fontSize: 16, color: c.textMuted, marginBottom: 28 }}>We&apos;ll email you a link to set a new one.</Text>
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Button title="Send reset link" onPress={submit} loading={busy} />
    </ScrollView>
  );
}
