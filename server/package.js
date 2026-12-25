import { build } from 'vite';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

await build();
const path = resolve('gridlash-html5.zip');
rmSync(path, { force: true });
execFileSync('zip', ['-qr', path, '.', '-x', '*.DS_Store'], { cwd: 'dist' });
console.log('HTML5 client saved to ' + path);

const room = resolve('gridlash-room-server.zip');
rmSync(room, { force: true });
execFileSync('zip', [
  '-q',
  room,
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
console.log('Room server saved to ' + room);
