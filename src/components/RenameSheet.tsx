import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Button } from '@/components/ui';
import { errorMessage } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useFamily } from '@/state/family';
import { Sheet } from './Sheet';

/** Rename someone just for you, e.g. "Mum". */
export function RenameSheet({ memberId, onClose }: { memberId: string | null; onClose: () => void }) {
  const c = useColors();
  const { memberById, setNickname } = useFamily();
  const m = memberById(memberId);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (memberId) setText(m?.display_name ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  const save = async (name: string | null) => {
    if (!memberId) return;
    setBusy(true);
    try {
      await setNickname(memberId, name);
      onClose();
      ui.toast(name ? `Now showing as ${name.trim()}` : 'Back to their own name');
    } catch (e) {
      ui.error('Couldn’t save', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={!!memberId} onClose={onClose} title="Change name" subtitle="Only you see this name">
      <TextInput
        value={text}
        onChangeText={setText}
        autoFocus
        maxLength={40}
        placeholder="e.g. Mum"
        placeholderTextColor={c.textMuted}
        onSubmitEditing={() => text.trim() && save(text)}
        style={[styles.input, { backgroundColor: c.input, color: c.text }]}
      />
      <View style={{ gap: 10, marginTop: 14 }}>
        <Button title="Save" onPress={() => save(text)} loading={busy} disabled={!text.trim()} />
        {m && m.real_name !== m.display_name && (
          <Button title={`Use their own name (${m.real_name})`} variant="secondary" onPress={() => save(null)} disabled={busy} />
        )}
      </View>
      <Text style={{ height: 8 }} />
    </Sheet>
  );
}

const styles = StyleSheet.create({ input: { borderRadius: 14, paddingHorizontal: 14, height: 52, fontSize: 17 } });
