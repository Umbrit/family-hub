import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar, Button, Empty, PillButton, ScreenHeader, type IconName } from '@/components/ui';
import { distance } from '@/lib/format';
import { useColors } from '@/lib/theme';
import { useUnits } from '@/lib/units';
import { useFamily } from '@/state/family';

const newPlace = () => router.push({ pathname: '/place/[id]', params: { id: 'new' } });

export default function Places() {
  const c = useColors();
  useUnits(); // re-render when units change in Settings
  const { places, members } = useFamily();

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title="Places"
        subtitle={places.length ? `${places.length} ${places.length === 1 ? 'place' : 'places'}` : undefined}
        right={places.length ? <PillButton icon="add" label="Add" tone="solid" onPress={newPlace} /> : undefined}
      />
      <FlatList
        data={places}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, flexGrow: 1 }}
        ListEmptyComponent={
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <Empty
              icon="location"
              title="Add your first place"
              body="Home, school, work, grandma’s… get an alert when someone arrives or leaves."
              action={<Button title="Add a place" icon="add" onPress={newPlace} />}
            />
          </View>
        }
        renderItem={({ item: p }) => {
          const here = members.filter((m) => m.location?.place_id === p.id && !m.sharing_paused);
          return (
            <Pressable
              onPress={() => router.push({ pathname: '/place/[id]', params: { id: p.id } })}
              style={({ pressed }) => [styles.card, { backgroundColor: c.card, opacity: pressed ? 0.85 : 1 }]}
            >
              <View style={[styles.icon, { backgroundColor: c.primarySoft }]}>
                <Ionicons name={p.icon as IconName} size={24} color={c.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
                  {[p.address, `${distance(p.radius)} zone`].filter(Boolean).join(' · ')}
                </Text>
                {here.length > 0 && (
                  <View style={styles.hereRow}>
                    <View style={{ flexDirection: 'row' }}>
                      {here.slice(0, 4).map((m, i) => (
                        <View key={m.id} style={{ marginLeft: i ? -8 : 0 }}>
                          <Avatar name={m.display_name} color={m.avatar_color} size={24} ring={c.card} />
                        </View>
                      ))}
                    </View>
                    <Text style={{ color: c.accent, fontSize: 13, fontWeight: '700' }}>
                      {here.length === 1 ? `${here[0].display_name} is here` : `${here.length} here now`}
                    </Text>
                  </View>
                )}
              </View>
              <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
            </Pressable>
          );
        }}
        ListFooterComponent={
          places.length > 0 ? (
            <View style={[styles.note, { backgroundColor: c.primarySoft }]}>
              <Ionicons name="sparkles" size={18} color={c.primary} />
              <Text style={{ color: c.text, flex: 1, fontSize: 13.5, lineHeight: 19 }}>
                Smart alerts: people who arrive or leave together are never told about each other.
              </Text>
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 20, marginBottom: 10 },
  icon: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 17, fontWeight: '700' },
  hereRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  note: { flexDirection: 'row', gap: 10, alignItems: 'center', padding: 14, borderRadius: 16, marginTop: 6 },
});
