#!/usr/bin/env node
/**
 * Publishes the Family Hub website + a silent over-the-air update.
 *
 *   node scripts/publish.mjs            # website + OTA update for current code
 *   node scripts/publish.mjs --no-ota   # website / version.json only
 *
 * Everything goes to the gh-pages branch of the GitHub repo (free GitHub Pages).
 * Phones running the same runtimeVersion pick up the new code automatically.
 * When native code changes, bump RUNTIME_VERSION + FH_VERSION_CODE in app.config.ts,
 * build a new APK, copy it to ./family-hub.apk and run this script again.
 */
import { execSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SITE = 'https://umbrit.github.io/family-hub';
const REPO = process.env.FH_REPO ?? 'https://github.com/Umbrit/family-hub.git';
const OUT = join(ROOT, 'build', 'pages');
const sh = (cmd, opts = {}) => execSync(cmd, { cwd: ROOT, stdio: 'inherit', ...opts });
const shOut = (cmd) => execSync(cmd, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', json: 'application/json',
  mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4',
};
const b64url = (buf) => createHash('sha256').update(buf).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const md5 = (buf) => createHash('md5').update(buf).digest('hex');

const config = JSON.parse(shOut('npx expo config --type public --json'));
const runtime = String(config.runtimeVersion);
const versionCode = config.android?.versionCode ?? 1;
const versionName = config.version;

// --no-ota must not wipe the update that is already live: keep the last published one
const noOta = process.argv.includes('--no-ota');
const KEEP = join(ROOT, 'build', 'updates-keep');
rmSync(KEEP, { recursive: true, force: true });
if (noOta && existsSync(join(OUT, 'updates'))) cpSync(join(OUT, 'updates'), KEEP, { recursive: true });
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(join(ROOT, 'site'), OUT, { recursive: true });
if (noOta) {
  if (existsSync(KEEP)) cpSync(KEEP, join(OUT, 'updates'), { recursive: true });
  else {
    console.error('Refusing --no-ota: no previously published update found in build/pages to keep (it would be removed from the site).');
    process.exit(1);
  }
}
writeFileSync(join(OUT, '.nojekyll'), '');

// the support reply page (site/reply) talks to the family server with the public anon key from .env
const dotenv = existsSync(join(ROOT, '.env')) ? readFileSync(join(ROOT, '.env'), 'utf8') : '';
const envVar = (k) => process.env[k] ?? dotenv.match(new RegExp(`^\\s*${k}\\s*=\\s*['"]?([^'"\\r\\n]+)`, 'm'))?.[1];
const replyPage = join(OUT, 'reply', 'index.html');
if (existsSync(replyPage)) {
  const url = envVar('EXPO_PUBLIC_SUPABASE_URL');
  const key = envVar('EXPO_PUBLIC_SUPABASE_ANON_KEY');
  if (!url || !key) console.warn('warning: EXPO_PUBLIC_SUPABASE_URL / _ANON_KEY missing; the support reply page will not work');
  else writeFileSync(replyPage, readFileSync(replyPage, 'utf8').replace('__SUPABASE_URL__', url).replace('__SUPABASE_ANON_KEY__', key));
}
// the APK is served straight from the website
const apk = join(ROOT, 'family-hub.apk');
if (existsSync(apk)) cpSync(apk, join(OUT, 'family-hub.apk'));
else console.warn('warning: family-hub.apk not found, the download button will not work');

// version.json drives the in-app "new APK available" prompt
const notes = process.env.FH_NOTES ?? '';
// FH_ANNOUNCE_CODE: keep the prompt quiet for older apps, e.g. when the signing key changed and
// they would have to be uninstalled first (installing over the top would fail)
const announceCode = Number(process.env.FH_ANNOUNCE_CODE ?? versionCode);
writeFileSync(
  join(OUT, 'version.json'),
  JSON.stringify({ versionCode: announceCode, versionName, runtimeVersion: runtime, url: `${SITE}/family-hub.apk`, notes }, null, 2),
);

if (!noOta) {
  const dist = join(ROOT, 'build', 'ota');
  rmSync(dist, { recursive: true, force: true });
  sh(`npx expo export --platform android --output-dir ${dist} --clear`);
  const meta = JSON.parse(readFileSync(join(dist, 'metadata.json'), 'utf8')).fileMetadata.android;
  const dest = join(OUT, 'updates', runtime, 'android');
  mkdirSync(dest, { recursive: true });
  cpSync(dist, dest, { recursive: true });
  const asset = (path, ext, contentType) => {
    const buf = readFileSync(join(dist, path));
    return { hash: b64url(buf), key: md5(buf), contentType, fileExtension: `.${ext}`, url: `${SITE}/updates/${runtime}/android/${path}` };
  };
  const launch = asset(meta.bundle, 'bundle', 'application/javascript');
  const manifest = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    runtimeVersion: runtime,
    launchAsset: launch,
    assets: meta.assets.map((a) => asset(a.path, a.ext, MIME[a.ext] ?? 'application/octet-stream')),
    metadata: {},
    extra: { expoClient: config },
  };
  writeFileSync(join(dest, 'manifest.json'), JSON.stringify(manifest));
  console.log(`OTA update ${manifest.id} for runtime ${runtime}: ${manifest.assets.length} assets`);
}

// push to gh-pages (fresh single-commit branch each time keeps the repo small)
sh('git init -q -b gh-pages', { cwd: OUT });
sh('git add -A', { cwd: OUT });
sh(`git -c user.name="Family Hub" -c user.email="noreply@familyhub.app" commit -q -m "Publish ${versionName} (${new Date().toISOString()})"`, { cwd: OUT });
sh(`git push -f ${REPO} gh-pages`, { cwd: OUT });
console.log(`Published → ${SITE}`);
if (!existsSync(join(OUT, 'version.json'))) process.exit(1);
