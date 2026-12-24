# Changelog

All notable changes to Snacks are recorded here. Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

## 1.2.0 - 2026-12-24

Arcade: a second way to play, with five features you can mix. Classic is unchanged, and Classic replays, share links and benchmark results are the same as in 1.1.1.

### Added

- Arcade, from the title screen. Pick a speed and a mix: Party (everything), Labyrinth (maze and fog), Warp (portals, power-ups and dash) or Rush (power-ups and dash), all on 20x20, each with its own best per speed. Custom lets you turn the five features on and off by hand; it keeps no bests but can be shared.
- Power-ups that appear every 6 to 10 seconds and stay 8: coffee (faster for 5 s), ice cube (slower for 5 s), black mushroom (reversed controls for 5 s, with a purple frame), cloak (pass through yourself for 4 s) and steak (up to 3 extra foods that last 10 s). Active effects show as chips with their time left.
- Dash: hold the on-screen button (or Shift or Space on a keyboard) to move twice as fast for up to 2 seconds, then a 6 second cooldown. The button shows its state as a ring, and Settings lets you put it on the left or right.
- Maze: wall blocks on the board, always leaving corridors at least 2 cells wide and a board that can still be filled.
- Fog: you only see a 7 by 9 area that turns with the head. Walls and portals you have seen stay faintly drawn, and an arrow points to food out of view.
- Portals: a pair opens 8 seconds in and then now and then, for 10 seconds; going into one brings you out of the other.
- Arcade runs in Best runs, share links (link version 2) and replays (format 2, which records dash). Classic links and replays keep their old format, so older copies of the game still open them.
- Watch AI can play the named mixes. All five baselines play Arcade: they see what a player sees under fog, know about walls, portals and power-ups, and handle the mushroom. Hamiltonian plays only mixes without fog or portals, using a loop through the maze.
- The rule sheet `docs/arcade-rules.md`, with every number and the order of a tick, and golden runs in `tests/golden/arcade/` that check every tick of six Arcade games. Both are what a copy of the engine in another language has to match.
- An Arcade view for models: `ARCADE_OBS_SPEC`, extra input channels and scalars for walls, portals, items, effects, dash and the fog.

## 1.1.1 - 2026-12-24

### Fixed

