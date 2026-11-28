import { useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';
import { Button } from '@/components/ui';
import { sendFeedback, type FeedbackKind } from '@/lib/feedback';
import { errorMessage } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { Sheet } from './Sheet';

/** Write a bug report or an idea; replies arrive as notifications. */
export function FeedbackSheet({ kind, onClose, onSent }: { kind: FeedbackKind | null; onClose: () => void; onSent?: (id: number) => void }) {
  const c = useColors();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const bug = kind === 'bug';

  const send = async () => {
    const message = text.trim();
    if (!kind || !message) return;
    setBusy(true);
    try {
      const id = await sendFeedback(kind, message);
      setText('');
      onClose();
      onSent?.(id);
      ui.toast('Sent. Thank you!', 'success', 'You’ll get a notification when there’s a reply.');
    } catch (e) {
      ui.error('Couldn’t send', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible={!!kind}
      onClose={onClose}
      title={bug ? 'Report a bug' : 'Feedback & ideas'}
      subtitle={bug ? 'What went wrong, and what were you doing at the time?' : 'Suggest a feature or tell us what you think'}
    >
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        autoFocus
        maxLength={4000}
        textAlignVertical="top"
        placeholder={bug ? 'e.g. The map stays blank after I open a place…' : 'e.g. It would be great if…'}
        placeholderTextColor={c.textMuted}
        style={[styles.input, { backgroundColor: c.input, color: c.text }]}
      />
      <Text style={[styles.note, { color: c.textMuted }]}>Your app version and phone model are included to help fix things.</Text>
      <Button title="Send" icon="send" onPress={send} loading={busy} disabled={!text.trim()} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 130, maxHeight: 220, borderRadius: 14, padding: 14, fontSize: 15.5, lineHeight: 21 },
  note: { fontSize: 12.5, marginTop: 10, marginBottom: 14 },
});
