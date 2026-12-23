# Playtest note: milestone 6 (feel)

Checked in headless Chromium at 390x844. Sound could not be heard in the headless browser; it was checked only for errors. Not yet checked on a real phone.

What felt off, and what was fixed:

- The replay screen's buttons could not be pressed: the menu layer was catching every tap outside the game screen. Replays now count as an in-game screen.
- "Last 3s" wrapped onto two lines at 12 px. The two replay buttons on game over now use a smaller size.
- The title snake (CSS box-shadows) looked rough. It is now drawn from the theme's own sprites, so a new theme changes it too.
- Focus rings showed on phones when a menu opened. They now only show after a key press.

Added for feel:

- The snake opens its mouth when the food is right ahead, and blinks now and then.
- Eating gets a two-note blip that rises a little as the score grows; turning has a very quiet tick; crashing has a noise burst with a falling tone; new best and a cleared board have short jingles; the countdown beeps.

Still to check on a real phone:

- Sound levels on a phone speaker, and whether the turn tick is welcome or annoying.
