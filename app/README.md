# GrandGames · Buscaminas, Reversi y 4 en línea

A small game hub: a menu (`#/`) that opens each game at its own URL. Today it has
three playable games, each with its own visual identity:

- **Buscaminas** (arcade neon, built from the *Buscaminas — Design System* handoff):
  **Solitario** and **Infinito** (offline), **Cooperativo** and **Competitivo**
  (real-time multiplayer over WebSocket), plus a global leaderboard.
- **Reversi**: against a bot (3 levels), two players on the same device, or online
  against a friend.
- **4 en línea**: against a bot (3 levels) or an online best-of-N duel.

Built with **Vite + React + TypeScript** and one small authoritative **Node
WebSocket server** shared by every online game.

## Run it

```bash
npm install
npm run dev        # client (http://localhost:5173) + game server (:8787) together
```

`npm run dev` launches both processes with `concurrently`. In development the
Vite dev server proxies `ws://localhost:5173/ws` → the game server on `:8787`
(and `/api` → its HTTP API), so the client uses one same-origin URL everywhere.

To run them separately:

```bash
npm run dev:client   # Vite only
npm run dev:server   # game server only (tsx watch)
```

### Try multiplayer locally

1. Open http://localhost:5173 in two browser tabs/windows.
2. Tab A: open a game and create a room (Buscaminas: **Cooperativo** / **Competitivo**;
   Reversi: **Competitivo → Crear sala**; 4 en línea: **Buscar duelo**).
3. In the lobby, **copy the invite link** (or just the 5-letter code).
4. Tab B: open the link — it lands straight in the room — or type the code under *Unirse*.
5. Both players mark ready; the host starts the match.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Client + server in watch mode |
| `npm run build` | Type-check (`tsc -b`) + production client build |
| `npm run typecheck` | Type-check only |
| `npm run lint` | ESLint (TypeScript + Rules of Hooks / effect dependencies) |
| `npm test` | Unit, hook and end-to-end tests (Vitest; the e2e ones start the real server) |
| `npm run test:browser` | Browser smoke test: plays every online flow in a real Edge/Chrome (no download; `BROWSER=chrome` for Chrome) |
| `npm run perf -- prod dificil` | Fluidity meter (real browser): click-to-paint latency, long tasks, slow frames and main-thread/GPU time per phase. Modes `prod`/`dev`; boards `facil`/`medio`/`dificil`/`infinito`; `CPU=4` simulates a slow laptop; `PROFILE=1`, `INVALIDATIONS=1`, `STYLES=1`, `THREADS=1` for deeper diagnostics |
| `npx tsx tests/browser/tileStyles.ts save\|check <file>` | Visual safety net: computed style of every tile in every state, to prove a refactor looks identical |
| `npm run preview` | Serve the built client |
| `npm run server` | Run the game server once (no watch) |

## Layout

```
app/
├─ shared/                  # pure code shared by client AND server
│  ├─ types.ts              #   Buscaminas domain types, difficulties, validators
│  ├─ minesweeper.ts        #   authoritative Buscaminas engine (seeded boards, flood-fill…)
│  ├─ infinite.ts           #   endless-mode engine (hash-derived mines)
│  ├─ replay.ts             #   re-plays a solo game's move log (leaderboard verification)
│  ├─ reversi.ts / cuatro.ts (+ *AI.ts)   engines and bots of the other games
│  └─ protocol.ts           #   WebSocket message types of every game
├─ server/                  # Node game server (npm run server)
│  ├─ index.ts              #   HTTP + WebSocket plumbing, routes messages to the game hubs
│  ├─ games.ts              #   ★ registry of online games (one hub per game)
│  ├─ rooms/baseRoom.ts     #   what every room shares: seats, host, tokens, lifecycle
│  ├─ rooms/hub.ts          #   create/join/rejoin/leave/ready/start/rematch + 1 s clock
│  ├─ buscaminas.ts, room.ts         Buscaminas hub + room
│  ├─ reversi.ts, reversiRoom.ts     Reversi hub + room
│  ├─ cuatro.ts, cuatroRoom.ts       4 en línea hub + room
│  ├─ api.ts                #   HTTP API: health, leaderboard, tickets, Google sign-in
│  ├─ auth.ts, tokens.ts    #   signed tickets/sessions, Google id_token verification
│  ├─ scoring.ts, leaderboard.ts     leaderboard admission + Upstash storage
│  └─ security.ts, connInfo.ts       real client IP, rate limits, join brute-force guard
├─ src/
│  ├─ App.tsx               # shell: the URL decides menu vs. game
│  ├─ games/                # ★ registry.ts (the game list), route.ts / useRoute.ts (#/ routes)
│  ├─ net/useGameSocket.ts  # client side of every online room (queue, reconnect, leave)
│  ├─ menu/                 # GrandGames menu, profile (name + Google), game cards
│  ├─ BuscaminasApp.tsx, screens/, game/, components/, ui/, audio/   Buscaminas
│  ├─ reversi/              # Reversi (menu, board, useReversiGame: bot / 2 players, useReversiRoom)
│  └─ cuatro/               # 4 en línea (menu, board, solo hook, useCuatroRoom)
└─ tests/                   # unit (*.test.ts), client hooks (client/), e2e (e2e/), browser/
```

