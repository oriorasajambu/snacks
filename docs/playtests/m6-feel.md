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

## Follow-up after Rio's phone test

- The eyes were too small to read on a phone, so the blink barely showed. Heads are now 12x12 (2 px past the cell on each side) with 3x3 eyes and 2x2 pupils. The blink turns the whites into green lids with a dark line, lasts 180 ms every 2.8 s, and doubles up every third time.
- The open mouth was only a couple of pixels. It is now a wide-open pair of jaws with fangs, a dark mouth and a tongue.
- Before and after: `docs/images/head-sprites-before-after.png`.

## Second follow-up after Rio's phone test

- Dark dots on the snake's body (belly marks on every other cell) read as stray black pixels. Removed, in the game and in the title picture.
- The red dot before REPLAY was a text character that sat below the text's centre line. It is now a square drawn with CSS and centred with the text.
- The replay bar covered the bottom two rows of the board, which could hide food. It now sits under the board in the controls area.
- The crash face (green lids with dark crosses) was hard to see on a phone. It now has dark X marks on white eyes, as easy to see as the open eyes.

## Third follow-up after Rio's phone test

- Bends looked wrong: each body piece was drawn as its own bar, so the highlight stripe crossed itself in a "+" at every bend, the shadow broke at corners, and the thinner tail and the neck left notches. The body is now drawn as one tube lit from the top left: a shadow layer shifted 1 px down and right, a highlight layer, then the body. The highlight runs unbroken along every top and left edge and the shadow along every bottom and right edge, through bends and while gliding. The tail is the same width as the body, and the head's bottom rows are empty so the tube shows through at the neck.
- Close-ups: `docs/images/body-corners.png`.
