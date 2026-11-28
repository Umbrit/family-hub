import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Modal, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useColors } from '@/lib/theme';

/** Floating menu that drops down from a point on screen (e.g. under a button). */
export function Dropdown({
  visible,
  onClose,
  position,
  width = 300,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  position: Pick<ViewStyle, 'top' | 'left' | 'right'>;
  width?: number;
  children: ReactNode;
}) {
  const c = useColors();
  const [mounted, setMounted] = useState(visible);
  const [a] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (visible) {
      setMounted(true);
      Animated.spring(a, { toValue: 1, useNativeDriver: true, damping: 20, stiffness: 300, mass: 0.7 }).start();
    } else if (mounted) {
      Animated.timing(a, { toValue: 0, duration: 140, useNativeDriver: true }).start(() => setMounted(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(10,12,24,0.22)', opacity: a }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
      </Animated.View>
      <Animated.View
        style={[
          styles.card,
          position,
          {
            width,
            backgroundColor: c.card,
            borderColor: c.border,
            opacity: a,
            transform: [
              { translateY: a.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
              { scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
            ],
          },
        ]}
      >
        <View style={{ borderRadius: 20, overflow: 'hidden' }}>{children}</View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
});
