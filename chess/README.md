# TypeScript Chess

The UI is done. You write the engine in **`src/game.ts`**.

## Run it

```bash
npm install
npm run dev          # open http://localhost:5173
npm run test:watch   # re-runs the engine tests every time you save
```

Start from any position: `http://localhost:5173/?fen=<FEN>`
(e.g. `?fen=4k3/P7/8/8/8/8/8/4K3%20w%20-%20-%200%201` to try promotion).

## Files

| File | Who | What |
|---|---|---|
| `src/game.ts` | **you** | the engine: implements `ChessGame` |
| `src/types.ts` | shared | the contract between engine and UI. Don't rename anything |
| `src/todo.ts` | shared | `todo('Step N: ...')`: placeholder that the UI turns into a "Next up" hint |
| `tests/engine.test.ts` | done | tests grouped by guide step, incl. perft |
| `tests/helpers.ts` | done | `perft`, `divide`, `play(game, 'e2e4')` for debugging |
| `src/ui/*`, `index.html` | done | board, drag & drop, promotion picker, move list (SAN), captured pieces, undo, flip, premoves, online play |

## Pieces

The piece artwork is the game's own classic set (`src/ui/pieces/classic/`, loaded by
`src/ui/pieces.ts`), drawn by `scripts/make-pieces.mjs`, so it can be used anywhere,
commercial sites included. Edit the shapes or colours in that script and run
`node scripts/make-pieces.mjs` to regenerate the 12 files. To switch sets, drop 12 SVGs
named `wK.svg … bP.svg` into a new folder and point `pieces.ts` at it (check the set's licence).

## Online play

Two players, one invite link. The browser page is static; a small Node websocket
server in `server/` validates moves, runs the clocks and relays moves.

```bash
npm run server       # terminal 1: game server on ws://localhost:8080
npm run dev          # terminal 2: open http://localhost:5173
```

Click **Create game**, send the link it shows to your opponent (for a local test, open
it in a private window). Refreshing rejoins the same game; a third person opening the
link watches. Games live in server memory, so restarting the server ends them.

| File | What |
|---|---|
| `src/net/protocol.ts` | every message between browser and server |
| `src/net/client.ts` | browser websocket wrapper with auto-reconnect |
| `src/ui/online.ts` | online panel, invite link, clocks |
| `server/room.ts` | game rooms: seats, clocks, resign/draw/rematch (tested in `server/room.test.ts`) |
| `server/index.ts` | HTTP + websocket server (`GET /health` for uptime checks) |

### Deploying

1. **Game server** (any Node host with websockets, e.g. Render "Web Service"):
   root directory `chess`, build `npm ci`, start `npm start`, and set
   `ALLOWED_ORIGINS=https://your-site.example` (comma-separate several).
   The host sets `PORT`. Note: Render's free tier sleeps when idle, so the first
   connection after a while takes ~30 s.
2. **Page**: build with the server's address and upload `dist/` to your static host
   (any folder works, e.g. `/chess/`):
   ```bash
   VITE_SERVER_URL=wss://your-server.onrender.com npm run build
   ```
   (PowerShell: `$env:VITE_SERVER_URL='wss://...'; npm run build`)

### Put it on the portfolio site (demo-site)

The game lives at `public/games/chess/` in the demo-site repo and shows on
`/play/chess`. Invite links point at that page (`/play/chess?game=…`).

1. Deploy the game server (above) with
   `ALLOWED_ORIGINS=https://potato-me.com,https://potato-me.vercel.app,http://localhost:5173`.
2. Build straight into the site (expects `../demo-site` next to this repo, or set `SITE_GAME_DIR`):
   ```powershell
   $env:VITE_SERVER_URL='wss://your-server.onrender.com'; npm run build:site
   ```
3. In demo-site: check the changes, commit, push. Vercel publishes it.

Repeat step 2–3 whenever you change the game.

## Squares

`index = rank * 8 + file`, so a1 = 0, h1 = 7, a8 = 56, h8 = 63.