## Online architecture

Every online game follows the same shape, so the room plumbing exists once:

- **Server**: a room class extends `BaseRoom` (seats, host, reconnect tokens,
  ready, lifecycle) and adds its board and rules. `createHub(config)` turns it
  into a WebSocket game: create / join / rejoin (with a 45 s reconnect grace) /
  leave / ready / start / rematch and a one-second clock (turn timers, elapsed
  time) are all handled there; the config only adds the game's own moves.
  Messages are namespaced by the hub's `prefix` (`''` Buscaminas, `rv:`, `c4:`).
- **Client**: `useGameSocket({ prefix })` owns the connection (send queue while
  connecting, exponential-backoff reconnection that reclaims the seat, a leave
  that waits for the server's confirmation). Each game wraps it with its actions
  (`useRoom`, `useReversiRoom`, `useCuatroRoom`).
  - While a seat is being reclaimed, anything sent is **dropped**, never sent on a
    fresh socket: that socket would have no seat, and the server would forfeit the
    match when the grace window ran out. Block the board on `status !== 'open'`.
  - When the retries run out the hook reports `lost`; `retry()` starts them again.
  - With `resumeKey`, the seat (room code + token) is kept in `sessionStorage`, so
    **reloading the page returns to the match** (`resuming` is true meanwhile).
    Reversi uses it today.
  - A seat claimed from another tab or device answers the old connection with a
    `REPLACED` error, so the two don't keep stealing it from each other.
- The server is **authoritative** and validates every move (integers inside the
  board only — the JSON is untyped).

### Adding a new game

1. Engine in `shared/<game>.ts` (pure, used by client and server).
2. App in `src/<game>/` whose top-level component takes `GameAppProps`
   (`profile`, `invite`, `onInviteUsed`, `onExit`), plus a menu card.
3. Register it: its id in `GAME_IDS` (`src/games/route.ts`) and an entry in
   `GAMES` (`src/games/registry.ts`). A test checks both lists match.
4. Online play (optional): a room class extending `BaseRoom`, a hub with
   `createHub({ prefix: 'xx:', … })`, listed in `server/games.ts`; message types
   in `shared/protocol.ts`; and a client hook wrapping `useGameSocket({ prefix: 'xx:' })`.
   The lifecycle tests in `tests/e2e/rooms.test.ts` and `tests/client/roomHooks.test.ts`
   are parameterized by game — add an entry there too.

## Buscaminas: how each mode works

- **Solitario** — runs entirely client-side (`useSoloGame`). First click is always
  safe (mines are placed lazily, avoiding the first cell and its neighbors). Best
  times are saved per difficulty in `localStorage`.
- **Infinito** — endless board, client-side (`useInfiniteGame` + `shared/infinite.ts`).
  Mines are **derived from a deterministic hash** of (seed, row, col), so nothing is
  pre-generated: the field exists lazily in every direction and only touched cells
  are stored (sparse map). Density ramps from ~13% near your first click to ~24%
  far away (progressive difficulty). No win condition — score = cells cleared,
  with 3 lives; best score persists in `localStorage`. The viewport is virtualized
  (`InfiniteBoard`): only visible tiles render, drag (or mouse-wheel) to pan,
  long-press / right-click to flag, ⌖ recenters on your starting point. A mine
  already hit counts as a flag for chording; pressing a 0 resumes an opening
  that stopped at the flood cap.
- **Cooperativo** — one shared board hosted by the server. Both players reveal and
  flag the same field; cells are tinted by who revealed them. You win or lose together.
- **Competitivo** — both players get the **same** board (one seed → identical mine
  layout, so it's a fair race). First to clear all safe cells wins; pisar una mina = pierdes.
  The opponent's board is shown live as a progress mini-map, **masked** while the
  match is running: since both boards share one layout, the mini-map carries no
  numbers and no flag positions (they would reveal your own mines), only which
  cells are open. The full board is sent once the match ends.

On a loss, correct flags stay as flags and wrong ones are marked with ✕.

### Rendering performance (measured, keep it this way)

The board is drawn on a modest integrated GPU in many laptops, so the rules
below came out of measurements with `npm run perf` (see the table above):

- **Tiles have no inline styles**: their look is classes in
  `src/components/tile.css`, and the board sets `--tile-px` once. Identical
  tiles then share one cached computed style (style recalcs ~10× cheaper).
- **Only changed rows re-render**: `shareRows` keeps unchanged rows'
  identity and `BoardRow` is memoized; tile keys are stable (no remounts).
- **No `filter` for glows or hover**: glyph glows use `text-shadow`; the
  hover highlight is a CSS `::after` fading its opacity.
- **The board has its own GPU layer** (`will-change: transform`), so the
  shake and animations don't re-rasterize every tile at once.
- **The endless board moves a single layer**: tiles sit at world coordinates
  and are cached per cell; panning only draws the tiles entering the view.
- Tried and **rejected** after measuring: `contain: strict` on tiles and
  layout-contained rows (fewer layout ms, but GPU compositing got worse).

### Global leaderboard: how times are verified

- **Solo**: when a round opens, the client asks for a **ticket** (`POST /api/solo/ticket`):
  the board seed signed by the server. The mines are generated from that seed and
  every action is logged. On a win, `POST /api/score` sends the ticket + the log;
  the server replays it with the same engine (`shared/replay.ts`) and only accepts
  a real win, at or above the difficulty's minimum time (`SOLO_MIN_MS`), no longer
  than the real time since the ticket, and each ticket only once. If the ticket
  doesn't arrive before the first click (offline / server asleep), the round is
  simply unranked.
- **Versus**: the room itself times the match, so the server submits the winner.
- **Names**: signing in with Google (`POST /api/auth/google`, verified server-side)
  reserves the names that account posts with (up to 3); guests and other accounts
  can't post under them. Guest names are still first-come.

Server configuration (`SERVER_SECRET`, `TRUST_PROXY_HOPS`, …): see `.env.example`
and `../DEPLOY.md` (section 6).

### Known limitations

- A scripted bot that knows the seed can still post a legitimate-looking win at
  the minimum time: the floors keep it at world-record level, not below.

## Difficulties

| | Tablero | Minas | Ficha |
| --- | --- | --- | --- |
| Fácil | 9×9 | 10 | grande |
| Medio | 16×16 | 40 | media |
| Difícil | 22×22 | 99 | pequeña |

También hay una dificultad **Personalizada** (5–40 filas/columnas, minas libres).

## Controls

- **Clic izquierdo** — revela una casilla. Sobre un número satisfecho por banderas,
  hace *chord* (revela los vecinos).
- **Clic derecho** — pone/quita bandera.
- **Modo bandera** — botón que convierte el toque en bandera (para móvil/táctil).

## Reversi: how each mode works

- **Bot (Fácil / Normal / Difícil)** — client-side (`useReversiGame` +
  `shared/reversiAI.ts`). Fácil picks at random among the better half of its moves;
  Normal plays the best square of a positional table; Difícil searches (alpha-beta
  with iterative deepening: depth 5 or 250 ms, exact in the last 10 empties). All
  three vary their openings, so two games never start the same way. You choose your
  colour, can undo your last move (that game then stays out of your record) and can
  turn on a 30 s turn clock (off by default). The record per level lives in
  `localStorage`.
- **Local (2 jugadores)** — two people share the device and take turns. No bot and
  no record; the result names the winning colour.
- **Competitivo** — a private room on the game server, 30 s per turn.
  - Black moves first and the colours **alternate on every rematch**. The server
    speaks in seats (`p1` host, `p2` guest) and says which seat is `black`;
    `src/reversi/onlineView.ts` turns that into colours for the screen.
  - When the clock runs out a random legal move is played (marked as automatic in
    the log); letting it run out on **two turns in a row** loses the match.
  - A dropped connection or a page reload comes back to the same seat within the
    45 s grace window; the rival sees the countdown meanwhile.
  - There is no pause (the rival's clock would keep running): the in-game menu only
    offers to resign.

Drawing follows the same measured rules as the Buscaminas board: discs are flat
elements (no `filter`, no standing 3D layers), a flip is a one-shot `transform`
keyframe, and everything that loops (hint rings, turn glow, clock bar) animates
only `transform` / `opacity`.

The hub cards (`src/menu/cards/`) may only use classes and keyframes from the hub's
own stylesheets: a game's CSS is downloaded when the game opens, not before
(`tests/client/hubStyles.test.ts` checks it).

## Production note

For a single-origin deployment, serve the built `dist/` behind any static host and
run the game server; point the client at it with `VITE_WS_URL` at build time
(e.g. `VITE_WS_URL=wss://tu-host/ws`). Without it, the client defaults to
`ws://<hostname>:8787` in production and the Vite proxy in development.
Routes are hash-based (`#/cuatro?sala=ABCDE`), so no server rewrites are needed.
