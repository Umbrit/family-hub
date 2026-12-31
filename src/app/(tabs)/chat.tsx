import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { FlatList, KeyboardAvoidingView, ScrollView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Avatar, Empty, IconButton, ScreenHeader } from '@/components/ui';
import { TourTarget } from '@/components/Tour';
import { clockTime, dayLabel } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import type { Message } from '@/lib/types';
import { ui, type ActionOption } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';
import { liveChannel } from '@/lib/realtime';

const PAGE = 50;
const GROUP_MS = 5 * 60 * 1000;

/** one-tap messages, like Life360's */
const QUICK = ['On my way 🚗', 'Running late ⏰', 'Just arrived 👍', 'Call me 📞', 'Can you pick me up?', 'Leaving now', 'Love you ❤️'];

export default function Chat() {
  const c = useColors();
  const { session } = useAuth();
  const { circle, members, memberById, isAdmin } = useFamily();
  // private chat with one person (null = the whole circle)
  const params = useLocalSearchParams<{ with?: string; t?: string }>();
  const [peer, setPeer] = useState<string | null>(null);
  useEffect(() => {
    if (params.with !== undefined) setPeer(params.with || null);
  }, [params.with, params.t]);
  const peerMember = peer ? memberById(peer) : undefined;
  const me = session?.user.id;
  /** only the messages that belong to the chat being shown */
  const inView = useCallback(
    (m: Message) => (peer ? (m.user_id === me && m.to_user === peer) || (m.user_id === peer && m.to_user === me) : !m.to_user),
    [peer, me],
  );
  const [clearedAt, setClearedAt] = useState<string | null | undefined>(undefined); // undefined = not loaded yet
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState('');
  const [more, setMore] = useState(true);

  // when you cleared the chat for yourself (older messages stay hidden for you)
  useEffect(() => {
    if (!circle || !session) return;
    supabase
      .from('circle_members')
      .select('chat_cleared_at')
      .eq('circle_id', circle.id)
      .eq('user_id', session.user.id)
      .maybeSingle()
      .then(({ data }: { data: { chat_cleared_at: string | null } | null }) => setClearedAt(data?.chat_cleared_at ?? null));
  }, [circle, session]);

  const scope = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (q: any) => (peer ? q.or(`and(user_id.eq.${me},to_user.eq.${peer}),and(user_id.eq.${peer},to_user.eq.${me})`) : q.is('to_user', null)),
    [peer, me],
  );

  const load = useCallback(async () => {
    if (!circle || clearedAt === undefined) return;
    let q = scope(supabase.from('messages').select('*').eq('circle_id', circle.id));
    if (clearedAt) q = q.gt('created_at', clearedAt);
    const { data } = await q.order('created_at', { ascending: false }).limit(PAGE);
    setMsgs((data ?? []) as Message[]);
    setMore((data?.length ?? 0) === PAGE);
    setLoaded(true);
  }, [circle, clearedAt, scope]);

  const loadOlder = async () => {
    if (!circle || !more || msgs.length === 0) return;
    let q = scope(
      supabase
        .from('messages')
        .select('*')
        .eq('circle_id', circle.id)
        .lt('created_at', msgs[msgs.length - 1].created_at),
    );
    if (clearedAt) q = q.gt('created_at', clearedAt);
    const { data } = await q.order('created_at', { ascending: false }).limit(PAGE);
    setMsgs((m) => [...m, ...((data ?? []) as Message[])]);
    setMore((data?.length ?? 0) === PAGE);
  };

  useEffect(() => {
    load();
    if (!circle) return;
    const ch = liveChannel(`chat-${circle.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `circle_id=eq.${circle.id}` },
        (p: { new: Message }) => {
          const m = p.new;
          if (!inView(m)) return;
          setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev : [m, ...prev]));
        },
      )
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (p: { old: { id?: string } }) => {
        const gone = p.old?.id;
        if (gone) setMsgs((prev) => prev.filter((x) => x.id !== gone));
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [circle, load, inView]);

  const send = async (quick?: string) => {
    const body = (quick ?? text).trim();
    if (!body || !circle || !session) return;
    if (quick) Haptics.selectionAsync().catch(() => undefined);
    else setText('');
    const { data, error } = await supabase
      .from('messages')
      .insert({ circle_id: circle.id, user_id: session.user.id, body, to_user: peer })
      .select()
      .single();
    if (error) {
      if (!quick) setText(body);
      return ui.error('Message not sent', errorMessage(error));
    }
    setMsgs((prev) => (prev.some((x) => x.id === data.id) ? prev : [data as Message, ...prev]));
  };

  const openMap = (m: Message) => {
    if (m.lat == null || m.lng == null) return;
    const url = Platform.OS === 'ios' ? `maps:?q=${m.lat},${m.lng}` : `geo:${m.lat},${m.lng}?q=${m.lat},${m.lng}`;
    Linking.openURL(url).catch(() =>
      Linking.openURL(`https://www.openstreetmap.org/?mlat=${m.lat}&mlon=${m.lng}#map=17/${m.lat}/${m.lng}`),
    );
  };

  const plain = (m?: Message) => !!m && m.kind === 'text';

  const messageMenu = async (m: Message) => {
    const canDelete = m.user_id === session?.user.id || (isAdmin && !peer);
    const options: ActionOption[] = [{ label: 'Copy text', icon: 'copy' }];
    if (canDelete) options.push({ label: 'Delete message', icon: 'trash', destructive: true });
    const i = await ui.actions({
      title: m.kind === 'text' ? 'Message' : m.kind === 'sos' ? 'SOS alert' : m.kind === 'checkin' ? 'Check-in' : 'Note',
      message: m.body.slice(0, 120),
      options,
    });
    if (i === 0) {
      await Clipboard.setStringAsync(m.body);
      ui.toast('Copied');
    } else if (i === 1 && canDelete) {
      const ok = await ui.confirm({
        title: 'Delete this message?',
        message: 'It will be removed for everyone in the circle.',
        confirmLabel: 'Delete',
        destructive: true,
      });
      if (!ok) return;
      const { error } = await supabase.from('messages').delete().eq('id', m.id);
      if (error) return ui.error('Could not delete', errorMessage(error));
      setMsgs((prev) => prev.filter((x) => x.id !== m.id));
      ui.toast('Message deleted');
    }
  };

  const chatMenu = async () => {
    if (!circle) return;
    const options: ActionOption[] = [{ label: 'Clear chat for me', icon: 'eye-off', hint: 'Hides earlier messages on your account only' }];
    if (isAdmin)
      options.push({ label: 'Clear chat for everyone', icon: 'trash', hint: 'Deletes every message in this circle', destructive: true });
    const i = await ui.actions({ title: `${circle.name} chat`, options });
    if (i === 0) {
      const ok = await ui.confirm({
        title: 'Clear chat for you?',
        message: 'Earlier messages will be hidden on your account. Everyone else still sees them.',
        confirmLabel: 'Clear',
        icon: 'eye-off',
      });
      if (!ok) return;
      const { error } = await supabase.rpc('clear_chat', { p_circle: circle.id, p_everyone: false });
      if (error) return ui.error('Could not clear chat', errorMessage(error));
      setClearedAt(new Date().toISOString());
      setMsgs([]);
      ui.toast('Chat cleared for you');
    } else if (i === 1 && isAdmin) {
      const ok = await ui.confirm({
        title: 'Clear chat for everyone?',
        message: 'Every message in this circle will be deleted for all members. This can’t be undone.',
        confirmLabel: 'Delete all',
        destructive: true,
      });
      if (!ok) return;
      const { error } = await supabase.rpc('clear_chat', { p_circle: circle.id, p_everyone: true });
      if (error) return ui.error('Could not clear chat', errorMessage(error));
      await load();
      ui.toast('Chat cleared for everyone');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title={peerMember ? peerMember.display_name : 'Chat'}
        subtitle={peerMember ? 'Only you two can see this' : undefined}
        right={
          peer ? undefined : (
            <IconButton icon="ellipsis-horizontal" label="Chat options" onPress={chatMenu} size={42} background={c.card} color={c.text} />
          )
        }
      />
      {members.length > 1 && (
        <TourTarget id="chat-people">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.chats}>
            <Who label="Everyone" on={!peer} onPress={() => setPeer(null)}>
              <View style={[styles.everyone, { backgroundColor: c.primarySoft }]}>
                <Ionicons name="people" size={24} color={c.primary} />
              </View>
            </Who>
            {members
              .filter((x) => x.id !== me)
              .map((x) => (
                <Who key={x.id} label={x.display_name} on={peer === x.id} onPress={() => setPeer(x.id)}>
                  <Avatar id={x.id} name={x.display_name} color={x.avatar_color} size={48} />
                </Who>
              ))}
          </ScrollView>
        </TourTarget>
      )}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {loaded && msgs.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <Empty
              icon="chatbubbles"
              title={peerMember ? `Message ${peerMember.display_name}` : 'Say hello 👋'}
              body={
                peerMember
                  ? 'Only the two of you can see this chat.'
                  : clearedAt
                    ? 'You cleared this chat. New messages will show up here.'
                    : 'Messages, check-ins and SOS alerts for your circle show up here.'
              }
            />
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
                !newDay &&
                plain(older) &&
                older.user_id === m.user_id &&
                new Date(m.created_at).getTime() - new Date(older.created_at).getTime() < GROUP_MS;
              const groupedWithNewer =
                plain(newer) &&
                newer!.user_id === m.user_id &&
                dayLabel(newer!.created_at) === dayLabel(m.created_at) &&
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
                    <Text style={[styles.system, { color: c.textMuted }]} onLongPress={() => messageMenu(m)} suppressHighlighting>
                      {m.body}
                    </Text>
                  </View>
                );
              }
              if (m.kind === 'sos' || m.kind === 'checkin') {
                const sos = m.kind === 'sos';
                const tone = sos ? c.danger : c.accent;
                return (
                  <View>
                    {day}
                    <Pressable
                      onPress={() => openMap(m)}
                      onLongPress={() => messageMenu(m)}
                      style={[styles.event, { backgroundColor: c.card }]}
                    >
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
                        {!groupedWithNewer && (
                          <Avatar id={author?.id} name={author?.display_name ?? '?'} color={author?.avatar_color ?? '#999'} size={30} />
                        )}
                      </View>
                    )}
                    <Pressable
                      onLongPress={() => messageMenu(m)}
                      delayLongPress={300}
                      style={({ pressed }) => [
                        styles.bubble,
                        { opacity: pressed ? 0.85 : 1 },
                        mine
                          ? { backgroundColor: c.primary, borderBottomRightRadius: groupedWithNewer ? 22 : 8 }
                          : { backgroundColor: c.card, borderBottomLeftRadius: groupedWithNewer ? 22 : 8 },
                      ]}
                    >
                      {!mine && !groupedWithOlder && (
                        <Text style={{ color: author?.avatar_color ?? c.primary, fontWeight: '800', fontSize: 12.5, marginBottom: 2 }}>
                          {author?.display_name ?? 'Former member'}
                        </Text>
                      )}
                      <Text style={{ color: mine ? '#fff' : c.text, fontSize: 16, lineHeight: 21 }}>{m.body}</Text>
                      {!groupedWithNewer && (
                        <Text
                          style={{
                            color: mine ? 'rgba(255,255,255,0.75)' : c.textMuted,
                            fontSize: 11,
                            marginTop: 3,
                            alignSelf: 'flex-end',
                          }}
                        >
                          {clockTime(m.created_at)}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              );
            }}
          />
        )}
        <View style={[styles.composer, { backgroundColor: c.bg }]}>
          {!text && (
            <TourTarget id="quick-messages">
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.quickRow}
              >
                {QUICK.map((q) => (
                  <Pressable
                    key={q}
                    onPress={() => send(q)}
                    accessibilityLabel={`Send: ${q}`}
                    style={({ pressed }) => [styles.quick, { backgroundColor: c.card, opacity: pressed ? 0.6 : 1 }]}
                  >
                    <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>{q}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </TourTarget>
          )}
          <View style={[styles.inputWrap, { backgroundColor: c.card }]}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={peerMember ? `Message ${peerMember.display_name}` : `Message ${circle?.name ?? 'your family'}`}
              placeholderTextColor={c.textMuted}
              multiline
              maxLength={2000}
              style={[styles.input, { color: c.text }]}
            />
            <Pressable
              onPress={() => send()}
              disabled={!text.trim()}
              accessibilityLabel="Send"
              style={[styles.send, { backgroundColor: text.trim() ? c.primary : c.input }]}
            >
              <Ionicons name="arrow-up" size={20} color={text.trim() ? '#fff' : c.textMuted} />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

/** a face to tap: who you're chatting with */
function Who({ label, on, onPress, children }: { label: string; on: boolean; onPress: () => void; children: ReactNode }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} style={({ pressed }) => [styles.who, { opacity: pressed ? 0.7 : 1 }]}>
      <View style={{ borderRadius: 30, borderWidth: 3, borderColor: on ? c.primary : 'transparent', padding: 2 }}>{children}</View>
      <Text style={{ color: on ? c.primary : c.textMuted, fontSize: 12.5, fontWeight: '700' }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  who: { alignItems: 'center', gap: 3, width: 68 },
  everyone: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  dayWrap: { alignItems: 'center', marginTop: 16, marginBottom: 4 },
  day: { fontSize: 12, fontWeight: '700', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
  system: { textAlign: 'center', fontSize: 13, marginVertical: 8 },
  event: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 24, marginTop: 10 },
  eventIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  msgRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  bubble: { maxWidth: '78%', borderRadius: 22, paddingHorizontal: 15, paddingVertical: 10 },
  composer: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10 },
  chats: { gap: 2, paddingHorizontal: 10, paddingBottom: 8, alignItems: 'center' },
  quickRow: { gap: 8, paddingBottom: 8 },
  quick: { paddingHorizontal: 14, height: 38, borderRadius: 19, justifyContent: 'center' },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderRadius: 26,
    paddingLeft: 16,
    paddingRight: 5,
    paddingVertical: 5,
  },
  input: { flex: 1, minHeight: 38, maxHeight: 120, fontSize: 16, paddingTop: 9, paddingBottom: 9 },
  send: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
});
