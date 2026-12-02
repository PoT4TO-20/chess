// ─────────────────────────────────────────────────────────────────────────────
//  Websocket server for online games.
//
//    npm run server   (dev, restarts on save)     npm start   (production)
//
//  Env:
//    PORT             port to listen on (default 8080)
//    ALLOWED_ORIGINS  comma-separated list of page origins allowed to connect,
//                     e.g. "https://example.com". Unset = allow any origin (dev only!).
// ─────────────────────────────────────────────────────────────────────────────

import { createServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { type Conn, Lobby } from './room';

const PORT = Number(process.env.PORT) || 8080;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const MAX_MESSAGE_BYTES = 4096;

const lobby = new Lobby();

const http = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`ok ${lobby.rooms.size} games`);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('This is the chess websocket server.');
});

const wss = new WebSocketServer({
  server: http,
  maxPayload: MAX_MESSAGE_BYTES,
  verifyClient: ({ origin }: { origin: string }) => ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin),
});

const alive = new WeakMap<WebSocket, boolean>();

wss.on('connection', (ws) => {
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));

  const conn: Conn = {
    send(msg: ServerMessage) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    },
  };

  ws.on('message', (data) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data));
    } catch {
      conn.send({ type: 'error', message: 'Messages must be JSON' });
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      conn.send({ type: 'error', message: 'Messages need a "type"' });
      return;
    }
    try {
      lobby.handle(conn, msg);
    } catch (err) {
      console.error('Error handling', msg, err);
      conn.send({ type: 'error', message: 'Server error' });
    }
  });

  ws.on('close', () => lobby.disconnect(conn));
});

// Drop connections that stopped answering pings (closed laptops, dead Wi-Fi...).
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.get(ws)) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, 30_000);

const sweeper = setInterval(() => lobby.sweep(), 10 * 60_000);

wss.on('close', () => {
  clearInterval(heartbeat);
  clearInterval(sweeper);
});

http.listen(PORT, () => {
  console.log(`Chess server listening on ws://localhost:${PORT}`);
  if (ALLOWED_ORIGINS.length === 0) console.log('ALLOWED_ORIGINS is not set: accepting any origin (fine for local dev).');
});
