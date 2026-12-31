import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { useColors } from '@/lib/theme';
import type { Together } from './PeopleMarkers';
import { Sheet } from './Sheet';
import { Avatar } from './ui';

/** Tapping a group or a shared car: pick whose profile to open. */
export function TogetherSheet({ group, onClose }: { group: Together | null; onClose: () => void }) {
  const c = useColors();
  return (
    <Sheet visible={!!group} onClose={onClose} title={group?.title}>
      {group?.people.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          onPress={() => {
            onClose();
            router.push({ pathname: '/member/[id]', params: { id: p.id } });
          }}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, opacity: pressed ? 0.6 : 1 })}
        >
          <Avatar id={p.id} name={p.display_name} color={p.avatar_color} size={44} />
          <Text style={{ flex: 1, color: c.text, fontSize: 16, fontWeight: '700' }}>{p.display_name}</Text>
          <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
        </Pressable>
      ))}
    </Sheet>
  );
}
