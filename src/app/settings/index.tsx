import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Avatar, Card, Row, ToggleRow } from '@/components/ui';
import { getPermissionState, getSharingHealth, getUnrestricted } from '@/lib/location';
import { MAP_STYLES, useMapStyleId } from '@/lib/mapStyles';
import { useColors } from '@/lib/theme';
import { useToggleSharing } from '@/lib/useToggleSharing';
import { useAuth } from '@/state/auth';
import { useFamily } from '@/state/family';

export type Section = 'location' | 'notifications' | 'map' | 'help' | 'account';
const go = (section: Section) => router.push({ pathname: '/settings/[section]', params: { section } });

/** One short page; each row opens its own. */
export default function Settings() {
  const c = useColors();
  const { profile, session } = useAuth();
  const { circle, members } = useFamily();
  const mapStyle = useMapStyleId();
  const toggleSharing = useToggleSharing();
  const [fix, setFix] = useState(false); // something about location needs a tap

  useEffect(() => {
    const check = async () => {
      const [perm, health, free] = await Promise.all([getPermissionState(), getSharingHealth().catch(() => null), getUnrestricted().catch(() => null)]);
      setFix(perm !== 'granted' || free === false || (!!health && !health.serviceRunning));
    };
    check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => sub.remove();
  }, []);

  if (!profile) return null;
  const on = [profile.notify_low_battery, profile.notify_chat, profile.notify_drives].filter(Boolean).length;

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
      <Pressable onPress={() => router.push('/profile')} accessibilityRole="button" accessibilityLabel="Edit your photo and name" style={({ pressed }) => [styles.profile, { opacity: pressed ? 0.8 : 1 }]}>
        <View>
          <Avatar id={profile.id} name={profile.display_name} color={profile.avatar_color} size={92} />
          <View style={[styles.camera, { backgroundColor: c.primary, borderColor: c.bg }]}>
            <Ionicons name={profile.photo_at ? 'pencil' : 'camera'} size={15} color="#fff" />
          </View>
        </View>
        <Text style={{ color: c.text, fontSize: 22, fontWeight: '800', marginTop: 10, letterSpacing: -0.3 }} numberOfLines={1}>
          {profile.display_name}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 14, marginTop: 1 }} numberOfLines={1}>
          {session?.user.email ?? ''}
        </Text>
      </Pressable>

      <Card>
        <ToggleRow icon="location" title="Share my location" subtitle={profile.sharing_paused ? 'Paused for now' : undefined} value={!profile.sharing_paused} onChange={toggleSharing} />
      </Card>
      <Card>
        <Row icon="people" title={circle?.name ?? 'Circle'} subtitle={`${members.length} ${members.length === 1 ? 'person' : 'people'} · invite & manage`} onPress={() => router.push('/circle')} />
        <Row
          icon={fix ? 'alert-circle' : 'navigate'}
          iconColor={fix ? c.warning : undefined}
          title="Location & battery"
          subtitle={fix ? 'Needs a quick fix' : 'Working'}
          onPress={() => go('location')}
        />
        <Row icon="notifications" title="Notifications" subtitle={`${on} of 3 extras on`} onPress={() => go('notifications')} />
        <Row icon="map" title="Map & units" subtitle={MAP_STYLES.find((s) => s.id === mapStyle)?.label} onPress={() => go('map')} />
      </Card>
      <Card style={{ marginBottom: 0 }}>
        <Row icon="chatbubble-ellipses" title="Help & feedback" onPress={() => go('help')} />
        <Row icon="person-circle" title="Account & updates" onPress={() => go('account')} />
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  profile: { alignItems: 'center', paddingTop: 4, paddingBottom: 18 },
  camera: { position: 'absolute', right: -2, bottom: -2, width: 32, height: 32, borderRadius: 16, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
});
