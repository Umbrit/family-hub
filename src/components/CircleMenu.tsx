import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { inviteMessage, joinWithCode } from '@/lib/invite';
import { errorMessage, supabase } from '@/lib/supabase';
import { AVATAR_COLORS, useColors } from '@/lib/theme';
import type { Circle } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useFamily } from '@/state/family';
import { Dropdown } from './Dropdown';
import { Sheet } from './Sheet';
import { Button, CodeInput, Field, type IconName } from './ui';

export function circleColor(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function CircleBadge({ circle, size = 36 }: { circle: Pick<Circle, 'id' | 'name'>; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: circleColor(circle.id), alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.42 }}>{circle.name.trim()[0]?.toUpperCase() ?? '?'}</Text>
    </View>
  );
}

/** Dropdown under the circle name on the map: switch, invite, create, join. */
export function CircleMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { circles, circle, selectCircle } = useFamily();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [sheet, setSheet] = useState<'create' | 'join' | null>(null);

  useEffect(() => {
    if (!visible || circles.length === 0) return;
    supabase
      .from('circle_members')
      .select('circle_id')
      .in(
        'circle_id',
        circles.map((x) => x.id),
      )
      .then(({ data }) => {
        const n: Record<string, number> = {};
        for (const r of (data ?? []) as { circle_id: string }[]) n[r.circle_id] = (n[r.circle_id] ?? 0) + 1;
        setCounts(n);
      });
  }, [visible, circles]);

  const pick = (id: string) => {
    Haptics.selectionAsync().catch(() => undefined);
    selectCircle(id);
    onClose();
  };

  const invite = async () => {
    onClose();
    if (!circle) return;
    const { data } = await supabase.rpc('get_invite', { p_circle: circle.id });
    const code = (data as { code: string }[] | null)?.[0]?.code;
    if (!code) return ui.error('Could not get an invite code', 'Check your connection and try again.');
    Share.share({ message: inviteMessage(circle.name, code) });
  };

  const open = (s: 'create' | 'join') => {
    onClose();
    setTimeout(() => setSheet(s), 180);
  };

  return (
    <>
      <Dropdown visible={visible} onClose={onClose} position={{ top: insets.top + 62, left: 16 }} width={300}>
        <Text style={[styles.label, { color: c.textMuted }]}>Your circles</Text>
        {circles.map((x) => {
          const active = x.id === circle?.id;
          return (
            <Pressable
              key={x.id}
              onPress={() => pick(x.id)}
              style={({ pressed }) => [styles.row, { backgroundColor: active ? c.primarySoft : pressed ? c.input : 'transparent' }]}
            >
              <CircleBadge circle={x} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>
                  {x.name}
                </Text>
                <Text style={{ color: c.textMuted, fontSize: 13 }}>
                  {counts[x.id] ? `${counts[x.id]} ${counts[x.id] === 1 ? 'person' : 'people'}` : ' '}
                </Text>
              </View>
              {active && <Ionicons name="checkmark-circle" size={22} color={c.primary} />}
            </Pressable>
          );
        })}
        <View style={[styles.sep, { backgroundColor: c.border }]} />
        <MenuItem icon="person-add" label={`Invite to ${circle?.name ?? 'circle'}`} onPress={invite} />
        <MenuItem icon="add-circle" label="Create a new circle" onPress={() => open('create')} />
        <MenuItem icon="keypad" label="Join with a code" onPress={() => open('join')} />
        <MenuItem
          icon="settings-sharp"
          label="Circle settings"
          onPress={() => {
            onClose();
            router.push('/circle');
          }}
        />
        <View style={{ height: 6 }} />
      </Dropdown>
      <CreateCircleSheet visible={sheet === 'create'} onClose={() => setSheet(null)} />
      <JoinCircleSheet visible={sheet === 'join'} onClose={() => setSheet(null)} />
    </>
  );
}

function MenuItem({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.item, { backgroundColor: pressed ? c.input : 'transparent' }]}>
      <Ionicons name={icon} size={20} color={c.primary} style={{ width: 24 }} />
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', flex: 1 }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function CreateCircleSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { selectCircle, reload } = useFamily();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('create_circle', { p_name: name.trim() });
    setBusy(false);
    if (error) return ui.error('Could not create circle', errorMessage(error));
    onClose();
    setName('');
    await selectCircle((data as Circle).id);
    await reload();
    ui.toast(`${(data as Circle).name} created`);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="New circle" subtitle="For grandparents, a carpool, close friends…">
      <Field value={name} onChangeText={setName} placeholder="Circle name" maxLength={40} autoFocus onSubmitEditing={create} />
      <Button title="Create circle" onPress={create} loading={busy} disabled={!name.trim()} />
    </Sheet>
  );
}

export function JoinCircleSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const c = useColors();
  const { selectCircle, reload } = useFamily();
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const join = async (value = code) => {
    setBusy(true);
    setErr(null);
    const res = await joinWithCode(value);
    setBusy(false);
    if (!res.circle) return setErr(res.error ?? 'That code didn’t work.');
    onClose();
    setCode('');
    await selectCircle(res.circle.id);
    await reload();
    ui.toast(`You joined ${res.circle.name} 🎉`);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Join a circle" subtitle="Enter the 6-digit code someone in the circle sent you.">
      <CodeInput value={code} onChange={(v) => (setCode(v), setErr(null))} onComplete={join} autoFocus />
      {!!err && <Text style={{ color: c.danger, textAlign: 'center', marginTop: 6, fontWeight: '600' }}>{err}</Text>}
      <Button title="Join" onPress={() => join()} loading={busy} disabled={code.length !== 6} style={{ marginTop: 16 }} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 8, paddingHorizontal: 8, paddingVertical: 8, borderRadius: 14 },
  name: { fontSize: 16, fontWeight: '700' },
  sep: { height: StyleSheet.hairlineWidth, marginVertical: 6, marginHorizontal: 16 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 8, paddingHorizontal: 10, height: 44, borderRadius: 12 },
});
