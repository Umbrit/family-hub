import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage, parseSetupCode, saveServerConfig } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { Button, Card, Field } from './ui';

const GUIDE_URL = 'https://supabase.com/dashboard/new';

/** First-launch screen: connect the app to the family's own free Supabase project. */
export function ServerSetup({ onDone }: { onDone: () => void }) {
  const c = useColors();
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(false);
  const incoming = Linking.useLinkingURL();

  const connect = async (u: string, k: string) => {
    setBusy(true);
    try {
      await saveServerConfig(u, k);
      onDone();
    } catch (e) {
      ui.error('Could not connect', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // opened from a familyhub://connect?u=…&k=… link
  useEffect(() => {
    const cfg = incoming ? parseSetupCode(incoming) : null;
    if (cfg) {
      setUrl(cfg.url);
      setKey(cfg.key);
      setManual(true);
    }
  }, [incoming]);

  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    const cfg = parseSetupCode(text ?? '');
    if (!cfg) {
      ui.notice(
        'No setup code found',
        'Copy the whole invite message your family sent you (it contains a line starting with FH1:), then tap Paste again.',
        'clipboard',
      );
      return;
    }
    await connect(cfg.url, cfg.key);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 24 }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: 'center', marginVertical: 20 }}>
            <Image source={require('../../assets/icon.png')} style={styles.logo} />
            <Text style={[styles.title, { color: c.text }]}>Welcome to Family Hub</Text>
            <Text style={[styles.body, { color: c.textMuted }]}>
              Your family&apos;s locations are stored on your family&apos;s own free server — not ours.
            </Text>
          </View>

          <Card style={{ paddingVertical: 16 }}>
            <Text style={[styles.h2, { color: c.text }]}>Joining your family?</Text>
            <Text style={[styles.body, { color: c.textMuted, textAlign: 'left' }]}>
              Copy the invite message they sent you, then tap below.
            </Text>
            <Button title="Paste setup code" icon="clipboard" onPress={paste} loading={busy && !manual} style={{ marginTop: 12 }} />
          </Card>

          <Card style={{ paddingVertical: 16 }}>
            <Text style={[styles.h2, { color: c.text }]}>Setting it up for the first time?</Text>
            <Text style={[styles.body, { color: c.textMuted, textAlign: 'left' }]}>
              1. Create a free project at supabase.com (no card needed).{'\n'}
              2. In its SQL Editor, run the Family Hub setup SQL.{'\n'}
              3. Paste the Project URL and anon key from Project Settings → API.
            </Text>
            {!manual ? (
              <>
                <Button title="Enter server details" variant="secondary" onPress={() => setManual(true)} style={{ marginTop: 12 }} />
                <Button title="Open supabase.com" variant="ghost" onPress={() => Linking.openURL(GUIDE_URL)} style={{ marginTop: 4 }} />
              </>
            ) : (
              <View style={{ marginTop: 12 }}>
                <Field label="Project URL" value={url} onChangeText={setUrl} placeholder="https://abcd1234.supabase.co" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
                <Field label="Anon / publishable key" value={key} onChangeText={setKey} placeholder="eyJhbGciOi… or sb_publishable_…" autoCapitalize="none" autoCorrect={false} multiline style={{ height: 80, paddingTop: 12 }} />
                <Button title="Connect" onPress={() => connect(url, key)} loading={busy} />
              </View>
            )}
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  logo: { width: 88, height: 88, borderRadius: 22, marginBottom: 14 },
  title: { fontSize: 26, fontWeight: '800', textAlign: 'center' },
  h2: { fontSize: 17, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22, marginTop: 6, textAlign: 'center' },
});
