import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { MAP_STYLES, setMapStyle, useMapNight, useMapStyleId, type MapStyleId } from '@/lib/mapStyles';
import { useColors } from '@/lib/theme';
import { Sheet } from './Sheet';

const THUMBS: Record<MapStyleId, number> = {
  auto: require('../../assets/map-styles/auto.jpg'),
  standard: require('../../assets/map-styles/standard.jpg'),
  satellite: require('../../assets/map-styles/satellite.jpg'),
};

/** Picker for Auto / Standard / Satellite. Day & night switch by themselves. */
export function MapTypeSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const c = useColors();
  const current = useMapStyleId();
  const night = useMapNight();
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
                    <Ionicons name="checkmark" size={14} color="#fff" />
                  </View>
                )}
              </View>
              <Text style={[styles.label, { color: on ? c.primary : c.text }]}>{s.label}</Text>
              <Text style={[styles.hint, { color: c.textMuted }]} numberOfLines={2}>
                {s.hint}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={[styles.note, { backgroundColor: c.input }]}>
        <Ionicons name={night ? 'moon' : 'sunny'} size={18} color={c.primary} />
        <Text style={{ color: c.text, flex: 1, fontSize: 13.5, lineHeight: 19 }}>
          {night ? 'Night map is on' : 'Day map is on'}. It switches by itself at sunset and sunrise, or when your phone is in dark mode.
        </Text>
      </View>
      <Text style={[styles.credit, { color: c.textMuted }]}>Maps © OpenStreetMap contributors · OpenFreeMap · Imagery © Esri</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', justifyContent: 'space-between' },
  cell: { width: '31.5%' },
  thumbWrap: { borderRadius: 18, overflow: 'hidden', aspectRatio: 1 },
  thumb: { width: '100%', height: '100%' },
  check: { position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 15, fontWeight: '800', marginTop: 8 },
  hint: { fontSize: 12.5, marginTop: 1, lineHeight: 16 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, marginTop: 18 },
  credit: { fontSize: 11, textAlign: 'center', marginTop: 12 },
});
