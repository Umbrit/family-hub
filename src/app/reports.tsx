import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { FeedbackSheet } from '@/components/FeedbackSheet';
import { Button, Empty } from '@/components/ui';
import { STATUS, type Feedback, type FeedbackKind, type FeedbackMessage } from '@/lib/feedback';
import { timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';

/** Settings → Your reports: bug reports and ideas you sent, with the replies. */
export default function Reports() {
  const c = useColors();
  const [items, setItems] = useState<Feedback[]>([]);
  const [replies, setReplies] = useState<Record<number, FeedbackMessage>>({});
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [sheet, setSheet] = useState<FeedbackKind | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('feedback')
      .select('id,kind,message,status,created_at,updated_at')
      .order('updated_at', { ascending: false })
      .limit(100);
    const list = (data ?? []) as Feedback[];
    const latest: Record<number, FeedbackMessage> = {};
    if (list.length) {
      const { data: msgs } = await supabase
        .from('feedback_messages')
        .select('id,feedback_id,from_team,body,created_at')
        .in(
          'feedback_id',
          list.map((f) => f.id),
        )
        .eq('from_team', true)
        .order('created_at', { ascending: true });
      for (const m of (msgs ?? []) as FeedbackMessage[]) latest[m.feedback_id] = m;
    }
    setItems(list);
    setReplies(latest);
    setLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const open = (id: number) => router.push({ pathname: '/report/[id]', params: { id: String(id) } });

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={items}
        keyExtractor={(f) => String(f.id)}
        contentContainerStyle={{ padding: 16, paddingBottom: 30, flexGrow: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={c.primary}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }
        ListEmptyComponent={
          loaded ? (
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Empty icon="chatbubbles" title="No reports yet" body="Spotted a bug or have an idea? Send it here and you’ll get a reply in the app." />
            </View>
          ) : undefined
        }
        renderItem={({ item: f }) => {
          const s = STATUS[f.status] ?? STATUS.open;
          const reply = replies[f.id];
          return (
            <Pressable onPress={() => open(f.id)} style={({ pressed }) => [styles.card, { backgroundColor: c.card, opacity: pressed ? 0.85 : 1 }]}>
              <View style={[styles.icon, { backgroundColor: f.kind === 'bug' ? c.dangerSoft : c.primarySoft }]}>
                <Ionicons name={f.kind === 'bug' ? 'bug' : 'bulb'} size={22} color={f.kind === 'bug' ? c.danger : c.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }} numberOfLines={2}>
                  {f.message}
                </Text>
                <View style={styles.meta}>
                  <Ionicons name={s.icon} size={14} color={s.tone(c)} />
                  <Text style={{ color: s.tone(c), fontSize: 13, fontWeight: '700' }}>{s.label}</Text>
                  <Text style={{ color: c.textMuted, fontSize: 13 }}>· {timeAgo(f.updated_at)}</Text>
                </View>
                {reply && (
                  <Text style={{ color: c.textMuted, fontSize: 13.5, marginTop: 4 }} numberOfLines={2}>
                    <Text style={{ fontWeight: '700', color: c.text }}>Family Hub: </Text>
                    {reply.body}
                  </Text>
                )}
              </View>
              <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
            </Pressable>
          );
        }}
        ListFooterComponent={
          loaded ? (
            <View style={{ gap: 10, marginTop: items.length ? 12 : 0 }}>
              <Button title="Report a bug" icon="bug" variant="secondary" onPress={() => setSheet('bug')} />
              <Button title="Send feedback or an idea" icon="bulb" variant="secondary" onPress={() => setSheet('idea')} />
            </View>
          ) : undefined
        }
      />
      <FeedbackSheet kind={sheet} onClose={() => setSheet(null)} onSent={() => load()} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, marginBottom: 10 },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5 },
});
