import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from '@/components/ui';
import { useColors } from '@/lib/theme';

function icon(on: IconName, off: IconName) {
  function TabIcon({ color, focused }: { color: unknown; focused: boolean }) {
    return <Ionicons name={focused ? on : off} color={color as string} size={24} />;
  }
  return TabIcon;
}

export default function TabsLayout() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  // sit clear of the phone's own gesture bar / back-home buttons (plus a little extra)
  const bottom = Math.max(insets.bottom, 8) + 6;
  return (
    <Tabs
      screenOptions={{
        // every tab draws its own large header (ScreenHeader)
        headerShown: false,
        tabBarActiveTintColor: c.primary,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: { backgroundColor: c.card, borderTopWidth: 0, elevation: 0, height: 58 + bottom, paddingTop: 6, paddingBottom: bottom },
        tabBarLabelStyle: { fontSize: 11.5, fontWeight: '700', marginBottom: 2 },
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Map', tabBarLabel: 'Map', tabBarIcon: icon('map', 'map-outline') }} />
      <Tabs.Screen name="events" options={{ title: 'Events', tabBarLabel: 'Events', tabBarIcon: icon('calendar', 'calendar-outline') }} />
      <Tabs.Screen name="chat" options={{ title: 'Chat', tabBarLabel: 'Chat', tabBarIcon: icon('chatbubbles', 'chatbubbles-outline') }} />
      <Tabs.Screen name="lists" options={{ title: 'Lists', tabBarLabel: 'Lists', tabBarIcon: icon('checkbox', 'checkbox-outline') }} />
      <Tabs.Screen name="places" options={{ title: 'Places', tabBarLabel: 'Places', tabBarIcon: icon('location', 'location-outline') }} />
    </Tabs>
  );
}
