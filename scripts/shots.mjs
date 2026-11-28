// Screenshots of every screen from the web preview (demo data).
// Usage: node scripts/shots.mjs <outDir> [route ...]   (server must be running on :8090)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { mkdirSync } from 'node:fs';

const out = process.argv[2] ?? 'build/shots';
const scale = Number(process.env.SCALE ?? 1);
const dark = process.env.DARK === '1';
const routes = process.argv.slice(3).length
  ? process.argv.slice(3)
  : ['/', '/places', '/chat', '/lists', '/settings', '/member/u-dad', '/place/p-home', '/place/new', '/list/l1', '/activity', '/circle', '/profile'];
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({
  viewport: { width: 360, height: 800 },
  deviceScaleFactor: scale,
  colorScheme: dark ? 'dark' : 'light',
  geolocation: { latitude: 51.4613, longitude: -0.3037 },
  permissions: ['geolocation'],
  timezoneId: 'Europe/London',
  isMobile: true,
  hasTouch: true,
});
await ctx.addInitScript(() => {
  localStorage.setItem('fh.permissionsDone', '1');
  localStorage.setItem('fh.activeCircle', 'c-fam');
  if (window.__FH_MAPSTYLE) localStorage.setItem('fh.mapStyle.v2', window.__FH_MAPSTYLE);
});
if (process.env.MAPSTYLE) await ctx.addInitScript((s) => localStorage.setItem('fh.mapStyle.v2', s), process.env.MAPSTYLE);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
for (const r of routes) {
  await page.goto(`http://localhost:8090${r}`, { waitUntil: 'networkidle' }).catch(() => undefined);
  await page.waitForTimeout(Number(process.env.WAIT ?? 2500));
  const name = (r === '/' ? 'map' : r.replace(/^\//, '').replace(/[/[\]?=&]/g, '_')) + (dark ? '-dark' : '');
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name);
}
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 15).join('\n'));
await browser.close();
