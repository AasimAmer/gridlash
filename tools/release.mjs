import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  renameSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const url = process.env.VITE_MULTIPLAYER_URL || '';
if (url && new URL(url).protocol !== 'wss:') throw new Error('Release rooms require a secure wss:// URL.');
const output = resolve('final');
mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(output, '.release-'));
const bundles = [];
function zip(name, cwd, files) {
  const filename = 'Gridlash-' + name + '.zip';
  const archive = join(staging, filename);
  execFileSync('zip', ['-qr', archive, ...files, '-x', '*.DS_Store'], { cwd });
  execFileSync('unzip', ['-tq', archive]);
  const folder = join(output, name === 'room-server' ? 'Multiplayer' : name);
  mkdirSync(folder, { recursive: true });
  bundles.push([archive, join(folder, filename)]);
}
try {
  for (const name of ['CrazyGames', 'Y8']) {
    const y8 = name === 'Y8';
    const env = {
      ...process.env,
      VITE_PLATFORM: name.toLowerCase(),
      VITE_MULTIPLAYER_URL: url,
      VITE_ROOM_TRANSPORT: url ? 'server' : 'peer',
      VITE_CG_SCORE_KEY: y8 ? '' : process.env.VITE_CG_SCORE_KEY || '',
      VITE_Y8_GAME_ID: y8 ? '301703' : '',
      VITE_Y8_APP_ID: y8 ? '6b21fd8dcb85f37752369925' : '',
    };
    const dist = join(staging, name);
    execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', dist], {
      env,
      stdio: 'inherit',
    });
    zip(name, dist, ['.']);
  }
  zip('room-server', process.cwd(), [
    'package.json',
    'package-lock.json',
    'Dockerfile',
    '.dockerignore',
    'server/index.js',
    'src/config.js',
    'src/roomEngine.js',
    'src/maps.js',
    'src/stations.js',
    'src/surfaces.js',
  ]);
  for (const [file, destination] of bundles) renameSync(file, destination);
  const paths = readdirSync(output, { recursive: true })
    .filter((p) => !p.startsWith('.') && /\.(?:mp4|zip|jpg|png)$/.test(p))
    .sort();
  writeFileSync(
    join(output, 'SHA256SUMS.txt'),
    paths
      .map(
        (file) =>
          createHash('sha256')
            .update(readFileSync(join(output, file)))
            .digest('hex') +
          '  ' +
          file +
          '\n',
      )
      .join(''),
  );
  console.log(url ? 'Online rooms enabled' : 'Peer-hosted rooms with online codes and Direct LAN');
} finally {
  rmSync(staging, { recursive: true, force: true });
}
