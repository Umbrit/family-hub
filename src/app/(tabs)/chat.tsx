import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { CheckInModal } from '@/components/SafetySheets';
import { Avatar, Empty, PillButton, ScreenHeader } from '@/components/ui';
import { clockTime, dayLabel } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { Message } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

const PAGE = 50;
const GROUP_MS = 5 * 60 * 1000;

export default function Chat() {
  const c = useColors();
  const { session } = useAuth();
  const { circle, memberById } = useFamily();
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [loaded, setLoaded] = useState(false);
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
    setLoaded(true);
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
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `circle_id=eq.${circle.id}` }, (p: { new: Message }) => {
        const m = p.new;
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
    const { data, error } = await supabase.from('messages').insert({ circle_id: circle.id, user_id: session.user.id, body }).select().single();
    if (error) {
      setText(body);
      return ui.error('Message not sent', errorMessage(error));
    }
    setMsgs((prev) => (prev.some((x) => x.id === data.id) ? prev : [data as Message, ...prev]));
  };

  const openMap = (m: Message) => {
    if (m.lat == null || m.lng == null) return;
    const url = Platform.OS === 'ios' ? `maps:?q=${m.lat},${m.lng}` : `geo:${m.lat},${m.lng}?q=${m.lat},${m.lng}`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.openstreetmap.org/?mlat=${m.lat}&mlon=${m.lng}#map=17/${m.lat}/${m.lng}`));
  };

  const plain = (m?: Message) => !!m && m.kind === 'text';

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title="Chat"
        subtitle={circle?.name}
        right={<PillButton icon="checkmark-done" label="Check in" onPress={() => setCheckIn(true)} />}
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {loaded && msgs.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <Empty icon="chatbubbles" title="Say hello 👋" body="Messages, check-ins and SOS alerts for your circle show up here." />
          </View>
        ) : (
          <FlatList
            inverted
            data={msgs}
            keyExtractor={(m) => m.id}
            onEndReached={loadOlder}
            contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10 }}
            renderItem={({ item: m, index }) => {
              const mine = m.user_id === session?.user.id;
              const author = memberById(m.user_id);
              const older = msgs[index + 1];
              const newer = msgs[index - 1];
              const newDay = !older || dayLabel(older.created_at) !== dayLabel(m.created_at);
              const groupedWithOlder =
                !newDay && plain(older) && older.user_id === m.user_id && new Date(m.created_at).getTime() - new Date(older.created_at).getTime() < GROUP_MS;
              const groupedWithNewer =
                plain(newer) && newer!.user_id === m.user_id && dayLabel(newer!.created_at) === dayLabel(m.created_at) &&
                new Date(newer!.created_at).getTime() - new Date(m.created_at).getTime() < GROUP_MS;
              const day = newDay ? (
                <View style={styles.dayWrap}>
                  <Text style={[styles.day, { color: c.textMuted, backgroundColor: c.card }]}>{dayLabel(m.created_at)}</Text>
                </View>
              ) : null;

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
                const tone = sos ? c.danger : c.accent;
                return (
                  <View>
                    {day}
                    <Pressable onPress={() => openMap(m)} style={[styles.event, { backgroundColor: c.card, borderColor: tone + '55' }]}>
                      <View style={[styles.eventIcon, { backgroundColor: tone + '1A' }]}>
                        <Ionicons name={sos ? 'alert-circle' : 'checkmark-circle'} size={24} color={tone} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '800', color: sos ? c.danger : c.text, fontSize: 15 }}>
                          {sos ? `SOS from ${author?.display_name ?? 'someone'}` : `${author?.display_name ?? 'Someone'} checked in`}
                        </Text>
                        <Text style={{ color: c.text, marginTop: 2, fontSize: 15 }}>{m.body}</Text>
                        <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 4 }}>
                          {clockTime(m.created_at)}
                          {m.lat != null ? ' · Tap to see where' : ''}
                        </Text>
                      </View>
                    </Pressable>
                  </View>
                );
              }
              return (
                <View>
                  {day}
                  <View style={[styles.msgRow, { justifyContent: mine ? 'flex-end' : 'flex-start', marginTop: groupedWithOlder ? 2 : 10 }]}>
                    {!mine && (
                      <View style={{ width: 30 }}>
                        {!groupedWithNewer && <Avatar name={author?.display_name ?? '?'} color={author?.avatar_color ?? '#999'} size={30} />}
                      </View>
                    )}
                    <View
                      style={[
                        styles.bubble,
                        mine
                          ? { backgroundColor: c.primary, borderBottomRightRadius: groupedWithNewer ? 20 : 6 }
                          : { backgroundColor: c.card, borderBottomLeftRadius: groupedWithNewer ? 20 : 6 },
                      ]}
                    >
                      {!mine && !groupedWithOlder && (
                        <Text style={{ color: author?.avatar_color ?? c.primary, fontWeight: '800', fontSize: 12.5, marginBottom: 2 }}>
                          {author?.display_name ?? 'Former member'}
                        </Text>
                      )}
                      <Text style={{ color: mine ? '#fff' : c.text, fontSize: 16, lineHeight: 21 }}>{m.body}</Text>
                      {!groupedWithNewer && (
                        <Text style={{ color: mine ? 'rgba(255,255,255,0.75)' : c.textMuted, fontSize: 11, marginTop: 3, alignSelf: 'flex-end' }}>
                          {clockTime(m.created_at)}
                        </Text>
                      )}
                    </View>
                  </View>
                </View>
              );
            }}
          />
        )}
        <View style={[styles.composer, { backgroundColor: c.bg }]}>
          <View style={[styles.inputWrap, { backgroundColor: c.card, borderColor: c.border }]}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={`Message ${circle?.name ?? 'your family'}`}
              placeholderTextColor={c.textMuted}
              multiline
              maxLength={2000}
              style={[styles.input, { color: c.text }]}
            />
            <Pressable
              onPress={send}
              disabled={!text.trim()}
              accessibilityLabel="Send"
              style={[styles.send, { backgroundColor: text.trim() ? c.primary : c.input }]}
            >
              <Ionicons name="arrow-up" size={20} color={text.trim() ? '#fff' : c.textMuted} />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
      <CheckInModal visible={checkIn} circleId={circle?.id ?? null} onClose={() => setCheckIn(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  dayWrap: { alignItems: 'center', marginTop: 16, marginBottom: 4 },
  day: { fontSize: 12, fontWeight: '700', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
  system: { textAlign: 'center', fontSize: 13, marginVertical: 8 },
  event: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, marginTop: 10 },
  eventIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  msgRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  bubble: { maxWidth: '78%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  composer: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10 },
  inputWrap: { flexDirection: 'row', alignItems: 'flex-end', borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 16, paddingRight: 5, paddingVertical: 5 },
  input: { flex: 1, minHeight: 38, maxHeight: 120, fontSize: 16, paddingTop: 9, paddingBottom: 9 },
  send: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
});
