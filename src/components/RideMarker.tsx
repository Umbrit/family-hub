import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { joinNames } from '@/lib/format';
import type { Ride } from '@/lib/rides';
import { MapMarker } from './FamilyMap';
import { Avatar } from './ui';

const FACE = 34;
const MAX = 4;

/** A car (or train) with the faces of everyone in it looking out of the windows. */
function RideMarkerBase({ ride, onPress }: { ride: Ride; onPress: () => void }) {
  const { people, kind } = ride;
  const color = people.length === 1 ? people[0].avatar_color : '#4F46E5';
  const shown = people.length > MAX ? people.slice(0, MAX - 1) : people;
  const left = ride.heading != null && ride.heading > 180; // facing the way it's going
  const train = kind === 'train';
  return (
    <MapMarker coord={ride} anchor="bottom" onPress={onPress}>
      <View accessibilityLabel={`${joinNames(people.map((p) => p.display_name))} ${train ? 'on a train' : 'in a car'}`} style={styles.wrap}>
        <View style={[styles.cabin, train ? styles.carriage : styles.roof, { backgroundColor: color }]}>
          {shown.map((p) => (
            <Avatar key={p.id} id={p.id} name={p.display_name} color={p.avatar_color} size={FACE} ring="#fff" />
          ))}
          {people.length > shown.length && (
            <View style={styles.more}>
              <Text style={styles.moreText}>+{people.length - shown.length}</Text>
            </View>
          )}
        </View>
        <View style={[styles.body, train && styles.trainBody, { backgroundColor: color, flexDirection: left ? 'row' : 'row-reverse' }]}>
          <View style={styles.headlight} />
          {train && <View style={styles.stripe} />}
          <View style={styles.tail} />
        </View>
        <View style={[styles.wheels, train && { paddingHorizontal: 8 }]}>
          {(train ? [0, 1, 2, 3] : [0, 1]).map((i) => (
            <View key={i} style={train ? styles.trainWheel : styles.wheel} />
          ))}
        </View>
      </View>
    </MapMarker>
  );
}

export const RideMarker = memo(RideMarkerBase);

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingHorizontal: 2, paddingTop: 2 },
  cabin: { flexDirection: 'row', gap: 3, paddingTop: 4, paddingHorizontal: 7 },
  roof: { borderTopLeftRadius: 22, borderTopRightRadius: 22, marginHorizontal: 10 },
  carriage: { alignSelf: 'stretch', justifyContent: 'center', borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  body: { alignSelf: 'stretch', minWidth: 68, height: 16, marginTop: -1, borderRadius: 7, alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 3 },
  trainBody: { height: 12, minWidth: 60, borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  stripe: { flex: 1, height: 3, marginHorizontal: 5, borderRadius: 2, backgroundColor: '#ffffffB0' },
  headlight: { width: 6, height: 7, borderRadius: 3, backgroundColor: '#FDE68A' },
  tail: { width: 4, height: 7, borderRadius: 2, backgroundColor: '#F87171' },
  wheels: { alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, marginTop: -8 },
  wheel: { width: 15, height: 15, borderRadius: 8, backgroundColor: '#1F2937', borderWidth: 3, borderColor: '#fff' },
  trainWheel: { width: 9, height: 9, borderRadius: 5, marginTop: 5, backgroundColor: '#1F2937', borderWidth: 1.5, borderColor: '#fff' },
  more: { width: FACE, height: FACE, borderRadius: FACE / 2, backgroundColor: '#ffffff30', alignItems: 'center', justifyContent: 'center' },
  moreText: { color: '#fff', fontWeight: '800', fontSize: 13 },
});
