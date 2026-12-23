# Playtest note: milestones 4 and 5 (game structure and daily)

Checked in headless Chromium at 390x844 (portrait phone), 844x390 (landscape phone) and 1280x800 (desktop). Not yet checked on a real phone.

What felt off, and what was fixed:

- Rio's first phone playtest: the swipe felt good and responsive, but Normal was too fast. All three presets were slowed: Chill 6 to 10 became 4.5 to 7, Normal 8 to 14 became 6 to 10, Frenzy 11 to 20 became 8.5 to 15 ticks per second, with a gentler speed-up per food.

- The "Swipe to start" hint sat in the middle of the board, right over the snake's starting cell. It now sits near the bottom of the board.
- The start hint said "Swipe" even when the controls setting is D-pad only. It now says "Tap a direction to start" in that case, and "Press an arrow" on desktop.
- The best score in the HUD gave no sign when you passed it mid-run. It now switches to gold and bumps once when beaten.

Still to look at:

- `LAUNCH_DAY` was set at the 1.0.0 release to 2026-12-23 (UTC), the board that was live when Rio said go.
- The landscape board is small on short phones because the HUD takes a full row; a slimmer landscape HUD may help.
- The title's pixel snake is drawn with CSS box-shadows and looks rough; it gets a proper sprite in milestone 6.
