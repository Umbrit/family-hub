import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Empty } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { List, ListItem } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';
import { liveChannel } from '@/lib/realtime';

export default function ListDetail() {
  const c = useColors();
  const headerHeight = useHeaderHeight();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const { memberById } = useFamily();
  const [list, setList] = useState<List | null>(null);
  const [items, setItems] = useState<ListItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState('');

  const load = useCallback(async () => {
    const [{ data: l }, { data: it }] = await Promise.all([
      supabase.from('lists').select('*').eq('id', id).maybeSingle(),
      supabase.from('list_items').select('*').eq('list_id', id).order('created_at'),
    ]);
    setList(l as List | null);
    setItems((it ?? []) as ListItem[]);
    setLoaded(true);
  }, [id]);

  useEffect(() => {
    load();
    const ch = liveChannel(`list-${id}`)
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
      return ui.error('Could not add item', errorMessage(error));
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
    if (!done.length) return ui.toast('Nothing to clear', 'info');
    setItems((prev) => prev.filter((i) => !i.done));
    await supabase.from('list_items').delete().in('id', done);
    ui.toast(`Cleared ${done.length} done ${done.length === 1 ? 'item' : 'items'}`);
  };

  const menu = async () => {
    const i = await ui.actions({
      title: list ? `${list.emoji} ${list.title}` : 'List',
      options: [
        { label: 'Clear completed', icon: 'checkmark-done', hint: 'Remove ticked items for everyone' },
        { label: 'Delete list', icon: 'trash', destructive: true },
      ],
    });
    if (i === 0) clearDone();
    if (i === 1) {
      const ok = await ui.confirm({
        title: 'Delete this list?',
        message: 'It will be removed for everyone in the circle.',
        confirmLabel: 'Delete',
        destructive: true,
      });
      if (!ok) return;
      await supabase.from('lists').delete().eq('id', id);
      router.back();
      ui.toast('List deleted');
    }
  };

  const itemMenu = async (item: ListItem) => {
    const i = await ui.actions({
      title: item.text,
      options: [
        { label: item.done ? 'Mark as not done' : 'Mark as done', icon: item.done ? 'ellipse-outline' : 'checkmark-circle' },
        { label: 'Delete item', icon: 'trash', destructive: true },
      ],
    });
    if (i === 0) toggle(item);
    if (i === 1) remove(item);
  };

  const open = items.filter((i) => !i.done);
  const done = items.filter((i) => i.done);
  const pct = items.length ? done.length / items.length : 0;
  const sections = [
    { key: 'open', title: open.length ? 'To do' : '', data: open },
    { key: 'done', title: done.length ? `Done · ${done.length}` : '', data: done },
  ].filter((s) => s.data.length);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <Stack.Screen
        options={{
          title: list ? `${list.emoji}  ${list.title}` : 'List',
          headerRight: () => (
            <Pressable onPress={menu} hitSlop={12} accessibilityLabel="List options" style={[styles.headerBtn, { backgroundColor: c.input }]}>
              <Ionicons name="ellipsis-horizontal" size={20} color={c.text} />
            </Pressable>
          ),
        }}
      />
      {items.length > 0 && (
        <View style={[styles.progress, { backgroundColor: c.card }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>
              {open.length === 0 ? 'All done 🎉' : `${open.length} left`}
            </Text>
            <Text style={{ color: c.textMuted, fontSize: 13 }}>
              {done.length} of {items.length} done
            </Text>
          </View>
          <View style={[styles.track, { backgroundColor: c.input }]}>
            <View style={{ width: `${Math.round(pct * 100)}%`, height: 8, borderRadius: 4, backgroundColor: pct === 1 ? c.accent : c.primary }} />
          </View>
        </View>
      )}
      <SectionList
        sections={sections}
        keyExtractor={(i) => i.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16, flexGrow: 1 }}
        ListEmptyComponent={loaded ? <Empty icon="add-circle" title="Nothing here yet" body="Add the first item below." /> : undefined}
        renderSectionHeader={({ section }) =>
          section.title ? <Text style={[styles.section, { color: c.textMuted }]}>{section.title}</Text> : null
        }
        renderItem={({ item }) => {
          const who = item.done ? memberById(item.done_by) : memberById(item.created_by);
          return (
            <Pressable
              onPress={() => toggle(item)}
              onLongPress={() => itemMenu(item)}
              style={({ pressed }) => [styles.item, { backgroundColor: c.card, opacity: pressed ? 0.8 : 1 }]}
            >
              <View style={[styles.check, item.done ? { backgroundColor: c.accent, borderColor: c.accent } : { borderColor: c.border }]}>
                {item.done && <Ionicons name="checkmark" size={16} color="#fff" />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, color: item.done ? c.textMuted : c.text, textDecorationLine: item.done ? 'line-through' : 'none' }}>{item.text}</Text>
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
      <View style={[styles.composer, { backgroundColor: c.bg }]}>
        <View style={[styles.inputWrap, { backgroundColor: c.card, borderColor: c.border }]}>
          <Ionicons name="add" size={22} color={c.textMuted} />
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={add}
            submitBehavior="submit"
            returnKeyType="done"
            placeholder="Add an item"
            placeholderTextColor={c.textMuted}
            maxLength={200}
            style={[styles.input, { color: c.text }]}
          />
          {!!text.trim() && (
            <Pressable onPress={add} style={[styles.addBtn, { backgroundColor: c.primary }]} accessibilityLabel="Add item">
              <Ionicons name="arrow-up" size={20} color="#fff" />
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  headerBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  progress: { margin: 16, marginBottom: 4, padding: 14, borderRadius: 18 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 14, marginBottom: 8, marginLeft: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 14, borderRadius: 16, marginBottom: 8 },
  check: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  composer: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 14, paddingRight: 5, height: 50 },
  input: { flex: 1, fontSize: 16, height: 48 },
  addBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
});
