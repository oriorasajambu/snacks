# Playtest note: milestone 3 (playable)

Checked in headless Chromium at a 390x844 phone viewport (2x pixel ratio). Not yet checked on a real phone; that is the remaining check for this milestone.

What felt off, and what was fixed:

- The snake read as a thin stick (4 px of an 8 px cell). Widened the tube to 6 px with a shade edge and a highlight line, and tapered the tail.
- The D-pad took a third of the screen on phones even though swipe is the default. It now hides unless the controls setting asks for it (setting arrives in milestone 4).
- Swipes that started on a button were captured by the swipe handler and the button never clicked. Swipes now ignore presses that start on buttons and form controls.

Still to tune on a real phone:

- Swipe threshold (24 px) and whether one-finger multi-turns feel reliable.
- Normal preset speed at 8 to 14 ticks per second.
