import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
const libraries = [
  'three',
  'peerjs',
  'peerjs-js-binarypack',
  'eventemitter3',
  'webrtc-adapter',
  'sdp',
  '@msgpack/msgpack',
  '@fontsource-variable/inter',
  '@fontsource/barlow-condensed',
  '@fontsource/ibm-plex-mono',
];
export default defineConfig({
  base: './',
  server: { host: '0.0.0.0', port: 5173, strictPort: true },
  build: {
    target: 'es2022',
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules\/three\// }] } },
    },
    chunkSizeWarningLimit: 650,
  },
  plugins: [
    {
      name: 'license-notices',
      generateBundle() {
        const notices = libraries.map(
          (lib) =>
            lib +
            '\n' +
            readFileSync(
              'node_modules/' + lib + (lib === 'webrtc-adapter' ? '/LICENSE.md' : '/LICENSE'),
              'utf8',
            ),
        );
        this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: notices.join('\n\n') });
      },
    },
  ],
});
