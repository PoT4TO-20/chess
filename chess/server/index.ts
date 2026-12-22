// ─────────────────────────────────────────────────────────────────────────────
//  Websocket server for online games: chess, Tetris 1v1 (server/tetris.ts; its
//  messages start with "t-"), Minesweeper 1v1 races (server/minesweeper.ts;
//  "m-") and Peel Typer 1v1 races (server/typer.ts; "k-").
//
//    npm run server   (dev, restarts on save)     npm start   (production)
//
//  Env:
//    PORT             port to listen on (default 8080)
//    ALLOWED_ORIGINS  comma-separated list of page origins allowed to connect,
//                     e.g. "https://example.com". Unset = allow any origin (dev only!).
//    CHESS_TICKET_SECRET  shared with the website; checks who's playing. Unset = no rated games.
//    KV_REST_API_URL + KV_REST_API_TOKEN  (or UPSTASH_REDIS_REST_URL/_TOKEN): the Upstash
//                     Redis where ratings are kept (the website's database). Unset = ratings
//                     kept in memory, lost on restart (fine for local development).
// ─────────────────────────────────────────────────────────────────────────────

import { createServer } from 'node:http';
import { Redis } from '@upstash/redis';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { type ArcadeStore, memoryArcadeStore, redisArcadeStore } from './arcade-ratings';
import { type RatingStore, memoryStore, redisStore } from './ratings';
import { type Conn, Lobby } from './room';
import { type SweepClientMessage, type SweepConn, SweepLobby, type SweepServerMessage } from './minesweeper';
import { type TetrisClientMessage, type TetrisConn, TetrisLobby, type TetrisServerMessage } from './tetris';
import { type TyperClientMessage, type TyperConn, TyperLobby, type TyperServerMessage } from './typer';

const PORT = Number(process.env.PORT) || 8080;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const MAX_MESSAGE_BYTES = 4096;
const TICKET_SECRET = process.env.CHESS_TICKET_SECRET || undefined;
const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const store: RatingStore =
  REDIS_URL && REDIS_TOKEN
    ? redisStore(new Redis({ url: REDIS_URL, token: REDIS_TOKEN, automaticDeserialization: false }))
    : memoryStore();

const lobby = new Lobby({ store, ticketSecret: TICKET_SECRET });
// rated Tetris / Minesweeper / Peel Typer matches: ratings in the same Redis as chess (or memory)
const arcade: ArcadeStore =
  REDIS_URL && REDIS_TOKEN
    ? redisArcadeStore(new Redis({ url: REDIS_URL, token: REDIS_TOKEN, automaticDeserialization: false }))
    : memoryArcadeStore();
const tetris = new TetrisLobby(TICKET_SECRET, arcade);
const sweeper = new SweepLobby(TICKET_SECRET, arcade);
const typer = new TyperLobby(TICKET_SECRET, arcade);

const http = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`ok ${lobby.rooms.size} games, ${tetris.rooms.size} tetris matches, ${sweeper.rooms.size} minesweeper matches, ${typer.rooms.size} typing races`);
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

  const conn: Conn & TetrisConn & SweepConn & TyperConn = {
    send(msg: ServerMessage | TetrisServerMessage | SweepServerMessage | TyperServerMessage) {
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
      if (msg.type.startsWith('t-')) tetris.handle(conn, msg as unknown as TetrisClientMessage);
      else if (msg.type.startsWith('m-')) sweeper.handle(conn, msg as unknown as SweepClientMessage);
      else if (msg.type.startsWith('k-')) typer.handle(conn, msg as unknown as TyperClientMessage);
      else lobby.handle(conn, msg);
    } catch (err) {
      console.error('Error handling', msg, err);
      conn.send({ type: 'error', message: 'Server error' });
    }
  });

  ws.on('close', () => {
    lobby.disconnect(conn);
    tetris.disconnect(conn);
    sweeper.disconnect(conn);
    typer.disconnect(conn);
  });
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

const cleanup = setInterval(() => {
  lobby.sweep();
  tetris.sweep();
  sweeper.sweep();
  typer.sweep();
}, 10 * 60_000);

wss.on('close', () => {
  clearInterval(heartbeat);
  clearInterval(cleanup);
});

http.listen(PORT, () => {
  console.log(`Chess server listening on ws://localhost:${PORT}`);
  if (ALLOWED_ORIGINS.length === 0) console.log('ALLOWED_ORIGINS is not set: accepting any origin (fine for local dev).');
  console.log(TICKET_SECRET ? 'Rated games: on.' : 'CHESS_TICKET_SECRET is not set: rated games are off.');
  console.log(REDIS_URL && REDIS_TOKEN ? 'Ratings: saved in Upstash Redis.' : 'Ratings: kept in memory (no Redis configured).');
});
