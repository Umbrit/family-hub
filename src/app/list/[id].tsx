import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Empty } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { List, ListItem } from '@/lib/types';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

export default function ListDetail() {
  const c = useColors();
  const headerHeight = useHeaderHeight();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const { memberById } = useFamily();
  const [list, setList] = useState<List | null>(null);
  const [items, setItems] = useState<ListItem[]>([]);
  const [text, setText] = useState('');

  const load = useCallback(async () => {
    const [{ data: l }, { data: it }] = await Promise.all([
      supabase.from('lists').select('*').eq('id', id).maybeSingle(),
      supabase.from('list_items').select('*').eq('list_id', id).order('created_at'),
    ]);
    setList(l as List | null);
    setItems((it ?? []) as ListItem[]);
  }, [id]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`list-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_items', filter: `list_id=eq.${id}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [id, load]);

  const add = async () => {
    const t = text.trim();
    if (!t || !session) return;
    setText('');
    const { data, error } = await supabase.from('list_items').insert({ list_id: id, text: t, created_by: session.user.id }).select().single();
    if (error) {
      setText(t);
      return Alert.alert('Could not add', errorMessage(error));
    }
    setItems((prev) => (prev.some((x) => x.id === data.id) ? prev : [...prev, data as ListItem]));
  };

  const toggle = async (item: ListItem) => {
    Haptics.selectionAsync().catch(() => undefined);
    const done = !item.done;
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, done, done_by: done ? session?.user.id ?? null : null } : i)));
    const { error } = await supabase.from('list_items').update({ done, done_by: done ? session?.user.id : null }).eq('id', item.id);
    if (error) load();
  };

  const remove = async (item: ListItem) => {
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    await supabase.from('list_items').delete().eq('id', item.id);
  };

  const clearDone = async () => {
    const done = items.filter((i) => i.done).map((i) => i.id);
    if (!done.length) return;
    setItems((prev) => prev.filter((i) => !i.done));
    await supabase.from('list_items').delete().in('id', done);
  };

  const deleteList = () =>
    Alert.alert('Delete list?', 'This removes it for everyone in the circle.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await supabase.from('lists').delete().eq('id', id);
          router.back();
        },
      },
    ]);

  const menu = () =>
    Alert.alert(list?.title ?? 'List', undefined, [
      { text: 'Clear completed', onPress: clearDone },
      { text: 'Delete list', style: 'destructive', onPress: deleteList },
      { text: 'Cancel', style: 'cancel' },
    ]);

  const sorted = [...items.filter((i) => !i.done), ...items.filter((i) => i.done)];

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <Stack.Screen
        options={{
          title: list ? `${list.emoji} ${list.title}` : 'List',
          headerRight: () => (
            <Pressable onPress={menu} hitSlop={10}>
              <Ionicons name="ellipsis-horizontal-circle" size={26} color={c.primary} />
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={sorted}
        keyExtractor={(i) => i.id}
        contentContainerStyle={{ padding: 16, flexGrow: 1 }}
        ListEmptyComponent={<Empty icon="add-circle" title="Nothing here yet" body="Add the first item below." />}
        renderItem={({ item }) => {
          const who = item.done ? memberById(item.done_by) : memberById(item.created_by);
          return (
            <Pressable
              onPress={() => toggle(item)}
              onLongPress={() => Alert.alert('Delete item?', item.text, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => remove(item) }])}
              style={[styles.item, { backgroundColor: c.card, borderColor: c.border }]}
            >
              <Ionicons name={item.done ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={item.done ? c.accent : c.textMuted} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ fontSize: 16, color: item.done ? c.textMuted : c.text, textDecorationLine: item.done ? 'line-through' : 'none' }}>
                  {item.text}
                </Text>
                {who && (
                  <Text style={{ fontSize: 12, color: c.textMuted, marginTop: 2 }}>
                    {item.done ? `Done by ${who.display_name}` : `Added by ${who.display_name}`}
                  </Text>
                )}
              </View>
            </Pressable>
          );
        }}
      />
      <View style={[styles.composer, { backgroundColor: c.card, borderTopColor: c.border }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={add}
          blurOnSubmit={false}
          returnKeyType="done"
          placeholder="Add an item"
          placeholderTextColor={c.textMuted}
          maxLength={200}
          style={[styles.input, { backgroundColor: c.input, color: c.text }]}
        />
        <Pressable onPress={add} style={[styles.addBtn, { backgroundColor: text.trim() ? c.primary : c.border }]}>
          <Ionicons name="add" size={24} color="#fff" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, marginBottom: 8 },
  composer: { flexDirection: 'row', padding: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, height: 44, borderRadius: 22, paddingHorizontal: 16, fontSize: 16 },
  addBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
