import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ACTIVITY, activityOf } from '@/lib/activity';
import type { Member } from '@/lib/types';
import { MapMarker } from './FamilyMap';
import { Avatar } from './ui';

function MemberMarkerBase({ member, onPress, stale, at }: { member: Member; onPress: () => void; stale: boolean; at?: { lat: number; lng: number } }) {
  const l = member.location!;
  const lowBattery = l.battery != null && l.battery >= 0 && l.battery <= 0.15 && !l.is_charging;
  const act = activityOf(l);
  const moving = act !== 'still' && !stale && !at;
  return (
    <MapMarker coord={at ?? { lat: l.lat, lng: l.lng }} anchor="bottom">
      <Pressable onPress={onPress} accessibilityLabel={member.display_name} style={[styles.wrap, { opacity: stale ? 0.65 : 1 }]}>
        <View style={[styles.pin, { backgroundColor: member.avatar_color }]}>
          <Avatar name={member.display_name} color={member.avatar_color} size={40} ring="#fff" />
        </View>
        <View style={[styles.tail, { borderTopColor: member.avatar_color }]} />
        {moving && (
          <View style={[styles.badge, { backgroundColor: '#4F46E5', right: -2 }]}>
            <Ionicons name={ACTIVITY[act].icon} size={11} color="#fff" />
          </View>
        )}
        {lowBattery && (
          <View style={[styles.badge, { backgroundColor: '#EF4444', left: -2 }]}>
            <Ionicons name="battery-dead" size={11} color="#fff" />
          </View>
        )}
      </Pressable>
    </MapMarker>
  );
}

export const MemberMarker = memo(MemberMarkerBase);

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', width: 54, height: 58 },
  pin: { borderRadius: 24, padding: 2, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  tail: { width: 0, height: 0, borderLeftWidth: 7, borderRightWidth: 7, borderTopWidth: 9, borderLeftColor: 'transparent', borderRightColor: 'transparent', marginTop: -2 },
  badge: { position: 'absolute', top: 0, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
});
