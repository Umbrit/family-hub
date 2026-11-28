import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { MAP_STYLES, setMapStyle, useMapStyleId, type MapStyleId } from '@/lib/mapStyles';
import { useColors } from '@/lib/theme';
import { Sheet } from './Sheet';

const THUMBS: Record<MapStyleId, number> = {
  standard: require('../../assets/map-styles/standard.jpg'),
  satellite: require('../../assets/map-styles/satellite.jpg'),
  light: require('../../assets/map-styles/light.jpg'),
  dark: require('../../assets/map-styles/dark.jpg'),
};

/** Picker for Standard / Satellite / Light / Dark. Remembered on this phone. */
export function MapTypeSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const c = useColors();
  const current = useMapStyleId();
  return (
    <Sheet visible={visible} onClose={onClose} title="Map type">
      <View style={styles.grid}>
        {MAP_STYLES.map((s) => {
          const on = s.id === current;
          return (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => {
                Haptics.selectionAsync().catch(() => undefined);
                setMapStyle(s.id);
                onClose();
              }}
              style={({ pressed }) => [styles.cell, { opacity: pressed ? 0.85 : 1 }]}
            >
              <View style={[styles.thumbWrap, { borderColor: on ? c.primary : c.border, borderWidth: on ? 3 : StyleSheet.hairlineWidth }]}>
                <Image source={THUMBS[s.id]} style={styles.thumb} resizeMode="cover" />
                {on && (
                  <View style={[styles.check, { backgroundColor: c.primary }]}>
                    <Ionicons name="checkmark" size={16} color="#fff" />
                  </View>
                )}
              </View>
              <Text style={[styles.label, { color: on ? c.primary : c.text }]}>{s.label}</Text>
              <Text style={[styles.hint, { color: c.textMuted }]}>{s.hint}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.credit, { color: c.textMuted }]}>Maps © OpenStreetMap contributors · Satellite © Esri</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  cell: { width: '48%' },
  thumbWrap: { borderRadius: 18, overflow: 'hidden', aspectRatio: 1.5 },
  thumb: { width: '100%', height: '100%' },
  check: { position: 'absolute', top: 8, right: 8, width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 15, fontWeight: '800', marginTop: 8 },
  hint: { fontSize: 13, marginTop: 1 },
  credit: { fontSize: 11, textAlign: 'center', marginTop: 18 },
});
