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
| 🔊 **Ring a phone** | Rings at full volume even on silent, 3 times a day per person |
| ⏰ **No-show & inactivity alerts** | Know if someone hasn't arrived on time, or hasn't moved or used their phone for hours |
| 🌙 Dark mode, battery-saver mode, offline queue (no lost arrivals in tunnels), in-app account deletion |

### How background location works (Android)

`modules/family-location` is a native service in its own `:location` process with no React Native in it. It takes the fixes, saves them on the phone, uploads them, shows family alerts and rings the phone. If Android ends it, any of these brings it back: Android itself, an exact alarm every minute, a geofence, low-rate location updates from Play services, a 15-minute job, start-up, or an app update. The one exception is **Force stop** in Android settings: nothing runs until the app is opened.

It signs in with a per-phone key (`device_key` / `device_sync`), not the user's session. Its trail, including why Android ended it, is in the `device_log` table for 7 days.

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

## Getting it (free, no setup)

**Website:** <https://umbrit.github.io/family-hub>. Tap *Download for Android* and install.
Open the app → create an account → **Start a new family** or enter a **6-digit family code**.

**Inviting family:** Map → *Invite family* → *Share invite link*. Tapping the link opens the app and joins them (or takes them to the download page first). Codes last 7 days; anyone in the family can get a new one.

Tip for Samsung/Xiaomi/OnePlus phones: Settings → Apps → Family Hub → Battery → **Unrestricted**, so location keeps updating in the background.

## How it's hosted (all free tiers)

| Piece | Where |
|---|---|
| Database, sign-in, alerts | Supabase project `kqwqbbtulmxiznullifs` (free plan, London) |
| Website, APK download, update files | GitHub Pages: `gh-pages` branch of this repo |
| Update check endpoint | Supabase edge function `supabase/functions/updates` |
| Maps | OpenFreeMap (OpenStreetMap) |

The server address and public key are baked in at build time from `.env` (git-ignored). Secrets live in `credentials/` (git-ignored, **back it up**): the APK signing key and the database password.

## Shipping updates

**Most changes (JS/TS, screens, logic):** silent, nobody reinstalls.
```bash
node scripts/publish.mjs
```
Phones download the new code in the background and switch to it the next time the app is reopened.

**Native changes (new native module, permissions, app.config plugins):**
1. In `app.config.ts`, bump `RUNTIME_VERSION`, `VERSION_CODE` and `VERSION_NAME`.
2. Build the APK (below) and copy it to `./family-hub.apk`.
3. `FH_NOTES="What's new" node scripts/publish.mjs`. The app shows "Update available" → one tap to install.

The signing key was replaced on 28 Dec 2026 (version 1.2.0), so 1.1.0 has to be uninstalled first. While anyone is still on 1.1.0, publish with `FH_ANNOUNCE_CODE=2` so it isn't offered an update that can't install. Newer apps then aren't prompted about a new APK either, so drop it once everyone has moved.

**Database changes:** run the SQL in Supabase's SQL editor (or the Management API) and add it to `supabase/migrations/`.

### Building the APK
Requires JDK 17+, the Android SDK (platform 37, build-tools 37, NDK 27.1) and Node 20+.
```bash
npm install
npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease \
  $(grep -v '^#' ../credentials/keystore.properties | sed 's/^/-P/') \
  -PreactNativeArchitectures=arm64-v8a,armeabi-v7a
cp app/build/outputs/apk/release/app-release.apk ../family-hub.apk
```

### Free-tier limits
Supabase free: 500 MB database, 5 GB bandwidth/month, 500k edge function calls/month. That's plenty for a family. Location history is kept 30 days, drives 90 days. Forgot-password emails need a free SMTP provider (Authentication → Emails → SMTP). Until then, reset a password in Supabase → Authentication → Users.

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
