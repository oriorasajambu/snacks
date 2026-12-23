# Changelog

All notable changes to Snacks are recorded here. Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- Project scaffold: Vite, TypeScript (strict), ESLint, Prettier, Vitest.
- CI on pull requests and GitHub Pages deploy on push to `main`.
- Deterministic game engine (`src/engine`): fixed ticks, seeded food, classic tail rule, wall and body deaths, full board ends as a win. Board size 3 to 50.
- Seeded random number generator (`src/rng`, sfc32) and a separate cosmetic generator.
- Replays as seed plus inputs (`src/replay`): recorder, player with seek, encode, decode and verify.
- AI groundwork (`src/ai`): observation, absolute and relative actions, grid channels for neural networks, and a headless `runGame` runner.
- Engine, replay and determinism tests, including saved golden replays.
