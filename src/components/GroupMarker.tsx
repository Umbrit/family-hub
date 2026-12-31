import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { joinNames } from '@/lib/format';
import type { Spot } from '@/lib/spots';
import { MapMarker } from './FamilyMap';
import { Avatar } from './ui';

const FACE = 38;
const MAX = 4;

/** Several people in one spot: a bunch of faces in a single pin. */
function GroupMarkerBase({ spot, isStale, onPress }: { spot: Spot; isStale: (id: string) => boolean; onPress: () => void }) {
  const { people } = spot;
  const shown = people.length > MAX ? people.slice(0, MAX - 1) : people;
  return (
    <MapMarker coord={spot} anchor="bottom" onPress={onPress}>
      <View accessibilityLabel={`${joinNames(people.map((p) => p.display_name))} together`} style={styles.wrap}>
        <View style={[styles.bunch, { width: 2 * FACE + 8 }]}>
          {shown.map((p, i) => (
            <View key={p.id} style={{ marginLeft: i % 2 && i < shown.length ? -4 : 0, marginTop: i > 1 ? -4 : 0, opacity: isStale(p.id) ? 0.6 : 1 }}>
              <Avatar id={p.id} name={p.display_name} color={p.avatar_color} size={FACE} ring="#fff" />
            </View>
          ))}
          {people.length > shown.length && (
            <View style={styles.more}>
              <Text style={styles.moreText}>+{people.length - shown.length}</Text>
            </View>
          )}
        </View>
        <View style={styles.tail} />
      </View>
    </MapMarker>
  );
}

export const GroupMarker = memo(GroupMarkerBase);

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', padding: 2 },
  bunch: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', padding: 4, borderRadius: 24, backgroundColor: '#4F46E5' },
  tail: { width: 0, height: 0, borderLeftWidth: 8, borderRightWidth: 8, borderTopWidth: 10, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: '#4F46E5', marginTop: -2 },
  more: { width: FACE, height: FACE, marginLeft: -4, marginTop: -4, borderRadius: FACE / 2, borderWidth: 3, borderColor: '#fff', backgroundColor: '#312E81', alignItems: 'center', justifyContent: 'center' },
  moreText: { color: '#fff', fontWeight: '800', fontSize: 13 },
});
