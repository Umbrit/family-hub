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

- **App**: Expo SDK 58, React Native 0.88, Expo Router, TypeScript. `src/app` (screens), `src/lib` (location task, alerts, formatting), `src/state` (auth + circle state with realtime).
- **Backend**: Supabase free tier (Postgres, Auth, Realtime, `pg_cron`, `pg_net`). All logic is in one SQL file: `supabase/migrations/20261127000000_family_hub.sql`. No servers to run.
- **Maps**: MapLibre + [OpenFreeMap](https://openfreemap.org) (OpenStreetMap data). No API key, no account, no card.
- **Alerts**: on Android the always-on location service checks for new family alerts every ~30 s and shows them as normal notifications, so **no Firebase or Expo account is needed**. If you later configure Expo push (`EAS_PROJECT_ID` + FCM), real push takes over automatically.

## Completely free setup (Android APK)

Costs nothing and needs no credit card anywhere.

### 1. Create your family's server (≈10 min, once)
1. Sign up at <https://supabase.com> (free, no card) → **New project**. Pick a region near you and save the database password somewhere.
2. Open **SQL Editor → New query**, paste the **entire** contents of `supabase/migrations/20261127000000_family_hub.sql`, click **Run**. It should say *Success*.
3. **Authentication → Sign In / Providers → Email**: turn **off** "Confirm email" and save.
   (Supabase's free built-in email only reaches your own team's addresses, so with confirmation on, family members couldn't finish signing up.)
4. **Project Settings → API**: you'll need the **Project URL** and the **anon public** key (or **publishable** key).

### 2. Install the app
1. Copy `family-hub.apk` to your Android phone (USB, Google Drive, email to yourself…), then open it.
2. Android asks to allow installing from that app ("Install unknown apps"). Allow it. If Play Protect warns that it doesn't recognise the developer, tap **More details → Install anyway**. That is expected for any app not from the Play Store.
3. Open Family Hub → **Enter server details** → paste the Project URL and anon key → **Connect**.
4. Create your account → **Create a new circle** → allow location **"Allow all the time"** and notifications.
5. On phones with aggressive battery savers (Samsung, Xiaomi, OnePlus…): **Settings → Apps → Family Hub → Battery → Unrestricted**. Otherwise the phone may stop location sharing in the background.

### 3. Add your family
In the app: **Map → Invite family** (or More → Circle) → **Share invite**. The message contains the circle code and a **setup code**.
Each family member installs the same APK, copies the message, opens the app and taps **Paste setup code**, then creates an account and joins with the circle code.

### Updating the app later
Updates must be signed with the same key. The key is in `credentials/` (not in git). **Back that folder up.** If it's lost, everyone has to uninstall and reinstall.

### Building the APK yourself
Requires JDK 17+, the Android SDK (platform 37, build-tools 37, NDK 27.1) and Node 20+.
```bash
npm install
npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease \
  $(grep -v '^#' ../credentials/keystore.properties | sed 's/^/-P/') \
  -PreactNativeArchitectures=arm64-v8a,armeabi-v7a
# → android/app/build/outputs/apk/release/app-release.apk
```
To bake the server into the APK (so nobody has to enter it), create `.env` with `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` before building.

### Password reset emails
Supabase's built-in mailer only delivers to your own Supabase team's addresses. For "Forgot password" to work for everyone, add a free SMTP provider (e.g. Brevo or Resend free tier) under **Authentication → Emails → SMTP Settings**, and add `familyhub://**` under **Authentication → URL Configuration → Redirect URLs**. Until then, a family admin can reset a password in the Supabase dashboard (**Authentication → Users**).

### Free-tier limits (plenty for a family)
Supabase free: 500 MB database, 50k monthly users, 5 GB bandwidth/month. Location history is kept 30 days and drives 90 days, so a family of 6 uses roughly 50–100 MB. Free projects pause after 7 days with **no** activity. A family app reports location constantly, so it stays awake.

## Optional: iPhone / app stores (not free)
iPhones can't install APKs. iOS needs the App Store or TestFlight (Apple Developer Program, $99/year). Play Store publishing is a one-time $25. For those, use EAS Build: `npx eas-cli@latest build --profile production`. Background location store-review notes: see PRIVACY.md and the Google Play "background location" declaration.

## Tests
```bash
npm run typecheck
npx expo lint
npm run test:backend   # needs a local PostgreSQL; runs the real migration + 50 family-scenario checks
```

## Tunables
Detection thresholds (drive start speed, grouping window, co-travel distance, etc.) are in `fh_setting()` at the top of the migration.
