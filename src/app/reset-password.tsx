import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, Text } from 'react-native';
import { Button, Field } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';

export default function ResetPassword() {
  const c = useColors();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (pw.length < 8) return Alert.alert('Password must be at least 8 characters');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return Alert.alert('Could not update password', errorMessage(error));
    Alert.alert('Password updated');
    router.replace('/');
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 24 }} keyboardShouldPersistTaps="handled">
      <Text style={{ fontSize: 16, color: c.textMuted, marginBottom: 20 }}>Choose a new password for your account.</Text>
      <Field label="New password" value={pw} onChangeText={setPw} secureTextEntry autoComplete="new-password" />
      <Button title="Save password" onPress={save} loading={busy} />
    </ScrollView>
  );
}
