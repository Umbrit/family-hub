import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { RefreshControl, SectionList, View } from 'react-native';
import { EventCard } from '@/components/EventCard';
import { TourTarget } from '@/components/Tour';
import { Button, Empty, PillButton, ScreenHeader, SectionTitle } from '@/components/ui';
import { groupEvents, pastEvents } from '@/lib/events';
import { useColors } from '@/lib/theme';
import { useEvents } from '@/state/events';

const add = () => router.push('/event/edit');

export default function Events() {
  const c = useColors();
  const { events, loaded, reload } = useEvents();
  const [now, setNow] = useState(() => Date.now());
  const [past, setPast] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const coming = useMemo(() => groupEvents(events, now), [events, now]);
  const gone = useMemo(() => pastEvents(events, now), [events, now]);
  const sections = past && gone.length ? [...coming, { title: 'Past', data: gone }] : coming;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title="Events"
        right={
          <TourTarget id="add-event">
            <PillButton icon="add" label="Add" tone="solid" onPress={add} />
          </TourTarget>
        }
      />
      <SectionList
        sections={sections}
        keyExtractor={(e) => e.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, flexGrow: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={busy}
            tintColor={c.primary}
            colors={[c.primary]}
            onRefresh={async () => {
              setBusy(true);
              await reload();
              setBusy(false);
            }}
          />
        }
        ListEmptyComponent={
          loaded ? (
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Empty icon="calendar" title="Nothing planned yet" body="Birthdays, dinners, football… add it once and the whole family sees it." action={<Button title="Add an event" icon="add" onPress={add} />} />
            </View>
          ) : undefined
        }
        renderSectionHeader={({ section }) => <SectionTitle>{section.title}</SectionTitle>}
        renderItem={({ item }) => <EventCard event={item} now={now} />}
        ListFooterComponent={gone.length ? <Button title={past ? 'Hide past events' : 'Show past events'} variant="ghost" onPress={() => setPast(!past)} /> : undefined}
      />
    </View>
  );
}
