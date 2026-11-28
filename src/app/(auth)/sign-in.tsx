import { Link } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { Button, Field } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';

export default function SignIn() {
  const c = useColors();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!email.trim() || !password) return ui.error('Enter your email and password');
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) ui.error('Could not sign in', errorMessage(error));
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 24 }} keyboardShouldPersistTaps="handled">
        <Text style={{ fontSize: 30, fontWeight: '800', color: c.text, marginBottom: 6 }}>Welcome back</Text>
        <Text style={{ fontSize: 16, color: c.textMuted, marginBottom: 28 }}>Sign in to see your family.</Text>
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={submit} />
        <Button title="Sign in" onPress={submit} loading={busy} style={{ marginTop: 8 }} />
        <Link href="/(auth)/forgot" style={{ color: c.primary, textAlign: 'center', marginTop: 20, fontWeight: '600', fontSize: 15 }}>
          Forgot password?
        </Link>
        <Link href="/(auth)/sign-up" replace style={{ color: c.textMuted, textAlign: 'center', marginTop: 16, fontSize: 15 }}>
          New here? <Text style={{ color: c.primary, fontWeight: '700' }}>Create an account</Text>
        </Link>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
