import { createRoomEngine } from '../src/roomEngine.js';
export { rayBox } from '../src/surfaces.js';
import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

export function createGameServer(options = {}) {
  const engine = createRoomEngine({
    ...options,
    generateCode: () => randomBytes(3).toString('hex').toUpperCase(),
  });
  const { rooms } = engine;
  const allowedOrigins = (options.allowedOrigins || process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .filter(Boolean);
  const server = http.createServer((request, response) => {
    response.writeHead(request.url === '/health' ? 200 : 404, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify(request.url === '/health' ? { ok: true, rooms: rooms.size } : { error: 'Not found' }),
    );
  });
  const wss = new WebSocketServer({
    server,
    maxPayload: 4096,
    perMessageDeflate: false,
    verifyClient: ({ origin }) => !allowedOrigins.length || allowedOrigins.includes(origin),
  });

  wss.on('connection', (ws, req) => {
    req.socket?.setNoDelay?.(true);
    if (wss.clients.size > 512) {
      ws.close(1013, 'Server at capacity');
      return;
    }

    ws.deliver = (type, detail) => {
      if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 128 * 1024)
        ws.send(JSON.stringify({ type, detail }));
    };
    engine.attach(ws, randomUUID());
    ws.alive = true;
    ws.on('pong', () => {
      ws.alive = true;
    });
    ws.on('message', (raw) => engine.receive(ws, raw));
    ws.on('error', () => {});
    ws.on('close', () => engine.leave(ws));
  });
  const tick = setInterval(engine.tick, 33);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }, 15000);
  tick.unref();
  heartbeat.unref();
  return {
    server,
    wss,
    rooms,
    listen: (port = Number(process.env.PORT) || 2567, host = '0.0.0.0') =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve(server.address());
        });
      }),
    close: () =>
      new Promise((resolve) => {
        clearInterval(tick);
        clearInterval(heartbeat);
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => server.close(resolve));
      }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const game = createGameServer();
  game.listen().then((address) => console.log(`Gridlash room server listening on :${address.port}`));
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () => game.close().then(() => process.exit(0)));
}
