import { Ionicons } from '@expo/vector-icons';
import { router, Stack } from 'expo-router';
import { FlatList, Pressable, Text, View } from 'react-native';
import { Avatar, Button, Card, Empty, type IconName } from '@/components/ui';
import { distance } from '@/lib/format';
import { useColors } from '@/lib/theme';
import { useFamily } from '@/state/family';

export default function Places() {
  const c = useColors();
  const { places, members } = useFamily();

  return (
    <>
      <Stack.Screen options={{ title: 'Places' }} />
      <FlatList
        data={places}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ padding: 16, flexGrow: 1 }}
        ListHeaderComponent={
          places.length > 0 ? (
            <Text style={{ color: c.textMuted, marginBottom: 12, fontSize: 14 }}>
              {"Unlimited places, always free. You'll be told when family arrive or leave — but never about people you're already with."}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          <Empty
            icon="location"
            title="Add your first place"
            body="Home, school, work, grandma's… Get an alert when someone arrives or leaves. Add as many as you like."
            action={<Button title="Add a place" icon="add" onPress={() => router.push({ pathname: '/place/[id]', params: { id: 'new' } })} />}
          />
        }
        renderItem={({ item: p }) => {
          const here = members.filter((m) => m.location?.place_id === p.id && !m.sharing_paused);
          return (
            <Pressable onPress={() => router.push({ pathname: '/place/[id]', params: { id: p.id } })}>
              <Card style={{ paddingVertical: 14, marginBottom: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name={p.icon as IconName} size={22} color={c.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>{p.name}</Text>
                    <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
                      {p.address ? `${p.address} · ` : ''}
                      {distance(p.radius)} radius
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row' }}>
                    {here.slice(0, 3).map((m, i) => (
                      <View key={m.id} style={{ marginLeft: i ? -10 : 0 }}>
                        <Avatar name={m.display_name} color={m.avatar_color} size={28} ring={c.card} />
                      </View>
                    ))}
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
                </View>
              </Card>
            </Pressable>
          );
        }}
        ListFooterComponent={
          places.length > 0 ? (
            <Button title="Add a place" icon="add" variant="secondary" onPress={() => router.push({ pathname: '/place/[id]', params: { id: 'new' } })} />
          ) : undefined
        }
      />
    </>
  );
}
