# Family Hub

A free, ad-free family location app for iOS and Android: a Life360 alternative with **unlimited place alerts** and **smart "together" detection**.

## Features

| | |
|---|---|
| 🗺️ **Live family map** | Everyone in your circle, updated continuously in the background, with battery level, driving status and "last updated" |
| 📍 **Unlimited places** | As many places as you like, each with a custom radius and icon. Detection runs on the server, so the phone's 20-geofence limit on iOS doesn't apply |
| 🚗 **Together detection** | If people arrive or leave **together** (same car, or the same moment), they are **not** alerted about each other. Everyone else gets **one** combined alert: *"Ava & Mom arrived at Home together"* |
| 🔕 **Per-person alert control** | For each place, choose whose arrivals/departures you're told about |
| 🧭 **Drive history** | Automatic drive detection, distance, duration, top speed, and **who was in the car** |
| 🕓 **7-day timeline** | Route on the map plus arrivals and departures for each day |
| 🚨 **SOS** | 5-second cancellable countdown, then an urgent alert with your location to everyone |
| ✅ **Check-ins & pings** | "I'm here, all good". Or ask someone to check in |
| 💬 **Family chat** | Real-time circle chat with push notifications |
| 🛒 **Shared lists** | Groceries, chores, packing: live-synced checklists |
| 🔋 **Low-battery alerts** | Family is told when a phone drops below 15% |
| ⏸️ **Pause sharing** | Members can pause; the family sees "Location sharing paused" |
| 👨‍👩‍👧 **Multiple circles** | Family, grandparents, carpool… Join with a 6-character code |
| 🌙 Dark mode, battery-saver mode, offline queue (no lost arrivals in tunnels), in-app account deletion |

### How "together" detection works

Every location point goes into `location_history`. When someone crosses a place boundary, an event is **held for ~60 seconds** (`flush_place_events`, run every 30 s by `pg_cron`) so companions' phones can report too. Then:

1. Events at the same place, in the same direction, within 2 minutes form a **group**.
2. Anyone whose moving GPS track matched the arriver's (≥60% of points within 200 m / 90 s over the last 15 minutes) is added as a **companion**. Their own late-arriving event is muted for 15 minutes, so a lagging phone never causes a duplicate.
3. **One** alert goes to every circle member **not** in the group.

Dad at home + Mom & Ava drive home together → only Dad is notified, once. Mom and Ava hear nothing about each other.
Dad at home + Mom drives home alone → Dad is notified. This is covered by automated tests (`supabase/tests/scenarios.sql`).

## Architecture

- **App**: Expo SDK 58, React Native 0.88, Expo Router, TypeScript. `src/app` (screens), `src/lib` (location task, push, formatting), `src/state` (auth + circle state with realtime).
- **Backend**: Supabase (Postgres, Auth, Realtime, `pg_cron`, `pg_net`). All logic is in one migration: `supabase/migrations/20261127000000_family_hub.sql`. There are no servers to run; it fits Supabase's free tier.
- **Push**: Expo Push Service, sent directly from Postgres via `pg_net`.
- **Maps**: Apple Maps on iOS (no key), Google Maps on Android (free key).

## Setup (about 20 minutes)

### 1. Backend: Supabase (free)
1. Create a project at <https://supabase.com>.
2. **SQL Editor → New query**, paste the whole of `supabase/migrations/20261127000000_family_hub.sql`, and run it.
   (Or with the CLI: `npx supabase init && npx supabase link --project-ref <ref> && npx supabase db push`.)
3. **Authentication → URL Configuration → Redirect URLs**: add `familyhub://**` (used by sign-up confirmation and password-reset links).
4. **Project Settings → API**: copy the Project URL and the `anon` public key.

### 2. App config
```bash
cp .env.example .env    # fill in EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY
npm install
npx eas-cli@latest login
npx eas-cli@latest init  # creates the EAS project; put the projectId in EAS_PROJECT_ID (.env)
```
- **Android maps key**: Google Cloud Console → enable *Maps SDK for Android* → create an API key → `GOOGLE_MAPS_API_KEY`. The free tier covers mobile map loads.
- Change `IOS_BUNDLE_ID` / `ANDROID_PACKAGE` to your own reverse-domain ID before publishing.
- Store the same variables in EAS (`npx eas-cli@latest env:create`) for cloud builds.

### 3. Run on your phone
Background location and push notifications need a **development build**. Expo Go doesn't support them.
```bash
npx eas-cli@latest build --profile development --platform android   # or ios
npx expo start --dev-client
```
Push notifications on Android need FCM credentials (`npx eas-cli@latest credentials`, see Expo's "Push notifications setup" guide). iOS push credentials are generated automatically by EAS.

### 4. Ship
```bash
npx eas-cli@latest build --profile production --platform all
npx eas-cli@latest submit --platform ios      # needs Apple Developer account ($99/yr)
npx eas-cli@latest submit --platform android  # needs Google Play account ($25 once)
```
Store review notes:
- **Google Play** requires a *background location* declaration and a short video showing the feature. Use: "Family Hub shares the user's location with family members they invite, including arrival/departure alerts while the app is closed."
- **Apple** requires a privacy policy URL (`PRIVACY.md` is a template; host it and set `EXPO_PUBLIC_PRIVACY_URL`) and supports in-app account deletion (Settings → Delete account ✅).

## Tests
```bash
npm run typecheck
npx expo lint
npm run test:backend   # needs a local PostgreSQL; runs the real migration + 47 family-scenario checks
```

## Tunables
Detection thresholds (drive start speed, grouping window, co-travel distance, etc.) are in `fh_setting()` at the top of the migration.
