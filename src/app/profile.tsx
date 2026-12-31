import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ProfilePhoto } from '@/components/ProfilePhoto';
import { Button, Field, SectionTitle } from '@/components/ui';
import { errorMessage } from '@/lib/supabase';
import { AVATAR_COLORS } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';

export default function ProfileScreen() {
  const { profile, updateProfile } = useAuth();
  const [name, setName] = useState(profile?.display_name ?? '');
  const [color, setColor] = useState(profile?.avatar_color ?? AVATAR_COLORS[0]);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!name.trim()) return ui.error('Name can’t be empty');
    setBusy(true);
    try {
      await updateProfile({ display_name: name.trim(), avatar_color: color });
      router.back();
      ui.toast('Profile saved');
    } catch (e) {
      ui.error('Could not save', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      <View style={{ alignItems: 'center', marginTop: 12, marginBottom: 28 }}>
        <ProfilePhoto name={name || '?'} color={color} />
      </View>
      <Field label="Name your family sees" value={name} onChangeText={setName} maxLength={40} />
      <SectionTitle>Colour</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 14, marginBottom: 28 }}>
        {AVATAR_COLORS.map((col) => (
          <Pressable
            key={col}
            onPress={() => setColor(col)}
            accessibilityLabel={`Color ${col}`}
            style={{ width: '22%', height: 44, borderRadius: 22, backgroundColor: col, borderWidth: color === col ? 4 : 0, borderColor: '#fff', shadowColor: '#000', shadowOpacity: color === col ? 0.3 : 0, shadowRadius: 4, elevation: color === col ? 4 : 0 }}
          />
        ))}
      </View>
      <Button title="Save" onPress={save} loading={busy} />
    </ScrollView>
  );
}
