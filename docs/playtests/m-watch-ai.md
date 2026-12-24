# Playtest note: Watch AI (1.1.0)

Checked in headless Chromium at 390x844 (a phone-sized screen):

- Title shows Watch AI under Best runs. The menu lists the five agents (two rows), the board (20x20 or 10x10) and the seed (Daily, Random, or a typed number). Each agent shows a one-line description.
- Hamiltonian on today's daily: the run is worked out in the worker in under a second, then plays with the label HAMILTONIAN. Speed cycles 1x, 2x, 4x, 16x and 64x. "Last 3s" jumps to the end, which shows 397 (the full 20x20 board).
- Survival on 10x10 with seed 42 plays with the label SURVIVAL.
- Nothing was written to local storage, so AI runs never touch bests or dailies.
- No console errors.

What felt off and was fixed: with six controls (Pause, speed, Share, Last 3s, Exit, plus the label) the replay bar overflowed a 390 px screen, pushing the page wider and cutting off Exit and the pause button. AI replays now put the label on its own row and share the width between the buttons.

Checks still to do on a real phone:

- 64x on a low-end Android phone stays smooth enough to follow.
- Share on an AI run opens the share sheet, and the link opens as "Snacks AI Survival · score" with Watch.
- The worker loads offline after the app is installed.

![Watch AI menu](../images/watch-ai-menu.png) ![Hamiltonian at 64x](../images/watch-ai-replay.png)
