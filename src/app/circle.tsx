import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Alert, ScrollView, Share, Text, View } from 'react-native';
import { Avatar, Button, Card, Divider, Field, Row, SectionTitle } from '@/components/ui';
import { cleanCode, inviteMessage, joinWithCode, prettyCode, useInvite } from '@/lib/invite';
import { errorMessage, supabase } from '@/lib/supabase';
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
  const inv = useInvite(circle?.id);

  if (!circle) return null;

  const invite = () => {
    if (!inv.code) return;
    Haptics.selectionAsync().catch(() => undefined);
    Share.share({ message: inviteMessage(circle.name, inv.code) });
  };

  const rename = async () => {
    if (!renaming.trim() || renaming.trim() === circle.name) return;
    const { error } = await supabase.from('circles').update({ name: renaming.trim() }).eq('id', circle.id);
    if (error) return Alert.alert('Could not rename', errorMessage(error));
    reload();
  };

  const newCode = () =>
    Alert.alert('Get a new code?', 'The old code and invite links will stop working.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'New code', onPress: () => inv.renew() },
    ]);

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
    setBusy('join');
    const res = await joinWithCode(joinCode);
    setBusy(null);
    if (!res.circle) return Alert.alert('Could not join', res.error);
    setJoinCode('');
    await selectCircle(res.circle.id);
    reload();
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Card style={{ alignItems: 'center', paddingVertical: 20 }}>
        <Text style={{ color: c.textMuted, fontWeight: '600' }}>Family code for {circle.name}</Text>
        <Text selectable style={{ color: c.primary, fontSize: 44, fontWeight: '900', letterSpacing: 6, marginVertical: 8 }}>
          {inv.code ? prettyCode(inv.code) : '··· ···'}
        </Text>
        {!!inv.expires && (
          <Text style={{ color: c.textMuted, fontSize: 13, marginBottom: 12 }}>
            Valid until {new Date(inv.expires).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}
          </Text>
        )}
        <Button title="Share invite link" icon="share-social" onPress={invite} disabled={!inv.code} style={{ alignSelf: 'stretch' }} />
        <Button title="Get a new code" variant="ghost" onPress={newCode} style={{ alignSelf: 'stretch', marginTop: 4 }} />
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
        onChangeText={(t) => setJoinCode(cleanCode(t))}
        placeholder="6-digit code"
        keyboardType="number-pad"
        maxLength={6}
        autoCorrect={false}
      />
      <Button title="Join circle" variant="secondary" onPress={join} loading={busy === 'join'} />

      <Button title={`Leave ${circle.name}`} variant="ghost" onPress={leave} style={{ marginTop: 24 }} />
    </ScrollView>
  );
}
