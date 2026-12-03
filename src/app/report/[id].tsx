import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addDetails, STATUS, type Feedback, type FeedbackMessage } from '@/lib/feedback';
import { clockTime, dayLabel } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { liveChannel } from '@/lib/realtime';

/** One bug report / idea and the conversation with the Family Hub team. */
export default function ReportThread() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const fid = Number(id);
  const [report, setReport] = useState<Feedback | null>(null);
  const [msgs, setMsgs] = useState<FeedbackMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  const load = useCallback(async () => {
    const [{ data: f }, { data: m }] = await Promise.all([
      supabase.from('feedback').select('id,kind,message,status,created_at,updated_at').eq('id', fid).maybeSingle(),
      supabase.from('feedback_messages').select('id,feedback_id,from_team,body,created_at').eq('feedback_id', fid).order('created_at', { ascending: true }),
    ]);
    setReport((f as Feedback | null) ?? null);
    setMsgs((m ?? []) as FeedbackMessage[]);
    setLoaded(true);
  }, [fid]);

  useEffect(() => {
    load();
    // replies appear while you're looking
    const ch = liveChannel(`support-${fid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'feedback_messages', filter: `feedback_id=eq.${fid}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [fid, load]);

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    try {
      await addDetails(fid, body);
      setText('');
      await load();
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    } catch (e) {
      ui.error('Couldn’t send', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return <ActivityIndicator style={{ flex: 1, backgroundColor: c.bg }} color={c.primary} />;
  if (!report)
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        <Text style={{ color: c.textMuted, fontSize: 15 }}>This report isn’t available.</Text>
      </View>
    );

  const s = STATUS[report.status] ?? STATUS.open;
  const tone = s.tone(c);
  const bubbles: { key: string; mine: boolean; body: string; at: string }[] = [
    { key: 'r', mine: true, body: report.message, at: report.created_at },
    ...msgs.map((m) => ({ key: String(m.id), mine: !m.from_team, body: m.body, at: m.created_at })),
  ];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: report.kind === 'bug' ? 'Bug report' : 'Your idea' }} />
      <View style={[styles.status, { backgroundColor: c.card, borderColor: c.border }]}>
        <View style={[styles.statusIcon, { backgroundColor: c.input }]}>
          <Ionicons name={s.icon} size={20} color={tone} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: tone, fontSize: 15, fontWeight: '800' }}>{s.label}</Text>
          <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 1 }}>{s.hint}</Text>
        </View>
      </View>

      <ScrollView
        ref={scroll}
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 12 }}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
        keyboardShouldPersistTaps="handled"
      >
        {bubbles.map((b, i) => {
          const newDay = i === 0 || dayLabel(bubbles[i - 1].at) !== dayLabel(b.at);
          return (
            <View key={b.key}>
              {newDay && <Text style={[styles.day, { color: c.textMuted }]}>{dayLabel(b.at)}</Text>}
              <View style={[styles.row, { justifyContent: b.mine ? 'flex-end' : 'flex-start' }]}>
                {!b.mine && <Image source={require('../../../assets/icon.png')} style={styles.teamAvatar} />}
                <View style={[styles.bubble, b.mine ? { backgroundColor: c.primary } : { backgroundColor: c.card, borderColor: c.border, borderWidth: StyleSheet.hairlineWidth }]}>
                  {!b.mine && <Text style={{ color: c.primary, fontSize: 12.5, fontWeight: '800', marginBottom: 2 }}>Family Hub</Text>}
                  <Text style={{ color: b.mine ? '#fff' : c.text, fontSize: 15.5, lineHeight: 21 }}>{b.body}</Text>
                  <Text style={{ color: b.mine ? 'rgba(255,255,255,0.75)' : c.textMuted, fontSize: 11, marginTop: 3, alignSelf: 'flex-end' }}>{clockTime(b.at)}</Text>
                </View>
              </View>
            </View>
          );
        })}
      </ScrollView>

      <View style={[styles.composer, { paddingBottom: 10 + insets.bottom, backgroundColor: c.bg }]}>
        <View style={[styles.inputWrap, { backgroundColor: c.card, borderColor: c.border }]}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Add more details…"
            placeholderTextColor={c.textMuted}
            multiline
            maxLength={4000}
            style={[styles.input, { color: c.text }]}
          />
          <Pressable
            onPress={send}
            disabled={!text.trim() || busy}
            accessibilityLabel="Send"
            style={[styles.send, { backgroundColor: text.trim() ? c.primary : c.input }]}
          >
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="arrow-up" size={20} color={text.trim() ? '#fff' : c.textMuted} />}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 14, marginTop: 8, marginBottom: 4, padding: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  statusIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  day: { textAlign: 'center', fontSize: 12, fontWeight: '700', marginTop: 14, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 6 },
  teamAvatar: { width: 28, height: 28, borderRadius: 14 },
  bubble: { maxWidth: '80%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  composer: { paddingHorizontal: 12, paddingTop: 6 },
  inputWrap: { flexDirection: 'row', alignItems: 'flex-end', borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 16, paddingRight: 5, paddingVertical: 5 },
  input: { flex: 1, minHeight: 38, maxHeight: 120, fontSize: 16, paddingTop: 9, paddingBottom: 9 },
  send: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
});
