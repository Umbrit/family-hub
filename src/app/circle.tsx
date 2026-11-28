import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { CircleBadge, CreateCircleSheet, JoinCircleSheet } from '@/components/CircleMenu';
import { Avatar, Button, Card, Divider, Row, SectionTitle } from '@/components/ui';
import { inviteMessage, useInvite } from '@/lib/invite';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

export default function CircleScreen() {
  const c = useColors();
  const { session } = useAuth();
  const { circle, circles, members, isAdmin, selectCircle, reload } = useFamily();
  const [renaming, setRenaming] = useState(circle?.name ?? '');
  const [sheet, setSheet] = useState<'create' | 'join' | null>(null);
  const inv = useInvite(circle?.id);

  useEffect(() => setRenaming(circle?.name ?? ''), [circle?.name]);

  if (!circle) return null;

  const invite = () => {
    if (!inv.code) return;
    Haptics.selectionAsync().catch(() => undefined);
    Share.share({ message: inviteMessage(circle.name, inv.code) });
  };

  const copy = async () => {
    if (!inv.code) return;
    await Clipboard.setStringAsync(inv.code);
    ui.toast('Code copied');
  };

  const rename = async () => {
    const name = renaming.trim();
    if (!name || name === circle.name) return;
    const { error } = await supabase.from('circles').update({ name }).eq('id', circle.id);
    if (error) return ui.error('Could not rename', errorMessage(error));
    await reload();
    ui.toast('Circle renamed');
  };

  const newCode = async () => {
    const ok = await ui.confirm({
      title: 'Get a new code?',
      message: 'The current code and invite links will stop working.',
      confirmLabel: 'New code',
      icon: 'refresh',
    });
    if (!ok) return;
    await inv.renew();
    ui.toast('New code ready');
  };

  const memberMenu = async (uid: string, name: string) => {
    const i = await ui.actions({ title: name, options: [{ label: `Remove from ${circle.name}`, icon: 'person-remove', destructive: true }] });
    if (i !== 0) return;
    const ok = await ui.confirm({
      title: `Remove ${name}?`,
      message: 'They will no longer see this circle or share their location with it.',
      confirmLabel: 'Remove',
      destructive: true,
      icon: 'person-remove',
    });
    if (!ok) return;
    const { error } = await supabase.rpc('remove_member', { p_circle: circle.id, p_user: uid });
    if (error) return ui.error('Could not remove', errorMessage(error));
    await reload();
    ui.toast(`${name} removed`);
  };

  const leave = async () => {
    const ok = await ui.confirm({
      title: `Leave ${circle.name}?`,
      message: circles.length === 1 ? 'You’ll need to create or join another circle afterwards.' : 'You can rejoin later with a code.',
      confirmLabel: 'Leave',
      destructive: true,
      icon: 'exit',
    });
    if (!ok) return;
    const { error } = await supabase.rpc('leave_circle', { p_circle: circle.id });
    if (error) return ui.error('Could not leave', errorMessage(error));
    const other = circles.find((x) => x.id !== circle.id);
    if (other) await selectCircle(other.id);
    await reload();
  };

  const digits = (inv.code ?? '······').split('');

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: circle.name }} />

      <View style={[styles.invite, { backgroundColor: c.primary }]}>
        <Text style={styles.inviteLabel}>Family code</Text>
        <Pressable onPress={copy} style={styles.digits} accessibilityLabel="Copy code">
          {digits.map((d, i) => (
            <View key={i} style={[styles.digit, i === 3 && { marginLeft: 12 }]}>
              <Text style={styles.digitText}>{d}</Text>
            </View>
          ))}
        </Pressable>
        <Text style={styles.valid}>
          {inv.expires
            ? `Valid until ${new Date(inv.expires).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}`
            : ' '}
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, alignSelf: 'stretch' }}>
          <Pressable onPress={invite} style={({ pressed }) => [styles.inviteBtn, { backgroundColor: '#fff', opacity: pressed ? 0.85 : 1 }]}>
            <Ionicons name="share-social" size={18} color={c.primary} />
            <Text style={{ color: c.primary, fontWeight: '800', fontSize: 15 }}>Share link</Text>
          </Pressable>
          <Pressable onPress={copy} style={({ pressed }) => [styles.inviteBtn, { backgroundColor: 'rgba(255,255,255,0.16)', opacity: pressed ? 0.85 : 1 }]}>
            <Ionicons name="copy" size={18} color="#fff" />
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 15 }}>Copy code</Text>
          </Pressable>
        </View>
        <Pressable onPress={newCode} hitSlop={8} style={{ marginTop: 12 }}>
          <Text style={{ color: '#E0E7FF', fontWeight: '700', fontSize: 13 }}>Get a new code</Text>
        </Pressable>
      </View>

      <SectionTitle>{`People · ${members.length}`}</SectionTitle>
      <Card>
        {members.map((m, i) => {
          const me = m.id === session?.user.id;
          return (
            <View key={m.id}>
              {i > 0 && <Divider />}
              <View style={styles.member}>
                <Avatar name={m.display_name} color={m.avatar_color} size={42} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
                    {m.display_name}
                    {me ? ' (you)' : ''}
                  </Text>
                  {m.role === 'admin' && <Text style={{ color: c.primary, fontSize: 12, fontWeight: '800', marginTop: 2 }}>ADMIN</Text>}
                </View>
                {isAdmin && !me && (
                  <Pressable
                    onPress={() => memberMenu(m.id, m.display_name)}
                    hitSlop={10}
                    accessibilityLabel={`Options for ${m.display_name}`}
                    style={[styles.more, { backgroundColor: c.input }]}
                  >
                    <Ionicons name="ellipsis-horizontal" size={18} color={c.text} />
                  </Pressable>
                )}
              </View>
            </View>
          );
        })}
      </Card>

      {isAdmin && (
        <>
          <SectionTitle>Circle name</SectionTitle>
          <View style={[styles.renameRow, { backgroundColor: c.card }]}>
            <TextInput
              value={renaming}
              onChangeText={setRenaming}
              onSubmitEditing={rename}
              maxLength={40}
              style={{ flex: 1, color: c.text, fontSize: 16, height: 48 }}
              placeholderTextColor={c.textMuted}
            />
            {renaming.trim() !== circle.name && !!renaming.trim() && (
              <Pressable onPress={rename} style={[styles.save, { backgroundColor: c.primary }]}>
                <Text style={{ color: '#fff', fontWeight: '800' }}>Save</Text>
              </Pressable>
            )}
          </View>
        </>
      )}

      <SectionTitle>Circles</SectionTitle>
      <Card>
        {circles.map((x, i) => (
          <View key={x.id}>
            {i > 0 && <Divider />}
            <Pressable onPress={() => selectCircle(x.id)} style={({ pressed }) => [styles.member, { opacity: pressed ? 0.6 : 1 }]}>
              <CircleBadge circle={x} size={38} />
              <Text style={{ flex: 1, color: c.text, fontSize: 16, fontWeight: '700' }}>{x.name}</Text>
              {x.id === circle.id && <Ionicons name="checkmark-circle" size={22} color={c.primary} />}
            </Pressable>
          </View>
        ))}
        <Divider />
        <Row icon="add-circle" title="Create a new circle" onPress={() => setSheet('create')} />
        <Divider />
        <Row icon="keypad" title="Join with a code" onPress={() => setSheet('join')} />
      </Card>

      <Button title={`Leave ${circle.name}`} variant="ghost" onPress={leave} style={{ marginTop: 8 }} />

      <CreateCircleSheet visible={sheet === 'create'} onClose={() => setSheet(null)} />
      <JoinCircleSheet visible={sheet === 'join'} onClose={() => setSheet(null)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  invite: { borderRadius: 24, padding: 20, alignItems: 'center', marginBottom: 8 },
  inviteLabel: { color: '#E0E7FF', fontSize: 13, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  digits: { flexDirection: 'row', gap: 6, marginTop: 12 },
  digit: { width: 40, height: 52, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  digitText: { color: '#fff', fontSize: 28, fontWeight: '900' },
  valid: { color: '#E0E7FF', fontSize: 13, marginTop: 10, marginBottom: 16 },
  inviteBtn: { flex: 1, height: 48, borderRadius: 14, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  member: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  more: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  renameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 16, paddingLeft: 14, paddingRight: 6, marginBottom: 8 },
  save: { paddingHorizontal: 14, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
