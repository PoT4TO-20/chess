"""Chess puzzles from the Lichess puzzle database (public domain, CC0:
https://database.lichess.org/#puzzles), for Play › Puzzles.

    python scripts/make_puzzles.py            # the set: 5,000 puzzles, 500–2900 rating
    python scripts/make_puzzles.py --add 2000 # more: new ones only (ids already shipped stay as they are)

Needs the `zstandard` module (pip install zstandard). The database is streamed
and decompressed on the fly; only the first rows are read (they're in random
order), so it's never downloaded whole.

Writes public/puzzles/b05.json … b28.json (one 100-point rating band each) and
public/puzzles/index.json ({total, bands, version}). A row is
[id, fen, "uci uci …", rating, "themes"]: as on Lichess, the FEN is the position
before the opponent's move (the first move), then the solution follows. Every
puzzle is replayed with the game's own engine (scripts/check_puzzles.ts) and
dropped if it doesn't replay.
"""

import csv
import io
import json
import os
import random
import subprocess
import sys
import urllib.request

URL = "https://database.lichess.org/lichess_db_puzzle.csv.zst"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "public", "puzzles")

BANDS = range(5, 29)  # b05 = 500–599 … b28 = 2800+ (and up)
TOTAL = 5000
ROWS = 1_500_000  # how far into the database to look
SEED = "ts-chess-puzzles"

# the main theme of a puzzle (the first that matches), to spread them out within a band
MAIN_THEMES = ["mateIn1", "mateIn2", "mateIn3", "mateIn4", "mateIn5", "fork", "pin", "skewer",
               "discoveredAttack", "sacrifice", "deflection", "attraction", "promotion",
               "hangingPiece", "trappedPiece", "defensiveMove", "quietMove", "endgame"]
# themes worth showing (the rest, like "crushing" or "short", are left out or used as filters)
KEEP = set(MAIN_THEMES) | {"mate", "short", "long", "veryLong", "oneMove", "opening", "middlegame",
                           "zugzwang", "xRayAttack", "intermezzo", "capturingDefender", "clearance",
                           "interference", "doubleCheck", "enPassant", "castling", "underPromotion",
                           "backRankMate", "smotheredMate", "advancedPawn", "kingsideAttack",
                           "queensideAttack", "exposedKing", "rookEndgame", "pawnEndgame",
                           "queenEndgame", "bishopEndgame", "knightEndgame", "equality"}


def band_of(rating):
    return min(max(rating // 100, BANDS.start), BANDS.stop - 1)


def main_theme(themes):
    for t in MAIN_THEMES:
        if t in themes:
            return t
    return "other"


def rows(limit):
    import zstandard
    response = urllib.request.urlopen(URL)
    text = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(response), encoding="utf-8")
    reader = csv.DictReader(text)
    for n, row in enumerate(reader):
        if n >= limit:
            break
        yield row


def good(row):
    moves = row["Moves"].split()
    return (int(row["Popularity"]) >= 85 and int(row["NbPlays"]) >= 300
            and int(row["RatingDeviation"]) <= 90 and 2 <= len(moves) <= 8 and len(moves) % 2 == 0)


def as_row(row):
    themes = [t for t in row["Themes"].split() if t in KEEP]
    return [row["PuzzleId"], row["FEN"], row["Moves"], int(row["Rating"]), " ".join(themes)]


def load():
    out = {b: [] for b in BANDS}
    for b in BANDS:
        path = os.path.join(OUT, f"b{b:02d}.json")
        if os.path.exists(path):
            out[b] = json.load(open(path, encoding="utf-8"))
    return out


def problems(candidates):
    # ids that don't replay with the game's engine
    tmp = os.path.join(OUT, "_check.json")
    json.dump(candidates, open(tmp, "w", encoding="utf-8"))
    try:
        result = subprocess.run("npx tsx scripts/check_puzzles.ts public/puzzles/_check.json", cwd=ROOT,
                                capture_output=True, text=True, shell=True, check=True)
    finally:
        os.remove(tmp)
    bad = {line.split(":")[0] for line in result.stdout.splitlines() if ":" in line}
    for line in result.stdout.splitlines()[:10]:
        print("  dropped", line)
    return bad


def main():
    add = int(sys.argv[sys.argv.index("--add") + 1]) if "--add" in sys.argv else 0
    os.makedirs(OUT, exist_ok=True)
    have = load()
    shipped = {r[0] for band in have.values() for r in band}
    if not add and shipped:
        print("public/puzzles already has puzzles: use --add N for more")
        return
    want = add or TOTAL
    per_band = -(-want // len(BANDS))
    cap = max(4, per_band // 5)  # at most a fifth of a band with one main theme

    pool = {b: [] for b in BANDS}
    for n, row in enumerate(rows(ROWS)):
        if row["PuzzleId"] not in shipped and good(row):
            pool[band_of(int(row["Rating"]))].append(row)
        if n % 250_000 == 0:
            print(f"read {n:,} rows", flush=True)

    rng = random.Random(f"{SEED}:{len(shipped)}")
    picked = {}
    for b in BANDS:
        rng.shuffle(pool[b])
        themes = {}
        chosen = []
        for row in pool[b]:
            t = main_theme(row["Themes"].split())
            if themes.get(t, 0) >= cap:
                continue
            themes[t] = themes.get(t, 0) + 1
            chosen.append(as_row(row))
            if len(chosen) >= per_band + 10:  # a few spare, for any dropped by the check
                break
        picked[b] = chosen

    bad = problems([r for b in BANDS for r in picked[b]])
    total_new = 0
    for b in BANDS:
        fresh = [r for r in picked[b] if r[0] not in bad][:per_band]
        if len(fresh) < per_band:
            print(f"band {b}: only {len(fresh)} (of {per_band})")
        fresh.sort(key=lambda r: r[3])
        have[b] = have[b] + fresh
        total_new += len(fresh)
        json.dump(have[b], open(os.path.join(OUT, f"b{b:02d}.json"), "w", encoding="utf-8"), separators=(",", ":"))

    index = {"total": sum(len(v) for v in have.values()), "bands": {str(b): len(have[b]) for b in BANDS},
             "version": len(shipped) + total_new, "source": "Lichess puzzle database (CC0)"}
    json.dump(index, open(os.path.join(OUT, "index.json"), "w", encoding="utf-8"), indent=1)
    print(f"added {total_new}; {index['total']} puzzles in all")


if __name__ == "__main__":
    main()
