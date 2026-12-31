import { useState } from 'react';
import { Image, Modal, PanResponder, StyleSheet, Text, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cropOf, settle, shown, type Crop, type View2 } from '@/lib/crop';
import { Button } from './ui';

export type CropPhoto = { uri: string; width: number; height: number };

const spread = (e: GestureResponderEvent) => {
  const [a, b] = e.nativeEvent.touches;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
};

function makePan(get: () => View2, put: (v: View2) => void) {
  let from: View2 = { scale: 1, x: 0, y: 0 };
  let dx = 0;
  let dy = 0;
  let pinch = 0;
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      from = get();
      dx = dy = pinch = 0;
    },
    onPanResponderMove: (e, g) => {
      const two = e.nativeEvent.touches.length >= 2;
      if (two !== pinch > 0) {
        // a finger went down or up: carry on from where the photo is now
        from = get();
        dx = g.dx;
        dy = g.dy;
        pinch = two ? Math.max(1, spread(e)) : 0;
      }
      const z = two ? spread(e) / pinch : 1;
      put({ scale: from.scale * z, x: from.x * z + g.dx - dx, y: from.y * z + g.dy - dy });
    },
  });
}

/** Full-screen: drag and pinch the photo until the circle shows what you want. */
export function PhotoCropper({ photo, busy, onCancel, onDone }: { photo: CropPhoto; busy: boolean; onCancel: () => void; onDone: (c: Crop) => void }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const box = Math.min(width - 48, height - 320, 420);
  const [store] = useState(() => {
    let v: View2 = { scale: 1, x: 0, y: 0 };
    return { get: () => v, put: (n: View2) => (v = n) };
  });
  const [view, setView] = useState<View2>({ scale: 1, x: 0, y: 0 });
  const [pan] = useState(() =>
    makePan(store.get, (v) => {
      const next = settle(v, photo.width, photo.height, box);
      store.put(next);
      setView(next);
    }),
  );
  const s = shown(photo.width, photo.height, box, view.scale);
  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={onCancel}>
      <View style={[styles.page, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 20 }]}>
        <Text style={styles.title}>Move and zoom</Text>
        <View style={styles.middle} {...pan.panHandlers} accessibilityLabel="Drag to move, pinch to zoom">
          <View style={{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }}>
            <Image source={{ uri: photo.uri }} style={{ position: 'absolute', width: s.w, height: s.h, left: (box - s.w) / 2 + view.x, top: (box - s.h) / 2 + view.y }} />
            {/* dims everything outside the circle */}
            <View pointerEvents="none" style={{ position: 'absolute', width: box + 2000, height: box + 2000, borderRadius: box / 2 + 1000, borderWidth: 1000, borderColor: 'rgba(10,12,24,0.72)' }} />
            <View pointerEvents="none" style={{ position: 'absolute', width: box, height: box, borderRadius: box / 2, borderWidth: 3, borderColor: '#fff' }} />
          </View>
        </View>
        <View style={styles.buttons}>
          <Button title="Cancel" variant="ghost" color="#fff" onPress={onCancel} disabled={busy} style={{ flex: 1 }} />
          <Button title="Use photo" onPress={() => onDone(cropOf(view, photo.width, photo.height, box))} loading={busy} style={{ flex: 1.4 }} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#0B0F19' },
  title: { color: '#fff', fontSize: 20, fontWeight: '800', textAlign: 'center', zIndex: 1 },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  buttons: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingTop: 12 },
});
