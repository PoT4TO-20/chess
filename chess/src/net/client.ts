// Browser side of the websocket connection: sends ClientMessages, delivers
// ServerMessages, and reconnects on its own (re-joining the current game).

import type { ClientMessage, ServerMessage } from './protocol';

export type ConnectionState = 'connecting' | 'open' | 'closed';

/** Where the game server lives. Set VITE_SERVER_URL at build time for production. */
export const SERVER_URL: string = import.meta.env.VITE_SERVER_URL ?? 'ws://localhost:8080';

export class OnlineClient {
  private ws: WebSocket | null = null;
  private retryMs = 1000;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  /**
   * @param hello      returns the message to send every time the socket opens
   *                   (create on first connect, join with your token afterwards)
   * @param onMessage  every message from the server
   * @param onState    connection state changes, for "Reconnecting…" UI
   */
  constructor(
    private hello: () => ClientMessage,
    private onMessage: (msg: ServerMessage) => void,
    private onState: (state: ConnectionState) => void,
    private url = SERVER_URL,
  ) {
    this.open();
  }

  send(msg: ClientMessage): void {
    // While disconnected, messages are dropped; the snapshot sent on rejoin resyncs us.
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Change what gets sent on (re)connect, e.g. after a create turns into a game id. */
  setHello(hello: () => ClientMessage): void {
    this.hello = hello;
  }

  /** Stop for good (no more reconnects). */
  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close();
    this.onState('closed');
  }

  private open(): void {
    if (this.stopped) return;
    this.onState('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.retryMs = 1000;
      this.onState('open');
      ws.send(JSON.stringify(this.hello()));
    });
    ws.addEventListener('message', (e) => {
      try {
        this.onMessage(JSON.parse(String(e.data)) as ServerMessage);
      } catch (err) {
        console.error('Bad message from server', e.data, err);
      }
    });
    ws.addEventListener('close', () => {
      if (this.ws !== ws || this.stopped) return;
      this.onState('connecting');
      this.retryTimer = setTimeout(() => this.open(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 10_000);
    });
  }
}
