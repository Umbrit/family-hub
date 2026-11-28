// Interaction screenshots from the web preview (demo data). node scripts/shots-interactive.cjs <outDir>
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2] || 'build/shots';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: Number(process.env.SCALE || 1), isMobile: true, hasTouch: true, geolocation: { latitude: 51.4613, longitude: -0.3037 }, permissions: ['geolocation'] });
  await ctx.addInitScript(() => { localStorage.setItem('fh.permissionsDone', '1'); localStorage.setItem('fh.activeCircle', 'c-fam'); });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  const go = async (path) => { await p.goto('http://localhost:8090' + path, { waitUntil: 'networkidle' }).catch(() => {}); await p.waitForTimeout(3000); };
  const shot = async (n) => { await p.waitForTimeout(700); await p.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
  const tap = async (label) => { await p.getByLabel(label, { exact: true }).first().click(); };

  await go('/');
  await tap('Switch circle'); await shot('i-circle-dropdown');
  await p.mouse.click(340, 700); await p.waitForTimeout(500);
  await tap('Map type'); await shot('i-map-type');
  await p.getByText('Satellite', { exact: true }).first().click(); await p.waitForTimeout(4000); await shot('i-satellite');
  await p.getByText('Check in', { exact: true }).first().click(); await shot('i-checkin');
  await p.keyboard.press('Escape');
  await go('/list/l1');
  await tap('List options'); await shot('i-list-actions');
  await p.getByText('Delete list', { exact: true }).first().click(); await shot('i-confirm');
  await go('/circle');
  await p.getByText('Copy code', { exact: true }).first().click(); await p.waitForTimeout(300); await shot('i-toast');
  if (errs.length) console.log('PAGE ERRORS', [...new Set(errs)].slice(0, 8));
  await b.close();
})();
