import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { Empty, type IconName } from '@/components/ui';
import { timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { AppNotification } from '@/lib/types';
import { useAuth } from '@/state/auth';

const ICONS: Record<string, IconName> = {
  place: 'location',
  sos: 'alert-circle',
  checkin: 'checkmark-circle',
  battery: 'battery-dead',
  chat: 'chatbubble',
  ping: 'hand-left',
  drive: 'car',
};

export default function Activity() {
  const c = useColors();
  const { session } = useAuth();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!session) return;
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false })
      .limit(100);
    setItems((data ?? []) as AppNotification[]);
  }, [session]);

  useEffect(() => {
    load().then(() => {
      if (session) supabase.from('notifications').update({ read: true }).eq('user_id', session.user.id).eq('read', false).then(() => undefined);
    });
  }, [load, session]);

  const open = (n: AppNotification) => {
    const uid = n.data.user_id as string | undefined;
    const users = n.data.users as string[] | undefined;
    if (n.kind === 'chat' || n.kind === 'checkin') router.push('/(tabs)/chat');
    else if (uid) router.push({ pathname: '/member/[id]', params: { id: uid } });
    else if (users?.[0]) router.push({ pathname: '/member/[id]', params: { id: users[0] } });
  };

  return (
    <FlatList
      data={items}
      keyExtractor={(n) => n.id}
      contentContainerStyle={{ padding: 16, flexGrow: 1 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }
      ListEmptyComponent={<Empty icon="notifications" title="No activity yet" body="Arrivals, departures, check-ins and alerts will show up here." />}
      renderItem={({ item: n }) => {
        const sos = n.kind === 'sos';
        return (
          <Pressable onPress={() => open(n)} style={{ flexDirection: 'row', gap: 12, paddingVertical: 12, alignItems: 'center' }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: sos ? c.dangerSoft : c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={ICONS[n.kind] ?? 'notifications'} size={20} color={sos ? c.danger : c.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontWeight: n.read ? '500' : '800', fontSize: 15 }}>{n.body}</Text>
              <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 2 }}>
                {n.title} · {timeAgo(n.created_at)}
              </Text>
            </View>
          </Pressable>
        );
      }}
    />
  );
}
