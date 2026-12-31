/**
 * "What's new" popups with a guided tour. Add an entry to RELEASES for each
 * update worth explaining: a card opens when the app starts, and "Show me"
 * walks through the steps with an arrow pointing at the real buttons. People
 * can skip at any time; each release is shown once.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

export type TourStep = {
  /** TourTarget id to point at (none = a plain card in the middle) */
  target?: string;
  text: string;
  /** screen to open first (may use the family's data) */
  route?: (ctx: { otherMemberId?: string }) => string;
};
export type Release = { id: string; title: string; points: { icon: string; text: string }[]; steps: TourStep[] };

/** newest last */
export const RELEASES: Release[] = [
  {
    id: '2026-11-29-names',
    title: 'What’s new',
    points: [
      { icon: 'pencil', text: 'Rename anyone just for you: hold their name, then tap ⋮ → Change name' },
      { icon: 'location', text: 'Turning on location now asks right inside the app' },
      { icon: 'speedometer', text: 'Faster, smoother location updates' },
    ],
    steps: [
      { target: 'person-row', route: () => '/(tabs)', text: 'Hold down on someone’s name to open their profile.' },
      { target: 'member-menu', route: ({ otherMemberId }) => (otherMemberId ? `/member/${otherMemberId}` : '/(tabs)'), text: 'Tap ⋮ and choose Change name, e.g. “Mum”.' },
      { target: 'settings-location', route: () => '/settings/location', text: 'Tap here any time to turn location on. No need to dig through phone settings.' },
    ],
  },
  {
    id: '2026-12-02-flights',
    title: 'What’s new',
    points: [
      { icon: 'airplane', text: 'Flight mode: family get told when you take off and land' },
      { icon: 'chatbubble-ellipses', text: 'Quick messages in chat: “On my way”, “Running late” and more' },
      { icon: 'phone-portrait', text: 'Menu bar moved up, clear of your phone’s buttons' },
    ],
    steps: [
      {
        route: () => '/(tabs)',
        text: 'Flying? Nothing to switch on. Family Hub spots the flight by itself and tells your family when you take off and land, even if your phone was in airplane mode.',
      },
      { target: 'quick-messages', route: () => '/(tabs)/chat', text: 'Tap a quick message to send it to the family straight away.' },
    ],
  },
  {
    id: '2026-12-03-eta',
    title: 'What’s new',
    points: [
      { icon: 'time', text: 'Live ETA: see when someone will get home, to school or any address' },
      { icon: 'flag', text: 'You get a notification the moment they arrive' },
    ],
    steps: [
      {
        target: 'eta-button',
        route: ({ otherMemberId }) => (otherMemberId ? `/member/${otherMemberId}` : '/(tabs)'),
        text: 'Tap Live ETA, pick where they’re heading, and watch the minutes count down. Use Share my ETA on your own profile.',
      },
    ],
  },
  {
    id: '2026-12-04-private-chats',
    title: 'What’s new',
    points: [
      { icon: 'lock-closed', text: 'Private chats: message one person, only you two can see it' },
      { icon: 'build', text: 'Fixed “something went wrong” when opening Message' },
    ],
    steps: [{ target: 'chat-people', route: () => '/(tabs)/chat', text: 'Tap a name to chat privately, or Everyone for the family chat. “Message” on a profile opens it too.' }],
  },
  {
    id: '2026-12-21-reliability',
    title: 'What’s new',
    points: [
      { icon: 'location', text: 'More reliable location while the app is closed' },
      { icon: 'finger-print', text: 'Tap a person on the map to open their profile' },
      { icon: 'shield-checkmark', text: 'Fewer false “left home / arrived” alerts' },
    ],
    steps: [],
  },
  {
    id: '2026-12-22-sharing',
    title: 'What’s new',
    points: [
      { icon: 'pulse', text: 'Location sharing now repairs itself and shows its status in Settings' },
      { icon: 'navigate', text: 'More reliable updates when the app is closed' },
    ],
    steps: [],
  },
  {
    id: '2026-12-27-background',
    title: 'What’s new',
    points: [{ icon: 'navigate', text: 'Location keeps updating when the app is closed, including on newer Android phones' }],
    steps: [],
  },
  {
    id: '2026-12-28-native',
    title: 'What’s new',
    points: [
      { icon: 'navigate', text: 'New background location that starts itself again if your phone stops it' },
      { icon: 'volume-high', text: 'Ring a lost phone at full volume, even on silent (3 a day)' },
      { icon: 'alarm', text: 'No-show alerts: know if someone hasn’t arrived on time' },
      { icon: 'hourglass', text: 'Inactivity alerts: know if someone hasn’t moved or used their phone' },
    ],
    steps: [
      { target: 'ring-button', route: ({ otherMemberId }) => (otherMemberId ? `/member/${otherMemberId}` : '/(tabs)'), text: 'Can’t find their phone? Tap Ring. Either of you can stop it.' },
      { target: 'safety-alerts', route: ({ otherMemberId }) => (otherMemberId ? `/member/${otherMemberId}` : '/(tabs)'), text: 'Set no-show and inactivity alerts here. Only you see and get them.' },
    ],
  },
  {
    id: '2026-12-30-day-map',
    title: 'What’s new',
    points: [
      { icon: 'time', text: 'Day map: every stop and journey now shows its times' },
      { icon: 'options', text: 'Drag the slider to go through the day and see where they were' },
    ],
    steps: [{ target: 'day-map', route: ({ otherMemberId }) => (otherMemberId ? `/member/${otherMemberId}` : '/(tabs)'), text: 'Tap See the day, then drag the slider. Tap anything in the list to jump to it.' }],
  },
  {
    id: '2026-12-31-real-map',
    title: 'What’s new',
    points: [
      { icon: 'map', text: 'Zoom in for real aerial photos, with no white boxes or random pins' },
      { icon: 'people', text: 'The map opens on your neighbourhood instead of right up close' },
      { icon: 'time', text: 'Day map: see where someone went today, with times and a slider' },
    ],
    steps: [{ target: 'day-map', route: ({ otherMemberId }) => (otherMemberId ? `/member/${otherMemberId}` : '/(tabs)'), text: 'Tap See the day, then drag the slider. Tap anything in the list to jump to it.' }],
  },
  {
    id: '2026-12-31-events-photos',
    title: 'What’s new',
    points: [
      { icon: 'person-circle', text: 'Profile photos: add yours and it shows on everyone’s map' },
      { icon: 'calendar', text: 'Events: plan something once and the whole family sees it, with reminders' },
      { icon: 'sparkles', text: 'A cleaner, rounder look with less scrolling' },
    ],
    steps: [
      { target: 'open-settings', route: () => '/(tabs)', text: 'Your settings are here now. Tap it, then tap your picture to add a photo.' },
      { target: 'add-event', route: () => '/(tabs)/events', text: 'Tap Add to plan something. Everyone can say if they’re coming.' },
    ],
  },
  {
    id: '2026-12-31-rides',
    title: 'What’s new',
    points: [
      { icon: 'car', text: 'Driving shows as a car on the map. Travel together and you share one, until someone gets out' },
      { icon: 'train', text: 'Trains are recognised too' },
      { icon: 'notifications-off', text: 'No “started driving” alerts about people you’re in the car with' },
    ],
    steps: [],
  },
  {
    id: '2026-12-31-legs',
    title: 'What’s new',
    points: [
      { icon: 'bicycle', text: 'Walking, biking and driving are told apart better, even in one trip' },
      { icon: 'people', text: 'People in the same place show as one group. Tap it to see who' },
      { icon: 'car', text: 'Driving shows as a car, trains as a train, and you share one when you travel together' },
    ],
    steps: [],
  },
];

