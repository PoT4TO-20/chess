// Build the game into the portfolio site (demo-site), ready to commit there.
//
//   PowerShell:  $env:VITE_SERVER_URL='wss://your-server.onrender.com'; npm run build:site
//   bash:        VITE_SERVER_URL=wss://your-server.onrender.com npm run build:site
//
// Optional: SITE_GAME_DIR to build somewhere else
// (default: ../demo-site/public/games/chess next to this repo).

import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverUrl = process.env.VITE_SERVER_URL;
const outDir = resolve(process.env.SITE_GAME_DIR ?? join(root, '..', '..', 'demo-site', 'public', 'games', 'chess'));

if (!serverUrl || !/^wss?:\/\//.test(serverUrl)) {
  console.error('Set VITE_SERVER_URL to the game server first, e.g. wss://your-server.onrender.com');
  process.exit(1);
}
if (!existsSync(resolve(outDir, '..'))) {
  console.error(`Can't find ${resolve(outDir, '..')}. Set SITE_GAME_DIR to the site's public/games/chess folder.`);
  process.exit(1);
}
if (serverUrl.startsWith('ws://') && !/localhost|127\.0\.0\.1/.test(serverUrl)) {
  console.warn('Warning: ws:// (not wss://) will be blocked on an https site.');
}

console.log(`Game server: ${serverUrl}`);
console.log(`Building into: ${outDir}\n`);

await build({ root, build: { outDir, emptyOutDir: true } });
copyFileSync(join(root, 'site', 'cover.webp'), join(outDir, 'cover.webp'));

console.log(`\nDone. In the site repo, check the changes in public/games/chess/, then commit and push.`);
if (serverUrl.includes('localhost')) {
  console.log('This build talks to a LOCAL server: rebuild with the real wss:// URL before pushing.');
}
