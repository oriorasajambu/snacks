# Snacks

A pixel-art snake game for the browser, playable offline as an installable app.

- Classic mode with three speed presets (Chill, Normal, Frenzy).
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

The Release workflow then checks the build, tags `v<version>`, and publishes a GitHub Release with the changelog section as notes and the built game as a zip. A version that is already tagged is skipped, so other merges to `main` do nothing. It can also be run by hand from the Actions tab.
