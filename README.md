# Snacks

A pixel-art snake game for the browser, playable offline as an installable app.

- Classic mode with three speed presets (Chill, Normal, Frenzy).
- Arcade: power-ups, dash, a maze, fog and portals, in four named mixes or any mix of your own. The rules, with every number and the order of a tick, are in [docs/arcade-rules.md](docs/arcade-rules.md).
- A daily challenge: the same board for everyone, resetting at midnight UTC.
- Every run is saved as a seed plus inputs, so it can be replayed exactly.

The engine is deterministic and has no ties to the browser, so an AI can play it later.

## Sharing runs

Every game-over screen has a Share button. It makes a link with the whole run packed into the part after `#`, so nothing is sent to a server and it works on GitHub Pages. Opening the link shows the run with Watch and "Play this seed". A typical run is a few hundred characters; even a full-board win stays under a hundred, thanks to compression.

For debugging (including future AI runs), re-run a shared link or a downloaded replay file headless:

```sh
npm run replay -- "https://oriorasajambu.me/snacks/#r=..."
npm run replay -- snacks-chill-31-2026-12-24.json
npm run replay -- "<link>" --json   # also print the decoded replay
```

It prints the board, seed and recorded result, re-runs the engine, and says MATCH or MISMATCH. A link from a different engine version is refused with a message, never replayed wrongly.

## AI benchmark

Five hand-written baseline agents set the scores a trained model has to beat. They play frozen game lists: a dev set to tune on and a test set that training must never see (`bench/heldout-seeds.json` lists its seeds).

| Agent           | What it does                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------- |
| `hamiltonian@1` | Follows one cycle through every cell; always fills a board with an even number of cells, slowly |
| `survival@1`    | Eats only when it can still reach its tail afterwards; otherwise follows its tail               |
| `greedy-bfs@1`  | Shortest path to the food, with its body as fixed walls                                         |
| `random-safe@1` | Random among moves that don't crash next tick                                                   |
| `random@1`      | Random among the 3 non-reverse moves                                                            |

```sh
npm run bench -- --set dev                 # play the dev set; reports in bench/out/dev
npm run bench -- --set dev --check         # fail if any game differs from bench/results/dev
npm run bench -- --set test --update       # rewrite bench/results/test and bench/RESULTS.md
npm run bench -- --set dev --agents survival@1 --board 10x10   # a quick look
npm run bench -- --set test --timing       # also time each agent's decisions
```

The headline number is **fill**, food eaten as a share of the board, on the 20x20 test set. A challenger beats a baseline when, paired by seed, the 95% lower bound of its lead is above zero. Current numbers are in [bench/RESULTS.md](bench/RESULTS.md). Every pull request replays the dev set, and every release replays the test set; any changed game fails the check, so a baseline can't drift unnoticed.

## Develop

```sh
npm ci
npm run dev      # local dev server
npm test         # unit tests
npm run lint     # ESLint + Prettier
npm run build    # production build to dist/
```

Pushes to `main` deploy to GitHub Pages through GitHub Actions.

## Releasing

1. Bump `version` in `package.json` (semantic versioning).
2. Add a `## <version> - <date>` section to `CHANGELOG.md`.
3. Merge to `main`.

The Release workflow then checks the build and replays the benchmark's test set, tags `v<version>`, and publishes a GitHub Release with the changelog section as notes the built game as a zip, and the benchmark report as a second zip. A version that is already tagged is skipped, so other merges to `main` do nothing. It can also be run by hand from the Actions tab.
