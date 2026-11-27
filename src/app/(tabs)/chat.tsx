import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { CheckInModal } from '@/components/SafetySheets';
import { Avatar, Empty } from '@/components/ui';
import { clockTime, dayLabel } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { Message } from '@/lib/types';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

const PAGE = 50;

export default function Chat() {
  const c = useColors();
  const headerHeight = useHeaderHeight();
  const { session } = useAuth();
  const { circle, memberById } = useFamily();
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [checkIn, setCheckIn] = useState(false);
  const [more, setMore] = useState(true);

  const load = useCallback(async () => {
    if (!circle) return;
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('circle_id', circle.id)
      .order('created_at', { ascending: false })
      .limit(PAGE);
    setMsgs((data ?? []) as Message[]);
    setMore((data?.length ?? 0) === PAGE);
  }, [circle]);

  const loadOlder = async () => {
    if (!circle || !more || msgs.length === 0) return;
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('circle_id', circle.id)
      .lt('created_at', msgs[msgs.length - 1].created_at)
      .order('created_at', { ascending: false })
      .limit(PAGE);
    setMsgs((m) => [...m, ...((data ?? []) as Message[])]);
    setMore((data?.length ?? 0) === PAGE);
  };

  useEffect(() => {
    load();
    if (!circle) return;
    const ch = supabase
      .channel(`chat-${circle.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `circle_id=eq.${circle.id}` }, (p) => {
        const m = p.new as Message;
        setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev : [m, ...prev]));
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [circle, load]);

  const send = async () => {
    const body = text.trim();
    if (!body || !circle || !session) return;
    setText('');
    const { data, error } = await supabase
      .from('messages')
      .insert({ circle_id: circle.id, user_id: session.user.id, body })
      .select()
      .single();
    if (error) {
      setText(body);
      return Alert.alert('Not sent', errorMessage(error));
    }
    setMsgs((prev) => (prev.some((x) => x.id === data.id) ? prev : [data as Message, ...prev]));
  };

  const openMap = (m: Message) => {
    if (m.lat == null || m.lng == null) return;
    const url = Platform.OS === 'ios' ? `maps:?q=${m.lat},${m.lng}` : `geo:${m.lat},${m.lng}?q=${m.lat},${m.lng}`;
    Linking.openURL(url);
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={headerHeight}
    >
      <Stack.Screen
        options={{
          title: circle?.name ?? 'Chat',
          headerRight: () => (
            <Pressable onPress={() => setCheckIn(true)} style={{ marginRight: 16 }} hitSlop={10}>
              <Ionicons name="checkmark-done-circle" size={26} color={c.primary} />
            </Pressable>
          ),
        }}
      />
      <FlatList
        inverted
        data={msgs}
        keyExtractor={(m) => m.id}
        onEndReached={loadOlder}
        contentContainerStyle={{ padding: 12, flexGrow: 1 }}
        ListEmptyComponent={
          <View style={{ transform: [{ scaleY: -1 }], flex: 1, justifyContent: 'center' }}>
            <Empty icon="chatbubbles" title="Family chat" body="Messages, check-ins and SOS alerts for your circle appear here." />
          </View>
        }
        renderItem={({ item: m, index }) => {
          const mine = m.user_id === session?.user.id;
          const author = memberById(m.user_id);
          const older = msgs[index + 1];
          const showDay = !older || dayLabel(older.created_at) !== dayLabel(m.created_at);
          const day = showDay ? <Text style={[styles.day, { color: c.textMuted }]}>{dayLabel(m.created_at)}</Text> : null;

          if (m.kind === 'system') {
            return (
              <View>
                {day}
                <Text style={[styles.system, { color: c.textMuted }]}>{m.body}</Text>
              </View>
            );
          }
          if (m.kind === 'sos' || m.kind === 'checkin') {
            const sos = m.kind === 'sos';
            return (
              <View>
                {day}
                <Pressable
                  onPress={() => openMap(m)}
                  style={[styles.event, { backgroundColor: sos ? c.dangerSoft : c.primarySoft, borderColor: sos ? c.danger : c.primary }]}
                >
                  <Ionicons name={sos ? 'alert-circle' : 'checkmark-circle'} size={26} color={sos ? c.danger : c.primary} />
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <Text style={{ fontWeight: '800', color: sos ? c.danger : c.primary }}>
                      {sos ? `SOS · ${author?.display_name ?? 'Someone'}` : `${author?.display_name ?? 'Someone'} checked in`}
                    </Text>
                    <Text style={{ color: c.text, marginTop: 2 }}>{m.body}</Text>
                    <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 4 }}>
                      {clockTime(m.created_at)}
                      {m.lat != null ? ' · Tap to open in Maps' : ''}
                    </Text>
                  </View>
                </Pressable>
              </View>
            );
          }
          return (
            <View>
              {day}
              <View style={[styles.msgRow, { justifyContent: mine ? 'flex-end' : 'flex-start' }]}>
                {!mine && <Avatar name={author?.display_name ?? '?'} color={author?.avatar_color ?? '#999'} size={30} />}
                <View style={[styles.bubble, mine ? { backgroundColor: c.primary } : { backgroundColor: c.card, borderColor: c.border, borderWidth: StyleSheet.hairlineWidth }]}>
                  {!mine && <Text style={{ color: c.primary, fontWeight: '700', fontSize: 12, marginBottom: 2 }}>{author?.display_name ?? 'Former member'}</Text>}
                  <Text style={{ color: mine ? '#fff' : c.text, fontSize: 16 }}>{m.body}</Text>
                  <Text style={{ color: mine ? '#E0E7FF' : c.textMuted, fontSize: 11, marginTop: 3, alignSelf: 'flex-end' }}>{clockTime(m.created_at)}</Text>
                </View>
              </View>
            </View>
          );
        }}
      />
      <View style={[styles.composer, { backgroundColor: c.card, borderTopColor: c.border }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Message your family"
          placeholderTextColor={c.textMuted}
          multiline
          maxLength={2000}
          style={[styles.input, { backgroundColor: c.input, color: c.text }]}
        />
        <Pressable onPress={send} disabled={!text.trim()} style={[styles.send, { backgroundColor: text.trim() ? c.primary : c.border }]}>
          <Ionicons name="send" size={18} color="#fff" />
        </Pressable>
      </View>
      <CheckInModal visible={checkIn} circleId={circle?.id ?? null} onClose={() => setCheckIn(false)} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  day: { textAlign: 'center', fontSize: 12, fontWeight: '700', marginVertical: 10 },
  system: { textAlign: 'center', fontSize: 13, marginVertical: 6, fontStyle: 'italic' },
  event: { flexDirection: 'row', padding: 12, borderRadius: 14, borderWidth: 1, marginVertical: 5 },
  msgRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginVertical: 3 },
  bubble: { maxWidth: '78%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', padding: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minHeight: 42, maxHeight: 120, borderRadius: 21, paddingHorizontal: 16, paddingTop: 11, paddingBottom: 11, fontSize: 16 },
  send: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
