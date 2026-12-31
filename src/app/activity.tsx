import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { Empty, type IconName } from '@/components/ui';
import { clockTime, dayLabel } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { useColors, type Colors } from '@/lib/theme';
import type { AppNotification } from '@/lib/types';
import { useAuth } from '@/state/auth';

const KIND: Record<string, { icon: IconName; tone: (c: Colors) => string }> = {
  place: { icon: 'location', tone: (c) => c.accent },
  sos: { icon: 'alert-circle', tone: (c) => c.danger },
  checkin: { icon: 'checkmark-circle', tone: (c) => c.accent },
  battery: { icon: 'battery-dead', tone: (c) => c.warning },
  chat: { icon: 'chatbubble', tone: (c) => c.primary },
  ping: { icon: 'hand-left', tone: (c) => c.primary },
  drive: { icon: 'car', tone: (c) => c.primary },
  join: { icon: 'people', tone: (c) => c.primary },
  support: { icon: 'chatbubble-ellipses', tone: (c) => c.primary },
  eta: { icon: 'flag', tone: (c) => c.accent },
  flight: { icon: 'airplane', tone: (c) => c.primary },
  no_show: { icon: 'alarm', tone: (c) => c.warning },
  event: { icon: 'calendar', tone: (c) => c.primary },
  inactive: { icon: 'hourglass', tone: (c) => c.warning },
};

/** changes on every call so the chat screen notices a repeated request */
const nonce = () => String(Date.now());

export default function Activity() {
  const c = useColors();
  const { session } = useAuth();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!session) return;
    const { data } = await supabase.from('notifications').select('*').eq('user_id', session.user.id).order('created_at', { ascending: false }).limit(100);
    setItems((data ?? []) as AppNotification[]);
    setLoaded(true);
  }, [session]);

  useEffect(() => {
    load().then(() => {
      if (session) supabase.from('notifications').update({ read: true }).eq('user_id', session.user.id).eq('read', false).then(() => undefined);
    });
  }, [load, session]);

  const sections = useMemo(() => {
    const out: { title: string; data: AppNotification[] }[] = [];
    for (const n of items) {
      const t = dayLabel(n.created_at);
      if (out[out.length - 1]?.title !== t) out.push({ title: t, data: [] });
      out[out.length - 1].data.push(n);
    }
    return out;
  }, [items]);

  const open = (n: AppNotification) => {
    const uid = n.data.user_id as string | undefined;
    const users = n.data.users as string[] | undefined;
    if (n.kind === 'chat' && n.data.private === true && uid) router.navigate({ pathname: '/(tabs)/chat', params: { with: uid, t: nonce() } });
    else if (n.kind === 'chat' || n.kind === 'checkin') router.navigate('/(tabs)/chat');
    else if (n.kind === 'support' && n.data.feedback_id != null) router.push({ pathname: '/report/[id]', params: { id: String(n.data.feedback_id) } });
    else if (n.kind === 'event' && typeof n.data.event_id === 'string') router.push({ pathname: '/event/[id]', params: { id: n.data.event_id } });
    else if (uid) router.push({ pathname: '/member/[id]', params: { id: uid } });
    else if (users?.[0]) router.push({ pathname: '/member/[id]', params: { id: users[0] } });
  };

  return (
    <SectionList
      style={{ backgroundColor: c.bg }}
      sections={sections}
      keyExtractor={(n) => n.id}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 30, flexGrow: 1 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={c.primary}
          colors={[c.primary]}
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
            <Empty icon="notifications" title="All quiet" body="Arrivals, departures, check-ins and alerts will show up here." />
          </View>
        ) : undefined
      }
      renderSectionHeader={({ section }) => <Text style={[styles.section, { color: c.textMuted }]}>{section.title}</Text>}
      renderItem={({ item: n, index, section }) => {
        const k = KIND[n.kind] ?? { icon: 'notifications' as IconName, tone: (x: Colors) => x.primary };
        const tone = k.tone(c);
        const first = index === 0;
        const last = index === section.data.length - 1;
        return (
          <Pressable
            onPress={() => open(n)}
            style={({ pressed }) => [
              styles.row,
              {
                backgroundColor: pressed ? c.input : c.card,
                borderTopLeftRadius: first ? 20 : 0,
                borderTopRightRadius: first ? 20 : 0,
                borderBottomLeftRadius: last ? 20 : 0,
                borderBottomRightRadius: last ? 20 : 0,
                borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth,
                borderBottomColor: c.border,
              },
            ]}
          >
            <View style={[styles.icon, { backgroundColor: tone + '1A' }]}>
              <Ionicons name={k.icon} size={20} color={tone} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: n.kind === 'sos' ? c.danger : c.text, fontWeight: n.read ? '600' : '800', fontSize: 15 }}>{n.body}</Text>
              <Text style={{ color: c.textMuted, fontSize: 12.5, marginTop: 2 }}>
                {n.title} · {clockTime(n.created_at)}
              </Text>
            </View>
            {!n.read && <View style={[styles.dot, { backgroundColor: c.primary }]} />}
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 18, marginBottom: 8, marginLeft: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 14 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 9, height: 9, borderRadius: 5 },
});
