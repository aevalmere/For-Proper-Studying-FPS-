# Splatcademy

A browser paintball FPS for classrooms: students earn paint by answering study
questions, then spend it in a schoolyard arena. See `PLAN.md` for the design and
build order.

Current state: a complete offline game against bots. Multiplayer, join codes and the
teacher dashboard are not built yet (steps 4 and 5 in `PLAN.md`).

## How it plays

- **Team Splat** (you and three bots against four) and **Free-for-All** (eight
  players), three bot levels, 3, 5 or 8 minutes. Reach the target or lead at time.
- **Paint is earned.** Every shot costs paint from one tank. Press Q for a question:
  a right answer refills it, streaks pay extra, and a wrong one shows the right
  answer with a short wait. Missed questions come back later in the match.
- **The study booth** in your team's base is a safe room where answers pay 1.5x.
- **Power Bar:** right answers fill it, then you pick one of three power-ups.
- **Study only** is 15 questions with no arena. **Practice** is the target range with
  unlimited paint.
- The results screen lists what you missed and exports a CSV report.

### Your own questions

Four sets of 20 are included (Math, Science, Geography, English). "Add your own
questions" takes a pasted spreadsheet, CSV or JSON, one question per line:

```csv
question,right answer,wrong answer,wrong answer,wrong answer,explanation
What is 7 x 8?,56,54,48,63,7 x 8 = 56
```

Sets need at least four questions and are kept in that browser only. This build runs
entirely in the browser, so a determined student can find the answers in it. Don't use
it for graded work.

## Run it

Requires Node 22+ with corepack (ships with Node).

```sh
corepack enable pnpm   # once; or use `corepack pnpm ...`
pnpm install
pnpm dev               # http://localhost:5173
```

`pnpm test` runs the unit tests, `pnpm typecheck` checks types.

## Controls

| Key | Action |
|---|---|
| Click | Play (locks the mouse) |
| WASD | Move |
| Q | Open or close the notebook |
| 1 to 4 | Answer (notebook open) |
| Tab | Scoreboard (hold) |
| Space / mouse wheel | Jump (the wheel can be set to cycle markers) |
| C | Crouch (Ctrl also works in fullscreen) |
| Shift | Walk |
| Mouse 1 | Fire |
| 1 / 2 / 3 | Splatter / Lobber / Spritzer |
| R | Respawn (Practice only) |
| F1 or ` | Toggle the tuning panel |
| F2 | Toggle the frame-time graph |
| Esc | Pause |

Sensitivity uses the CS scale (0.022° per count), so your CS sensitivity carries
over. FOV is CS-style horizontal degrees at 4:3.

URL options: `?practice` skips the menu, `?tp=N` starts Practice at teleport N (e.g.
the target range), `?view=top` is an overhead camera, `?panel=1` opens the tuning panel.

## Tuning

Every movement and marker value has a slider in the panel (F1). Changes are saved in
your browser. "copy JSON" puts the current values on the clipboard to paste into
the presets in `packages/shared/src/movement/config.ts` or
`packages/shared/src/weapons.ts`. Values that differ from the preset are
highlighted.

The Movement folder has three presets: `valorant` (default: run or stop with
almost no ramp, A+D cancel out, bhops hold run speed but never gain it, holding W
in the air steers the hop toward where you look), `goldsrc` (Half-Life / CS 1.6
numbers, air strafing gains speed) and `classroom` (goldsrc with a bhop cap).

Useful toggles: "show hitboxes" and "show spray pattern" (Shooting folder),
volume and footsteps (Audio folder), render scale and adaptive resolution
(Settings).

## Performance benchmark

```sh
pnpm --filter @splat/client build
node apps/client/bench/run.mjs --throttle 4,6 --repeat 3
```

Runs a scripted route in headless Chromium at 1366×768 with the CPU throttled
4× and 6× (a Chromebook stand-in) and prints frame-time stats. Needs a system
Playwright install. Open `?bench=1` to run the same route in a normal browser.

## Deploy (Cloudflare)

```sh
pnpm --filter @splat/client exec wrangler login   # once
pnpm --filter @splat/client run deploy
```

The client is served as static assets by a Worker (`apps/client/wrangler.jsonc`).

GitHub Pages serves this repository's root, and `index.html` there forwards to the
built game in `docs/`. To update it: build, then replace `docs/index.html` and
`docs/assets/` with the contents of `apps/client/dist` (keep `docs/.nojekyll`).

## Layout

- `packages/shared`: simulation code shared by client and (later) server: math, input, collision, movement, weapons, map, questions, match rules, bots
- `apps/client`: Vite + Three.js client
- `apps/server`: game server (step 4, Cloudflare Durable Objects)

## Credits

Player movement is ported from [SUCC](https://github.com/bearlikelion/SUCC)
(MIT). See `THIRD_PARTY_NOTICES.md`.
