# Snacks

A pixel-art snake game for the browser, playable offline as an installable app.

- Classic mode with three speed presets (Chill, Normal, Frenzy).
- A daily challenge: the same board for everyone, resetting at midnight UTC.
- Every run is saved as a seed plus inputs, so it can be replayed exactly.

The engine is deterministic and has no ties to the browser, so an AI can play it later.

## Develop

```sh
npm ci
npm run dev      # local dev server
npm test         # unit tests
npm run lint     # ESLint + Prettier
npm run build    # production build to dist/
```

Pushes to `main` deploy to GitHub Pages through GitHub Actions.
