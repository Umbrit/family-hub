// Tiny static server with SPA fallback for the web preview: node scripts/serve-web.mjs build/web 8090
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const [root = 'build/web', port = '8090'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };
createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file = normalize(join(root, url));
  if (!file.startsWith(normalize(root))) return res.writeHead(403).end();
  if (!existsSync(file) || statSync(file).isDirectory()) {
    const html = existsSync(file + '.html') ? file + '.html' : join(root, 'index.html');
    file = html;
  }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(Number(port), () => console.log(`preview on http://localhost:${port}`));
