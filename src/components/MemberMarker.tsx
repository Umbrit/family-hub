import { Ionicons } from '@expo/vector-icons';
import { memo, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Marker } from 'react-native-maps';
import type { Member } from '@/lib/types';
import { Avatar } from './ui';

function MemberMarkerBase({ member, onPress, stale }: { member: Member; onPress: () => void; stale: boolean }) {
  const l = member.location!;
  // Render custom view once, then stop tracking for smooth map performance.
  const [track, setTrack] = useState(true);
  const key = `${member.display_name}|${member.avatar_color}|${l.is_driving}|${stale}|${Math.round((l.battery ?? 1) * 10)}`;
  useEffect(() => {
    setTrack(true);
    const t = setTimeout(() => setTrack(false), 600);
    return () => clearTimeout(t);
  }, [key]);

  const lowBattery = l.battery != null && l.battery >= 0 && l.battery <= 0.15 && !l.is_charging;
  return (
    <Marker
      coordinate={{ latitude: l.lat, longitude: l.lng }}
      onPress={onPress}
      tracksViewChanges={track}
      anchor={{ x: 0.5, y: 1 }}
      title={member.display_name}
    >
      <View style={[styles.wrap, { opacity: stale ? 0.65 : 1 }]}>
        <View style={[styles.pin, { backgroundColor: member.avatar_color }]}>
          <Avatar name={member.display_name} color={member.avatar_color} size={40} ring="#fff" />
        </View>
        <View style={[styles.tail, { borderTopColor: member.avatar_color }]} />
        {l.is_driving && (
          <View style={[styles.badge, { backgroundColor: '#4F46E5' }]}>
            <Ionicons name="car" size={11} color="#fff" />
          </View>
        )}
        {lowBattery && (
          <View style={[styles.badge, { backgroundColor: '#EF4444', left: -2, right: undefined }]}>
            <Ionicons name="battery-dead" size={11} color="#fff" />
          </View>
        )}
      </View>
    </Marker>
  );
}

export const MemberMarker = memo(MemberMarkerBase);

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', width: 54, height: 60 },
  pin: { borderRadius: 24, padding: 2, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  tail: { width: 0, height: 0, borderLeftWidth: 7, borderRightWidth: 7, borderTopWidth: 9, borderLeftColor: 'transparent', borderRightColor: 'transparent', marginTop: -2 },
  badge: { position: 'absolute', top: 0, right: -2, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
});
