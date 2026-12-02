import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { checkDevice, forgetDevice, keepAsSecondPhone, useDevice, switchToThisPhone } from '@/lib/device';
import { getAndReportNow, startSharing } from '@/lib/location';
import { errorMessage } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { Sheet } from './Sheet';
import { Button } from './ui';

/**
 * Two phones on one account: the choice when a second phone signs in, and the
 * one-tap "Use this phone" button on the phone that's on standby.
 */
export function DeviceSwitch() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { session, signOut } = useAuth();
  const uid = session?.user.id;
  const { state, activeLabel, askChoice } = useDevice();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!uid) return;
    checkDevice(uid);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') checkDevice(uid);
    });
    return () => sub.remove();
  }, [uid]);

  // replaced by another phone: quietly sign this one out
  useEffect(() => {
    if (state !== 'removed' || !uid) return;
    forgetDevice(uid).then(() => signOut());
    ui.notice('Signed out', `Your account is now used on another phone.`, 'phone-portrait');
  }, [state, uid, signOut]);

  const take = async (replace: boolean) => {
    if (!uid) return;
    setBusy(true);
    try {
      await switchToThisPhone(uid, replace);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      await startSharing(true).catch(() => undefined);
      await getAndReportNow().catch(() => undefined);
      ui.toast('Using this phone');
    } catch (e) {
      ui.error('Couldn’t switch', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const other = activeLabel ?? 'your other phone';

  return (
    <>
      <Sheet visible={askChoice} onClose={() => uid && keepAsSecondPhone(uid)} title="Already signed in on another phone">
        <Text style={{ color: c.textMuted, fontSize: 15, lineHeight: 21, marginBottom: 16 }}>
          Your location currently comes from {other}. Use this phone instead, or keep it as a second phone you can switch to with one tap.
        </Text>
        <View style={{ gap: 10, marginBottom: 6 }}>
          <Button title="Use this phone instead" icon="swap-horizontal" onPress={() => take(true)} loading={busy} />
          <Button title="Keep as a second phone" variant="secondary" onPress={() => uid && keepAsSecondPhone(uid)} disabled={busy} />
        </View>
      </Sheet>

      {state === 'standby' && !askChoice && (
        <View pointerEvents="box-none" style={[styles.wrap, { bottom: Math.max(insets.bottom, 8) + 6 + 68 }]}>
          <Pressable
            onPress={() => take(false)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Use this phone"
            style={({ pressed }) => [styles.pill, { backgroundColor: c.card, borderColor: c.border, opacity: pressed ? 0.85 : 1 }]}
          >
            <View style={[styles.icon, { backgroundColor: c.primary }]}>
              {busy ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="phone-portrait" size={18} color="#fff" />}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '800' }}>Use this phone</Text>
              <Text style={{ color: c.textMuted, fontSize: 12.5 }} numberOfLines={1}>
                Location is coming from {other}
              </Text>
            </View>
            <Ionicons name="swap-horizontal" size={20} color={c.primary} />
          </Pressable>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    paddingRight: 16,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