- Leaving a replay with Exit, or going back to the menu, now stops it. Before, the run kept playing behind the menus with its sounds, and when it ended the game took it for your own run: it could save an AI run's score as your best and show a game-over panel on the title screen. This affected Watch AI and watching a saved best run.
- Only your own runs can be saved as a best, a best run or a daily result: replays and AI runs never reach the code that saves scores, whatever screen you are on.
- On the first visit after updating, the game checks your saved bests and daily results for runs an AI played (each baseline agent is replayed on the run's own board and seed, so only an exact match counts) and removes them, with a short message saying how many. A best that an AI run replaced can't be brought back; a daily keeps your first try as its best.

## 1.1.0 - 2026-12-24

The AI baseline benchmark: five hand-written agents and frozen game lists that set the scores a trained model has to beat, plus a Watch AI screen to see them play. On the 20x20 test set (1,000 games), Hamiltonian fills 100% of the board, Survival 97.6%, Greedy 14.9%, Random safe 0.5% and Random 0.0%. Full numbers are in `bench/RESULTS.md`.

### Added

- Watch AI, from the title screen: pick one of the five baseline agents, a 20x20 or 10x10 board and a seed (today's daily, a random one or a number), and watch it play in the replay viewer. The run is worked out in a Web Worker first, so what you see is exactly what the benchmark scores. Replays gain 16x and 64x speeds, and AI runs add Share and a jump to the last 3 seconds. AI runs never count toward your bests or dailies. Share links can carry an AI run, labelled with its agent.
- Release workflow: merging a new version to `main` tags it and publishes a GitHub Release with notes from this changelog and the built game as a zip.
- AI groundwork for the benchmark: `runGame` takes options with a stall limit, a cap and an agent id, reports an outcome (`won`, `dead-wall`, `dead-self`, `stalled`, `capped`, `error`) and never throws on a bad agent. Agents get a run context with their own seed at reset. An agent registry with versioned ids, `OBS_SPEC` for model inputs, and shared grid helpers (`isDeadly`, BFS distances, flood count) checked against the engine on thousands of states. Agent code may not read the clock.
- Five baseline agents in `src/ai/baselines/`, registered with frozen ids: `hamiltonian@1` (a fixed cycle through every cell, turned to fit the start, so it fills any board with an even number of cells), `survival@1` (eats only when it can still reach its tail, using a search that knows the body moves; otherwise follows its tail), `greedy-bfs@1` (shortest path with the body as walls, then the most room), `random-safe@1` and `random@1`. Exact results for each are pinned in tests.
- `npm run bench`: plays the frozen benchmark sets (dev: 200, 100 and 20 games on 20x20, 10x10 and 30x30; test: 1,000, 500 and 200) across worker threads and writes one JSON report per board, with every game, a summary per agent (fill with a 95% bootstrap interval, win rate with a Wilson interval, median score, moves per food, outcomes) and paired verdicts for every pair of agents. `--check` compares with the committed results game by game, `--update` rewrites them, `--timing` adds decision times. The test set also writes `bench/RESULTS.md` with links to each agent's best and worst game, and `bench/heldout-seeds.json` so training can skip test seeds.
- Benchmark in CI: every pull request replays the dev set and fails if any baseline's game changed; a manual Benchmark workflow replays the full test set and uploads the reports; the Release workflow replays the test set before tagging and attaches the report. First committed results in `bench/results/` and `bench/RESULTS.md`: on the 20x20 test set Hamiltonian fills 100%, Survival 97.6%, Greedy 14.9%, Random safe 0.5% and Random 0.0%.

## 1.0.0 - 2026-12-23

First release. Daily #1 is the board of 2026-12-23 (UTC), the day that was live at release (Dec 24 in Jakarta, until 7 AM).

### Added

- Project scaffold: Vite, TypeScript (strict), ESLint, Prettier, Vitest.
- CI on pull requests and GitHub Pages deploy on push to `main`.
- Deterministic game engine (`src/engine`): fixed ticks, seeded food, classic tail rule, wall and body deaths, full board ends as a win. Board size 3 to 50.
- Seeded random number generator (`src/rng`, sfc32) and a separate cosmetic generator.
- Replays as seed plus inputs (`src/replay`): recorder, player with seek, encode, decode and verify.
- AI groundwork (`src/ai`): observation, absolute and relative actions, grid channels for neural networks, and a headless `runGame` runner.
- Engine, replay and determinism tests, including saved golden replays.
- Playable build: fixed-timestep loop with interpolation, crisp whole-number scaling, gliding snake drawn as a pixel tube, food sprites, wall tiles.
- Controls: swipe (multi-turn without lifting), keyboard (arrows, WASD, Space or P, R or Enter) and an on-screen D-pad, all feeding a 3-deep direction queue.
- Speed presets with per-food speed-up, in ticks per second: Chill 4.5 to 7, Normal 6 to 10, Frenzy 8.5 to 15. (Slowed after the first phone playtest, where Normal at 8 to 14 felt too fast.)
- Theme packs (`src/themes`): palette and pixel sprites per theme, with a test that every theme has every sprite. Classic ships first.
- Crash slow motion, shake and flash; particles when eating; pause and auto-pause when the tab is hidden.
- Screens: title, speed picker with best per preset, settings, best runs, pause with Resume, Restart and Menu, and game over with a new-best badge.
- Resume after any pause (manual, tab hidden, focus lost, screen rotated) goes through a 3-2-1 countdown.
- Local save data (`snacks:v1`): settings, best score per preset and board size with its replay, daily results. Versioned with migrations, guarded so private browsing or a full quota never breaks the game, and old dailies trimmed after 30 days.
- Daily challenge: one board per UTC day for everyone, always Normal at 20x20, unlimited tries with the best counting and the first try shown, a countdown to the next one, and a share line (`Snacks Daily #12 · 47`) through the share sheet on phones or the clipboard elsewhere.
- Settings: sound on or off, reduced motion (follows the device by default), controls (swipe, D-pad or both), D-pad side, and theme.
- Sound effects made with Web Audio (no audio files): eat, turn, crash, new best, board cleared, countdown, pause and menu clicks. Audio starts on the first tap or key and pauses while the page is hidden.
- Replays (controls sit under the board, so they never cover it): watch the last 3 seconds or the whole run from game over, and best runs from the Best runs screen, with pause and 1x, 2x or 4x speed. Old-version replays are refused with a message.
- The snake opens its jaws wide when food is right ahead and blinks every few seconds (with a double blink now and then); the title picture and app icons are drawn from the theme's sprites.
- Head sprites are 12x12 (the cell plus 2 px around it), so the eyes are big enough to read on a phone and the open mouth has room for jaws, fangs and a tongue.
- Share any run: the game-over screen's Share button makes a link with the whole replay in the URL fragment (compact binary, compressed, with a checksum). Opening it shows the run with Watch and "Play this seed" (Retry keeps the seed). Links from another engine version or damaged links get a clear message. The daily's share line now links to the run too.
- Copy data and Download on game over and on shared runs give the replay as JSON for debugging.
- `npm run replay` decodes a share link or replay file and re-runs it headless, reporting MATCH or MISMATCH.
- Installable app that works offline (`vite-plugin-pwa`): manifest, icons drawn from the Classic sprites (`npm run icons`), every game file cached. A new version is offered with a banner on the menus, never during a run.
