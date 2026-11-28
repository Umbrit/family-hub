import * as Linking from 'expo-linking';
import { Link, router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { Button, Field } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';

export default function SignUp() {
  const c = useColors();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) return ui.error('What should your family call you?');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return ui.error('Enter a valid email address');
    if (password.length < 8) return ui.error('Password must be at least 8 characters');
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { display_name: name.trim() },
        emailRedirectTo: Linking.createURL('/auth-callback'),
      },
    });
    setBusy(false);
    if (error) return ui.error('Could not create account', errorMessage(error));
    if (!data.session) {
      ui.notice('Check your email', `We sent a confirmation link to ${email.trim()}. Open it on this phone to finish.`, 'mail');
      router.replace('/(auth)/sign-in');
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 24 }} keyboardShouldPersistTaps="handled">
        <Text style={{ fontSize: 30, fontWeight: '800', color: c.text, marginBottom: 6 }}>Create account</Text>
        <Text style={{ fontSize: 16, color: c.textMuted, marginBottom: 28 }}>Free forever. No credit card, no limits.</Text>
        <Field label="Your name" value={name} onChangeText={setName} placeholder="e.g. Mom, Sam, Grandpa Joe" autoComplete="name" textContentType="name" maxLength={40} />
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry placeholder="At least 8 characters" autoComplete="new-password" textContentType="newPassword" onSubmitEditing={submit} />
        <Button title="Create account" onPress={submit} loading={busy} style={{ marginTop: 8 }} />
        <Text style={{ color: c.textMuted, fontSize: 12, textAlign: 'center', marginTop: 16, lineHeight: 18 }}>
          Your location is only ever shared with the family circles you join.
        </Text>
        <Link href="/(auth)/sign-in" replace style={{ color: c.textMuted, textAlign: 'center', marginTop: 16, fontSize: 15 }}>
          Already have an account? <Text style={{ color: c.primary, fontWeight: '700' }}>Sign in</Text>
        </Link>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
