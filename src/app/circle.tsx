import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Alert, ScrollView, Share, Text, View } from 'react-native';
import { Avatar, Button, Card, Divider, Field, Row, SectionTitle } from '@/components/ui';
import { errorMessage, isBaked, makeSetupCode, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { Circle } from '@/lib/types';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

export default function CircleScreen() {
  const c = useColors();
  const { session } = useAuth();
  const { circle, circles, members, isAdmin, selectCircle, reload } = useFamily();
  const [newName, setNewName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [renaming, setRenaming] = useState(circle?.name ?? '');
  const [busy, setBusy] = useState<string | null>(null);

  if (!circle) return null;

  const invite = () => {
    Haptics.selectionAsync().catch(() => undefined);
    const setup = isBaked ? null : makeSetupCode();
    Share.share({
      message: [
        `Join our family circle "${circle.name}" on Family Hub!`,
        '',
        '1. Install the Family Hub app.',
        setup ? '2. Copy this whole message, open the app and tap "Paste setup code".' : null,
        `${setup ? '3' : '2'}. Create your account, choose "Join with a code" and enter: ${circle.invite_code}`,
        setup ? '' : null,
        setup ? `Setup code: ${setup}` : null,
      ]
        .filter((l) => l !== null)
        .join('\n'),
    });
  };

  const rename = async () => {
    if (!renaming.trim() || renaming.trim() === circle.name) return;
    const { error } = await supabase.from('circles').update({ name: renaming.trim() }).eq('id', circle.id);
    if (error) return Alert.alert('Could not rename', errorMessage(error));
    reload();
  };

  const newCode = async () => {
    const { error } = await supabase.rpc('regenerate_invite_code', { p_circle: circle.id });
    if (error) return Alert.alert('Could not change code', errorMessage(error));
    reload();
  };

  const remove = (uid: string, name: string) =>
    Alert.alert(`Remove ${name}?`, 'They will no longer see this circle or share location with it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.rpc('remove_member', { p_circle: circle.id, p_user: uid });
          if (error) Alert.alert('Could not remove', errorMessage(error));
          reload();
        },
      },
    ]);

  const leave = () =>
    Alert.alert(`Leave ${circle.name}?`, circles.length === 1 ? 'You will need to create or join another circle.' : undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.rpc('leave_circle', { p_circle: circle.id });
          if (error) return Alert.alert('Could not leave', errorMessage(error));
          const other = circles.find((x) => x.id !== circle.id);
          if (other) await selectCircle(other.id);
          reload();
        },
      },
    ]);

  const create = async () => {
    if (!newName.trim()) return;
    setBusy('create');
    const { data, error } = await supabase.rpc('create_circle', { p_name: newName.trim() });
    setBusy(null);
    if (error) return Alert.alert('Could not create', errorMessage(error));
    setNewName('');
    await selectCircle((data as Circle).id);
    reload();
  };

  const join = async () => {
    if (joinCode.trim().length < 6) return;
    setBusy('join');
    const { data, error } = await supabase.rpc('join_circle', { p_code: joinCode.trim() });
    setBusy(null);
    if (error) return Alert.alert('Could not join', errorMessage(error));
    setJoinCode('');
    await selectCircle((data as Circle).id);
    reload();
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Card style={{ alignItems: 'center', paddingVertical: 20 }}>
        <Text style={{ color: c.textMuted, fontWeight: '600' }}>Invite code for {circle.name}</Text>
        <Text selectable style={{ color: c.primary, fontSize: 40, fontWeight: '900', letterSpacing: 8, marginVertical: 8 }}>
          {circle.invite_code}
        </Text>
        <Button title="Share invite" icon="share-social" onPress={invite} style={{ alignSelf: 'stretch' }} />
        {isAdmin && <Button title="Get a new code" variant="ghost" onPress={newCode} style={{ alignSelf: 'stretch', marginTop: 4 }} />}
      </Card>

      <SectionTitle>Members · {members.length}</SectionTitle>
      <Card>
        {members.map((m, i) => (
          <View key={m.id}>
            {i > 0 && <Divider />}
            <Row
              title={m.display_name + (m.id === session?.user.id ? ' (you)' : '')}
              subtitle={m.role === 'admin' ? 'Admin' : 'Member'}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {isAdmin && m.id !== session?.user.id && (
                    <Text onPress={() => remove(m.id, m.display_name)} style={{ color: c.danger, fontWeight: '600' }}>
                      Remove
                    </Text>
                  )}
                  <Avatar name={m.display_name} color={m.avatar_color} size={36} />
                </View>
              }
            />
          </View>
        ))}
      </Card>

      {isAdmin && (
        <>
          <SectionTitle>Circle name</SectionTitle>
          <Field value={renaming} onChangeText={setRenaming} onEndEditing={rename} onSubmitEditing={rename} maxLength={40} />
        </>
      )}

      {circles.length > 1 && (
        <>
          <SectionTitle>Your circles</SectionTitle>
          <Card>
            {circles.map((x, i) => (
              <View key={x.id}>
                {i > 0 && <Divider />}
                <Row icon={x.id === circle.id ? 'radio-button-on' : 'radio-button-off'} title={x.name} onPress={() => selectCircle(x.id)} />
              </View>
            ))}
          </Card>
        </>
      )}

      <SectionTitle>Create another circle</SectionTitle>
      <Field value={newName} onChangeText={setNewName} placeholder="e.g. Grandparents, Soccer carpool" maxLength={40} />
      <Button title="Create circle" variant="secondary" onPress={create} loading={busy === 'create'} />

      <SectionTitle>Join a circle</SectionTitle>
      <Field
        value={joinCode}
        onChangeText={(t) => setJoinCode(t.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
        placeholder="6-character code"
        maxLength={6}
        autoCapitalize="characters"
        autoCorrect={false}
      />
      <Button title="Join circle" variant="secondary" onPress={join} loading={busy === 'join'} />

      <Button title={`Leave ${circle.name}`} variant="ghost" onPress={leave} style={{ marginTop: 24 }} />
    </ScrollView>
  );
}
