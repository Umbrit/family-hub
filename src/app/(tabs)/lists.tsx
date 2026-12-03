import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Sheet } from '@/components/Sheet';
import { Button, Empty, PillButton, ScreenHeader } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { List } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';
import { liveChannel } from '@/lib/realtime';

const EMOJIS = ['🛒', '✅', '🏠', '🎁', '🧳', '🍽️', '📚', '🧹', '💊', '🎉', '🐶', '⚽️'];

type ListWithCounts = List & { total: number; open: number };

export default function Lists() {
  const c = useColors();
  const { session } = useAuth();
  const { circle } = useFamily();
  const [lists, setLists] = useState<ListWithCounts[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [emoji, setEmoji] = useState('🛒');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!circle) return;
    const { data } = await supabase.from('lists').select('*, list_items(done)').eq('circle_id', circle.id).order('created_at');
    setLists(
      ((data ?? []) as (List & { list_items: { done: boolean }[] })[]).map(({ list_items, ...l }) => ({
        ...l,
        total: list_items.length,
        open: list_items.filter((i) => !i.done).length,
      })),
    );
    setLoaded(true);
  }, [circle]);

  useEffect(() => {
    load();
    if (!circle) return;
    const ch = liveChannel(`lists-${circle.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lists', filter: `circle_id=eq.${circle.id}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_items' }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [circle, load]);

  const create = async () => {
    if (!title.trim() || !circle || !session) return;
    setBusy(true);
    const { data, error } = await supabase
      .from('lists')
      .insert({ circle_id: circle.id, title: title.trim(), emoji, created_by: session.user.id })
      .select()
      .single();
    setBusy(false);
    if (error) return ui.error('Could not create list', errorMessage(error));
    setCreating(false);
    setTitle('');
    load();
    router.push({ pathname: '/list/[id]', params: { id: data.id } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title="Lists"
        subtitle="Shared with everyone in your circle"
        right={lists.length ? <PillButton icon="add" label="New" tone="solid" onPress={() => setCreating(true)} /> : undefined}
      />
      <FlatList
        data={lists}
        keyExtractor={(l) => l.id}
        numColumns={2}
        columnWrapperStyle={{ gap: 12 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 12, flexGrow: 1 }}
        ListEmptyComponent={
          loaded ? (
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Empty
                icon="checkbox"
                title="Shared lists"
                body="Groceries, chores, packing lists… everyone can add and tick things off in real time."
                action={<Button title="New list" icon="add" onPress={() => setCreating(true)} />}
              />
            </View>
          ) : undefined
        }
        renderItem={({ item: l }) => {
          const done = l.total - l.open;
          const pct = l.total ? done / l.total : 0;
          return (
            <Pressable
              onPress={() => router.push({ pathname: '/list/[id]', params: { id: l.id } })}
              style={({ pressed }) => [styles.card, { backgroundColor: c.card, opacity: pressed ? 0.85 : 1 }]}
            >
              <View style={[styles.emoji, { backgroundColor: c.input }]}>
                <Text style={{ fontSize: 24 }}>{l.emoji}</Text>
              </View>
              <Text style={[styles.title, { color: c.text }]} numberOfLines={2}>
                {l.title}
              </Text>
              <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }}>
                {l.total === 0 ? 'Empty' : l.open === 0 ? 'All done 🎉' : `${l.open} left of ${l.total}`}
              </Text>
              <View style={[styles.track, { backgroundColor: c.input }]}>
                <View style={[styles.fill, { width: `${Math.round(pct * 100)}%`, backgroundColor: pct === 1 ? c.accent : c.primary }]} />
              </View>
            </Pressable>
          );
        }}
      />

      <Sheet visible={creating} onClose={() => setCreating(false)} title="New list">
        <View style={styles.emojis}>
          {EMOJIS.map((e) => (
            <Pressable
              key={e}
              onPress={() => setEmoji(e)}
              style={[styles.emojiBtn, { backgroundColor: emoji === e ? c.primarySoft : c.input, borderColor: emoji === e ? c.primary : 'transparent' }]}
            >
              <Text style={{ fontSize: 22 }}>{e}</Text>
            </Pressable>
          ))}
        </View>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="List name, e.g. Groceries"
          placeholderTextColor={c.textMuted}
          autoFocus
          maxLength={60}
          onSubmitEditing={create}
          style={[styles.input, { backgroundColor: c.input, color: c.text }]}
        />
        <Button title="Create list" onPress={create} loading={busy} disabled={!title.trim()} />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, borderRadius: 20, padding: 14, minHeight: 150, maxWidth: '48.5%' },
  emoji: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  title: { fontSize: 16, fontWeight: '800' },
  track: { height: 6, borderRadius: 3, marginTop: 'auto', overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  emojis: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  emojiBtn: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  input: { height: 52, borderRadius: 14, paddingHorizontal: 14, fontSize: 16, marginBottom: 14 },
});
