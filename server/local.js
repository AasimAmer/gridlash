import { createServer } from 'vite';
import { createGameServer } from './index.js';

const web = await createServer();
const game = createGameServer();
try {
  await game.listen(2567);
  await web.listen();
  web.printUrls();
  console.log('Private rooms are available on port 2567.');
} catch (err) {
  await web.close();
  await game.close();
  throw err;
}
async function shutdown() {
  await web.close();
  await game.close();
}
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, shutdown);
