import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Card, Empty } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { List } from '@/lib/types';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

const EMOJIS = ['🛒', '✅', '🏠', '🎁', '🧳', '🍽️', '📚', '🧹', '💊', '🎉'];

type ListWithCounts = List & { total: number; open: number };

export default function Lists() {
  const c = useColors();
  const { session } = useAuth();
  const { circle } = useFamily();
  const [lists, setLists] = useState<ListWithCounts[]>([]);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [emoji, setEmoji] = useState('🛒');

  const load = useCallback(async () => {
    if (!circle) return;
    const { data } = await supabase
      .from('lists')
      .select('*, list_items(done)')
      .eq('circle_id', circle.id)
      .order('created_at');
    setLists(
      ((data ?? []) as (List & { list_items: { done: boolean }[] })[]).map(({ list_items, ...l }) => ({
        ...l,
        total: list_items.length,
        open: list_items.filter((i) => !i.done).length,
      })),
    );
  }, [circle]);

  useEffect(() => {
    load();
    if (!circle) return;
    const ch = supabase
      .channel(`lists-${circle.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lists', filter: `circle_id=eq.${circle.id}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_items' }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [circle, load]);

  const create = async () => {
    if (!title.trim() || !circle || !session) return;
    const { data, error } = await supabase
      .from('lists')
      .insert({ circle_id: circle.id, title: title.trim(), emoji, created_by: session.user.id })
      .select()
      .single();
    if (error) return Alert.alert('Could not create list', errorMessage(error));
    setCreating(false);
    setTitle('');
    load();
    router.push({ pathname: '/list/[id]', params: { id: data.id } });
  };

  return (
    <>
      <FlatList
        data={lists}
        keyExtractor={(l) => l.id}
        contentContainerStyle={{ padding: 16, flexGrow: 1 }}
        ListEmptyComponent={
          <Empty
            icon="checkbox"
            title="Shared lists"
            body="Groceries, chores, packing lists — everyone in the circle can add and tick things off in real time."
            action={<Button title="New list" icon="add" onPress={() => setCreating(true)} />}
          />
        }
        renderItem={({ item: l }) => (
          <Pressable onPress={() => router.push({ pathname: '/list/[id]', params: { id: l.id } })}>
            <Card style={{ paddingVertical: 16, marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <Text style={{ fontSize: 28 }}>{l.emoji}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>{l.title}</Text>
                  <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }}>
                    {l.total === 0 ? 'Empty' : l.open === 0 ? 'All done 🎉' : `${l.open} to do · ${l.total - l.open} done`}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
              </View>
            </Card>
          </Pressable>
        )}
        ListFooterComponent={lists.length > 0 ? <Button title="New list" icon="add" variant="secondary" onPress={() => setCreating(true)} /> : undefined}
      />
      <Modal visible={creating} transparent animationType="slide" onRequestClose={() => setCreating(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={() => setCreating(false)} />
        <View style={[styles.sheet, { backgroundColor: c.card }]}>
          <Text style={{ fontSize: 20, fontWeight: '800', color: c.text, marginBottom: 14 }}>New list</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
            {EMOJIS.map((e) => (
              <Pressable key={e} onPress={() => setEmoji(e)} style={[styles.emoji, { backgroundColor: emoji === e ? c.primarySoft : c.input, borderColor: emoji === e ? c.primary : 'transparent' }]}>
                <Text style={{ fontSize: 22 }}>{e}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="List name — e.g. Groceries"
            placeholderTextColor={c.textMuted}
            autoFocus
            maxLength={60}
            onSubmitEditing={create}
            style={[styles.input, { backgroundColor: c.input, color: c.text }]}
          />
          <Button title="Create" onPress={create} />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  sheet: { padding: 20, paddingBottom: 36, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  emoji: { width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  input: { height: 50, borderRadius: 12, paddingHorizontal: 14, fontSize: 16, marginBottom: 14 },
});
