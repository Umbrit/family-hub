import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { getAndReportNow } from '@/lib/location';
import { errorMessage, supabase } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { Sheet } from './Sheet';
import { Button } from './ui';

const SOS_COUNTDOWN = 5;

/** Full-screen SOS with a cancellable countdown, so it can't be sent by accident. */
export function SosModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [left, setLeft] = useState(SOS_COUNTDOWN);
  const [state, setState] = useState<'counting' | 'sending' | 'sent'>('counting');
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!visible) return;
    setLeft(SOS_COUNTDOWN);
    setState('counting');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
    timer.current = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || state !== 'counting') return;
    if (left > 0) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined);
      return;
    }
    if (timer.current) clearInterval(timer.current);
    setState('sending');
    (async () => {
      const loc = await getAndReportNow().catch(() => null);
      const { error } = await supabase.rpc('send_sos', {
        p_lat: loc?.coords.latitude ?? null,
        p_lng: loc?.coords.longitude ?? null,
        p_note: null,
      });
      if (error) {
        ui.notice('SOS failed to send', `${errorMessage(error)}\n\nIf you are in danger, call your local emergency number.`, 'alert-circle');
        onClose();
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setState('sent');
    })();
  }, [left, visible, state, onClose]);

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.sosBg}>
        <Ionicons name="alert-circle" size={72} color="#fff" />
        {state === 'counting' && (
          <>
            <Text style={styles.sosTitle}>Sending SOS in</Text>
            <Text style={styles.sosCount}>{left}</Text>
            <Text style={styles.sosBody}>Your whole family will get an emergency alert with your location.</Text>
            <Pressable style={styles.sosCancel} onPress={onClose}>
              <Text style={styles.sosCancelText}>Cancel</Text>
            </Pressable>
          </>
        )}
        {state === 'sending' && <Text style={styles.sosTitle}>Sending…</Text>}
        {state === 'sent' && (
          <>
            <Text style={styles.sosTitle}>SOS sent</Text>
            <Text style={styles.sosBody}>Your family has been alerted with your location. If you are in immediate danger, call your local emergency number.</Text>
            <Pressable style={styles.sosCancel} onPress={onClose}>
              <Text style={styles.sosCancelText}>Done</Text>
            </Pressable>
          </>
        )}
      </View>
    </Modal>
  );
}

const QUICK_NOTES = ['All good 👍', 'Made it safely', 'Running late', 'On my way home'];

export function CheckInModal({ visible, circleId, onClose }: { visible: boolean; circleId: string | null; onClose: () => void }) {
  const c = useColors();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (!circleId) return;
    setBusy(true);
    const loc = await getAndReportNow().catch(() => null);
    const { error } = await supabase.rpc('check_in', {
      p_circle: circleId,
      p_lat: loc?.coords.latitude ?? null,
      p_lng: loc?.coords.longitude ?? null,
      p_note: note.trim() || null,
    });
    setBusy(false);
    if (error) return ui.error('Could not check in', errorMessage(error));
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setNote('');
    onClose();
    ui.toast('Checked in. Your family has been told');
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Check in" subtitle="Let your family know you’re OK, with your location.">
      <View style={styles.chips}>
        {QUICK_NOTES.map((q) => (
          <Pressable
            key={q}
            onPress={() => setNote(q)}
            style={[styles.chip, { backgroundColor: note === q ? c.primary : c.input }]}
          >
            <Text style={{ color: note === q ? '#fff' : c.text, fontWeight: '600', fontSize: 14 }}>{q}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder="Or write a note…"
        placeholderTextColor={c.textMuted}
        style={[styles.note, { backgroundColor: c.input, color: c.text }]}
        maxLength={200}
      />
      <Button title="Check in" icon="checkmark-circle" onPress={send} loading={busy} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  sosBg: { flex: 1, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center', padding: 32 },
  sosTitle: { color: '#fff', fontSize: 26, fontWeight: '800', marginTop: 16 },
  sosCount: { color: '#fff', fontSize: 120, fontWeight: '900', marginVertical: 8 },
  sosBody: { color: '#FEE2E2', fontSize: 16, textAlign: 'center', lineHeight: 23, marginTop: 8 },
  sosCancel: { marginTop: 40, backgroundColor: '#fff', paddingHorizontal: 48, paddingVertical: 16, borderRadius: 999 },
  sosCancelText: { color: '#DC2626', fontSize: 18, fontWeight: '800' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999 },
  note: { borderRadius: 14, paddingHorizontal: 14, height: 50, fontSize: 16, marginBottom: 14 },
});
