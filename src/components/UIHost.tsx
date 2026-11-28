import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/lib/theme';
import { uiStore, type ActionsOpts, type ConfirmOpts, type Toast } from '@/lib/ui';
import { Sheet } from './Sheet';
import type { IconName } from './ui';

/** Renders toasts, confirm dialogs and action sheets requested through `ui`. */
export function UIHost() {
  const s = useSyncExternalStore(uiStore.subscribe, uiStore.get);
  return (
    <>
      <ToastView toast={s.toast} />
      <ConfirmDialog opts={s.confirm} />
      <ActionSheet opts={s.actions} />
    </>
  );
}

function ToastView({ toast }: { toast: Toast | null }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState<Toast | null>(toast);
  const [a] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (toast) {
      setShown(toast);
      a.setValue(0);
      Animated.spring(a, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 260 }).start();
      if (toast.kind === 'error') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    } else {
      Animated.timing(a, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => setShown(null));
    }
  }, [toast, a]);

  if (!shown) return null;
  const color = shown.kind === 'error' ? c.danger : shown.kind === 'info' ? c.primary : c.accent;
  const icon: IconName = shown.kind === 'error' ? 'alert-circle' : shown.kind === 'info' ? 'information-circle' : 'checkmark-circle';
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.toastWrap,
        { top: insets.top + 8, opacity: a, transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }) }] },
      ]}
    >
      <Pressable onPress={uiStore.dismissToast} style={[styles.toast, { backgroundColor: c.card, borderColor: c.border }]}>
        <View style={[styles.toastIcon, { backgroundColor: color + '1F' }]}>
          <Ionicons name={icon} size={20} color={color} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.toastText, { color: c.text }]} numberOfLines={2}>
            {shown.message}
          </Text>
          {!!shown.detail && (
            <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }} numberOfLines={3}>
              {shown.detail}
            </Text>
          )}
        </View>
      </Pressable>
    </Animated.View>
  );
}

function ConfirmDialog({ opts }: { opts: (ConfirmOpts & { resolve: (ok: boolean) => void }) | null }) {
  const c = useColors();
  const [shown, setShown] = useState(opts);
  const [a] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (opts) {
      setShown(opts);
      a.setValue(0);
      Animated.spring(a, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 280, mass: 0.8 }).start();
    } else if (shown) {
      Animated.timing(a, { toValue: 0, duration: 140, useNativeDriver: true }).start(() => setShown(null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts]);

  if (!shown) return null;
  const tone = shown.destructive ? c.danger : c.primary;
  const icon: IconName = shown.icon ?? (shown.destructive ? 'trash' : 'help-circle');
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => uiStore.resolveConfirm(false)}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.dim, { opacity: a }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => shown.cancelLabel !== null && uiStore.resolveConfirm(false)} />
      </Animated.View>
      <View style={styles.center} pointerEvents="box-none">
        <Animated.View
          style={[
            styles.dialog,
            { backgroundColor: c.card, opacity: a, transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] },
          ]}
        >
          <View style={[styles.dialogIcon, { backgroundColor: tone + '1A' }]}>
            <Ionicons name={icon} size={28} color={tone} />
          </View>
          <Text style={[styles.dialogTitle, { color: c.text }]}>{shown.title}</Text>
          {!!shown.message && <Text style={[styles.dialogMsg, { color: c.textMuted }]}>{shown.message}</Text>}
          <View style={styles.dialogBtns}>
            {shown.cancelLabel !== null && (
              <Pressable
                onPress={() => uiStore.resolveConfirm(false)}
                style={({ pressed }) => [styles.btn, { backgroundColor: c.input, opacity: pressed ? 0.7 : 1 }]}
              >
                <Text style={[styles.btnText, { color: c.text }]}>{shown.cancelLabel ?? 'Cancel'}</Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => uiStore.resolveConfirm(true)}
              style={({ pressed }) => [styles.btn, { backgroundColor: tone, opacity: pressed ? 0.85 : 1 }]}
            >
              <Text style={[styles.btnText, { color: '#fff' }]}>{shown.confirmLabel ?? 'OK'}</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function ActionSheet({ opts }: { opts: (ActionsOpts & { resolve: (i: number | null) => void }) | null }) {
  const c = useColors();
  // keep showing the last options while the sheet animates closed
  const [last, setLast] = useState(opts);
  if (opts && opts !== last) setLast(opts);
  const o = opts ?? last;
  return (
    <Sheet visible={!!opts} onClose={() => uiStore.resolveActions(null)} title={o?.title} subtitle={o?.message}>
      <View style={{ gap: 4, marginTop: 2 }}>
        {o?.options.map((opt, i) => {
          const color = opt.destructive ? c.danger : c.text;
          return (
            <Pressable
              key={opt.label}
              onPress={() => uiStore.resolveActions(i)}
              style={({ pressed }) => [styles.action, { backgroundColor: pressed ? c.input : 'transparent' }]}
            >
              {!!opt.icon && (
                <View style={[styles.actionIcon, { backgroundColor: (opt.destructive ? c.danger : c.primary) + '14' }]}>
                  <Ionicons name={opt.icon} size={20} color={opt.destructive ? c.danger : c.primary} />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color }}>{opt.label}</Text>
                {!!opt.hint && <Text style={{ fontSize: 13, color: c.textMuted, marginTop: 1 }}>{opt.hint}</Text>}
              </View>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => uiStore.resolveActions(null)}
          style={({ pressed }) => [styles.cancel, { backgroundColor: c.input, opacity: pressed ? 0.7 : 1 }]}
        >
          <Text style={{ fontSize: 16, fontWeight: '700', color: c.text }}>Cancel</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  toastWrap: { position: 'absolute', left: 16, right: 16, zIndex: 1000, elevation: 1000, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 480,
    width: '100%',
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  toastIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  toastText: { fontSize: 15, fontWeight: '700' },
  dim: { backgroundColor: 'rgba(10,12,24,0.5)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  dialog: { width: '100%', maxWidth: 360, borderRadius: 28, padding: 24, alignItems: 'center', elevation: 24 },
  dialogIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  dialogTitle: { fontSize: 19, fontWeight: '800', textAlign: 'center', letterSpacing: -0.2 },
  dialogMsg: { fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 8 },
  dialogBtns: { flexDirection: 'row', gap: 10, marginTop: 22, alignSelf: 'stretch' },
  btn: { flex: 1, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 16, fontWeight: '700' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, paddingHorizontal: 8, borderRadius: 14 },
  actionIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  cancel: { height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
});