const SEEN_KEY = 'fh.releaseSeen.v1';

type State = { release: Release | null; touring: boolean; step: number };
let state: State = { release: null, touring: false, step: 0 };
const ls = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  ls.forEach((l) => l());
};
export const tourStore = {
  get: () => state,
  subscribe: (l: () => void) => {
    ls.add(l);
    return () => ls.delete(l);
  },
};
export const useTour = () => useSyncExternalStore(tourStore.subscribe, tourStore.get);

let checked = false;
/** Call once the app is ready: opens the card for the newest release not seen yet. */
export async function showWhatsNewIfNeeded(isFreshInstall: boolean) {
  if (checked) return;
  checked = true;
  const latest = RELEASES[RELEASES.length - 1];
  const seen = await AsyncStorage.getItem(SEEN_KEY).catch(() => null);
  if (seen === latest.id) return;
  if (seen == null && isFreshInstall) {
    // brand new install: they haven't missed anything
    await AsyncStorage.setItem(SEEN_KEY, latest.id).catch(() => undefined);
    return;
  }
  set({ release: latest, touring: false, step: 0 });
}

function markSeen() {
  if (state.release) AsyncStorage.setItem(SEEN_KEY, state.release.id).catch(() => undefined);
}
export const startTour = () => set({ touring: true, step: 0 });
export const nextStep = () => {
  if (!state.release) return;
  if (state.step + 1 >= state.release.steps.length) return endTour();
  set({ step: state.step + 1 });
};
export function endTour() {
  markSeen();
  set({ release: null, touring: false, step: 0 });
}
