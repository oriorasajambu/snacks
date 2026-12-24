# Playtest note: Arcade (1.2.0)

Checked in headless Chromium at 390x844 (a phone-sized screen), on each pull request of the stack and again on the release branch:

- The title shows Arcade under Play, with no address switch needed. The Arcade screen lists Party, Labyrinth, Warp and Rush with their bests, and Custom with the five switches.
- Each feature was played on its own in Custom and together in Party: maze walls, portals with the snake crossing them, each power-up's sprite, chip and effect, steak's extra foods, the dash button's ring through on, cooldown and ready, and the fog with remembered walls and the food arrow.
- Bests are kept per mix and speed; Custom keeps none. Share links and Best runs replay Arcade runs exactly.
- Watch AI plays the named mixes on 20x20; Settings has the dash button's side.
- No console errors.

What felt off and was fixed during the build: the fog let unseen walls and food show through faintly (now fully dark), and the effect chips used the system font instead of the game's.

Checks still to do on a real phone:

- The dash button is easy to reach with a thumb, and isn't pressed by accident while swiping near it, on both sides.
- Swipes near the dash button still turn the snake.
- The mushroom's purple frame and reversed controls are clear enough to notice in time.
- The cloak's blinking near its end reads as "about to end".
- At the fog's edge, the food arrow is easy to follow.
- Portals are easy to spot when they open, and the snake coming out the other side is easy to follow.
- Frenzy with coffee (the fastest the game goes) is still playable.
- On a keyboard, Space dashes in modes with dash (P pauses there).

![Arcade menu](../images/arcade-menu.png) ![Labyrinth fog](../images/arcade-fog.png) ![Dash](../images/arcade-dash.png) ![Mushroom](../images/arcade-mushroom.png)
