import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { inviteMessage, joinWithCode } from '@/lib/invite';
import { errorMessage, supabase } from '@/lib/supabase';
import { AVATAR_COLORS, useColors } from '@/lib/theme';
import type { Circle } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useFamily } from '@/state/family';
import { Sheet } from './Sheet';
import { Button, CodeInput, Field, type IconName } from './ui';

export function circleColor(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function CircleBadge({ circle, size = 36 }: { circle: Pick<Circle, 'id' | 'name'>; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: circleColor(circle.id), alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.42 }}>{circle.name.trim()[0]?.toUpperCase() ?? '?'}</Text>
    </View>
  );
}

/** Opens from the circle name on the map: switch, invite, create, join. */
export function CircleMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const c = useColors();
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
    setTimeout(() => setSheet(s), 220);
  };

  return (
    <>
      <Sheet visible={visible} onClose={onClose} title="Your circles">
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
        <View style={styles.actions}>
          <MenuItem icon="person-add" label="Invite" onPress={invite} />
          <MenuItem icon="add" label="New circle" onPress={() => open('create')} />
          <MenuItem icon="keypad" label="Join" onPress={() => open('join')} />
          <MenuItem
            icon="settings-sharp"
            label="Manage"
            onPress={() => {
              onClose();
              router.push('/circle');
            }}
          />
        </View>
      </Sheet>
      <CreateCircleSheet visible={sheet === 'create'} onClose={() => setSheet(null)} />
      <JoinCircleSheet visible={sheet === 'join'} onClose={() => setSheet(null)} />
    </>
  );
}

function MenuItem({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.item, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={[styles.itemIcon, { backgroundColor: c.primarySoft }]}>
        <Ionicons name={icon} size={22} color={c.primary} />
      </View>
      <Text style={{ color: c.text, fontSize: 13, fontWeight: '700' }} numberOfLines={1}>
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, marginBottom: 4, borderRadius: 22 },
  name: { fontSize: 16, fontWeight: '700' },
  actions: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 },
  item: { alignItems: 'center', gap: 6, flex: 1 },
  itemIcon: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
});
