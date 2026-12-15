// Stockfish (stockfish.js, the lite single-threaded WebAssembly build, GPLv3: see
// public/stockfish/COPYING.txt) in a Web Worker, talking UCI. It is only
// downloaded when the first bot game starts. One search at a time: a new one
// waits for the last to finish, and cancel() stops the one running.

const ENGINE_URL = 'stockfish/stockfish-19-lite-single.js';

/** One of the engine's candidate moves (MultiPV), best first. */
interface Line {
  uci: string;
  /** Centipawns for the side to move (mate: ±100000 minus the distance). */
  score: number;
}

export interface SearchOptions {
  /** Stockfish's own strength limit (1320–3190), or null for full strength. */
  elo: number | null;
  /** Skill Level 0–20 (used below 1320 Elo). */
  skill: number;
  /** How many candidate moves to report (1 = just the best). */
  multiPv: number;
  depth: number;
  movetime: number;
}

export class Engine {
  private worker: Worker | null = null;
  private listener: ((line: string) => void) | null = null;
  /** The engine is loaded and answered `uciok` / `readyok`. */
  private ready: Promise<void> | null = null;
  /** The search running (or the last one): the next waits for it. */
  private last: Promise<unknown> = Promise.resolve();
  private generation = 0;

  /** Load the engine (once); resolves when it's ready for commands. */
  start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const worker = new Worker(ENGINE_URL);
      this.worker = worker;
      worker.onmessage = (e: MessageEvent) => {
        if (typeof e.data === 'string') this.listener?.(e.data);
      };
      worker.onerror = (e) => {
        this.ready = null;
        reject(new Error(e.message || 'The chess engine failed to load'));
      };
      this.listener = (line) => {
        if (line === 'uciok') this.send('isready');
        else if (line === 'readyok') {
          this.listener = null;
          resolve();
        }
      };
      this.send('uci');
    });
    return this.ready;
  }

  private send(cmd: string): void {
    this.worker?.postMessage(cmd);
  }

  /**
   * The engine's candidate moves for the position after `moves` (UCI strings)
   * from `fen`, best first; null if cancel() stopped it.
   */
  search(fen: string, moves: string[], opt: SearchOptions): Promise<Line[] | null> {
    const generation = this.generation;
    const run = this.last.then(async () => {
      await this.start();
      if (generation !== this.generation) return null; // cancelled while waiting
      const limited = opt.elo !== null;
      this.send(`setoption name UCI_LimitStrength value ${limited}`);
      if (limited) this.send(`setoption name UCI_Elo value ${Math.round(opt.elo!)}`);
      this.send(`setoption name Skill Level value ${opt.skill}`);
      this.send(`setoption name MultiPV value ${opt.multiPv}`);
      this.send(`position fen ${fen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`);
      return new Promise<Line[] | null>((resolve) => {
        const lines: Line[] = [];
        this.listener = (line) => {
          if (line.startsWith('info ') && line.includes(' pv ')) {
            const k = Number(/ multipv (\d+)/.exec(line)?.[1] ?? 1);
            const cp = / score cp (-?\d+)/.exec(line);
            const mate = / score mate (-?\d+)/.exec(line);
            const uci = / pv (\S+)/.exec(line)![1];
            const score = cp ? Number(cp[1]) : mate ? Math.sign(Number(mate[1])) * (100000 - Math.abs(Number(mate[1]))) : 0;
            lines[k - 1] = { uci, score };
          } else if (line.startsWith('bestmove')) {
            this.listener = null;
            const best = line.split(' ')[1];
            if (generation !== this.generation || !best || best === '(none)') return resolve(null);
            const found = lines.filter(Boolean);
            // the best move first, even if the last MultiPV report came in another order
            found.sort((a, b) => (a.uci === best ? -1 : b.uci === best ? 1 : 0));
            if (!found.length || found[0].uci !== best) found.unshift({ uci: best, score: found[0]?.score ?? 0 });
            resolve(found);
          }
        };
        this.send(`go depth ${opt.depth} movetime ${opt.movetime}`);
      });
    });
    this.last = run.catch(() => undefined);
    return run;
  }

  /** Stop the running search (its result is dropped) and any waiting to start. */
  cancel(): void {
    this.generation++;
    if (this.listener) this.send('stop');
  }

  /** A new game: the engine forgets what it learned about the last one. */
  newGame(): void {
    this.cancel();
    if (this.worker) this.last = this.last.then(() => this.send('ucinewgame'));
  }
}

export const engine = new Engine();
