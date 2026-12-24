# Arcade rules (rules version 1)

This sheet is the reference for how Arcade plays. The engine in `src/engine/arcade/` follows it exactly, and the golden runs in `tests/golden/arcade/` pin it down tick by tick. A copy of the engine in another language (the Python copy planned for training) has to match this sheet and those runs.

Classic is not touched by any of this. A Classic game has no `mods` in its config, runs the Classic step function, and keeps engine version 1.

If a rule or a number on this page changes in a way that could change a replay, bump `ARCADE_RULES` in `src/engine/arcade/rules.ts` and regenerate the golden runs. Old replays then say which rules they were played under and are refused by a game that doesn't know them.

## The switches

An Arcade game is a normal game config plus `mods`:

| Field      | Meaning                                                               |
| ---------- | --------------------------------------------------------------------- |
| `v`        | Arcade rules version, `1`                                             |
| `powerups` | Coffee, ice cube, black mushroom, cloak and steak appear on the board |
| `dash`     | The player can hold dash to move twice as fast                        |
| `maze`     | Wall blocks are placed on the board (needs an even width and height)  |
| `fog`      | The player and any AI only see the cells around the head              |
| `portals`  | A pair of portals opens now and then                                  |

Any mix of switches is a valid game, including all off (Classic rules with Arcade timing). The game ships four named mixes, all on a 20x20 board:

| Mix       | Switches                 |
| --------- | ------------------------ |
| Party     | all five                 |
| Labyrinth | maze, fog                |
| Warp      | portals, power-ups, dash |
| Rush      | power-ups, dash          |

Custom is any other set, picked by hand. It has no bests.

## Time

Arcade keeps a game clock in whole microseconds, `clockUs`, which starts at 0. Each tick is one move, and the clock moves on by that move's length.

Move rates are in thousandths of a move per second, so everything stays in whole numbers:

| Preset | Start | Per food | Top   |
| ------ | ----- | -------- | ----- |
| Chill  | 4500  | +80      | 7000  |
| Normal | 6000  | +120     | 10000 |
| Frenzy | 8500  | +200     | 15000 |

The rate for a move is:

1. `min(top, start + perFood * score)`
2. times 3/2 if coffee is on, rounded down
3. times 3/5 if the ice cube is on, rounded down
4. times 2/1 if dash is on, rounded down
5. held between 3000 and 20000

The move's length is `floor(1_000_000_000 / rate)` microseconds. Coffee and the ice cube never stack: eating one cancels the other.

## Random streams

Each feature draws from its own random stream, so turning one switch on doesn't change what another does with the same seed.

| Stream  | Seed                                            | Used for                                             |
| ------- | ----------------------------------------------- | ---------------------------------------------------- |
| Game    | the game seed                                   | the main food, as in Classic                         |
| Maze    | `mix32(seed ^ hashString("snacks-maze-v1"))`    | the maze                                             |
| Items   | `mix32(seed ^ hashString("snacks-items-v1"))`   | power-up waits, cells and types, steak's extra foods |
| Portals | `mix32(seed ^ hashString("snacks-portals-v1"))` | portal cells                                         |

The generator is the same sfc32 as Classic (`src/rng`). A draw from a list picks `nextInt(stream, list.length)` as an index. Lists of cells are always in row-major order (top row first, left to right).

## Placement

What is in the way when something new is placed: maze walls, open portals, the power-up on the board, extra foods, the snake, and (except for the main food itself) the main food.

- **Main food:** any free cell. It never lands on a wall, a portal, the power-up or an extra food.
- **Power-up:** any free cell at least 3 moves from the head (Manhattan distance). Then its type is drawn evenly from coffee, ice, mushroom, cloak, steak, in that order.
- **Extra foods (steak):** up to 3 free cells, one draw at a time, never more than 6 on the board, and always leaving one free cell for the main food if it's missing.
- **Portals:** the first cell is drawn from free cells at least 3 moves from the head whose 4 neighbours are all inside the board and not walls. The second is drawn from those same cells at least 8 moves from the first. If either list is empty, nothing opens and the next tick tries again (the stream has still moved on by the draws made).

## The maze

The board is a grid of 2x2 blocks, and walls are whole blocks. So every corridor is at least 2 cells wide, and there are no 1-wide dead ends.

- First a target is drawn: between 10% and 15% of the blocks (rounded) will be walls. On a 20x20 board that's 10 to 15 of the 100 blocks.
- Then pieces are tried, up to 200 tries in all, until the target is reached. Each try draws a piece (a bar of 1, 2 or 3 blocks, or an L of 3 blocks), a quarter turn (0 to 3) and a block for its corner.
- A piece is skipped if it would go past the most walls allowed, leave the board, cover the clear zone around the start (the snake's blocks, a row above them and 3 blocks ahead), share a side with a wall already placed, or cut the open blocks into two parts.

Because the open blocks stay connected, a loop through every open cell always exists (the walk round a spanning tree of the open blocks), so a full board can still be won. `mazeCycle` builds that loop; the Hamiltonian baseline uses it.

## Portals

- The first pair opens 8 s into the run. A pair stays open 10 s and blinks for its last 2 s.
- When the head steps onto a portal, it comes out on the other one, keeping its direction. The body follows the same path, so for a while the body is in two parts.
- A pair closes once its 10 s are up and no part of the body is still crossing (no two body cells next to each other in the list are more than one cell apart). Then 5 s pass before the next pair.

## Power-ups

- The first power-up appears 6 to 10 s into the run (a whole number of milliseconds drawn from the items stream). After one is eaten or goes away, the next comes 6 to 10 s later.
- A power-up stays on the board 8 s and blinks for its last 2 s.
- Eating one doesn't grow the snake or add to the score.

| Power-up       | Effect                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| Coffee         | 3/2 speed for 5 s; cancels the ice cube                                                                          |
| Ice cube       | 3/5 speed for 5 s; cancels coffee                                                                                |
| Black mushroom | Controls are reversed for 5 s: each direction pressed is turned half round                                       |
| Cloak          | The head passes through the body for 4 s; if it ends with the head on the body, it lasts until the head is clear |
| Steak          | Up to 3 extra foods; each is worth 1 point, grows the snake and lasts 10 s, blinking its last 2 s                |

Eating a power-up again while its effect is on starts its time again from now. Under the mushroom, a press that turns into a reverse is ignored, as any reverse is.

## Dash

- Holding dash makes each move twice as fast (after coffee and ice), for up to 2 s.
- Letting go, or reaching 2 s, ends it and starts a 6 s cooldown, even after a short tap.
- A dash starts only on a fresh press while ready and while the run is playing. Holding the button through the cooldown doesn't start a new one; it has to be pressed again.

## Fog

The fog never changes the rules. It only changes what the player sees and what an AI is given.

- The view is 7 cells wide and 9 deep and turns with the head: 3 cells to each side, 3 behind and 5 ahead.
- Outside it the board is dark. Walls and portals the player has seen stay faintly drawn.
- When the food is out of view, an arrow on the view's edge points at it (−1, 0 or 1 on each axis).

## One tick, in order

1. **Input.** Under the mushroom the direction is turned half round. A reverse of the current direction is ignored. In `ready`, nothing happens until a direction is accepted, and that tick starts the run. Then dash is read (start, end or nothing).
2. **Move length,** from the effects on before this move and the dash state just read.
3. **Move the head** one cell. If that cell is an open portal, the head is put on the other portal.
4. **Clock.** `clockUs` moves on by the move length, also on a tick where the snake dies.
5. **Collisions,** checked on the cell stepped onto: the board's edge (`wall`), then a maze wall (`maze`). Then the body (`self`) on the cell the head lands on, unless the cloak is on. The tail's cell is safe unless the snake eats this tick.
6. **Eat.** The main food or an extra food gives 1 point and grows the snake. A power-up on that cell is eaten too: its effect starts (steak places its extra foods now) and the next power-up wait is drawn.
7. **Tail.** The tail moves on unless the snake ate food.
8. **Main food.** If it was eaten, a new one is drawn from the game stream.
9. **Timers,** in this order: coffee, ice and mushroom end; dash moves from on to cooldown, or from cooldown to ready; extra foods time out; the power-up on the board times out (and the next wait is drawn); portals close (if the body is clear); the cloak ends (if the head is clear of the body).
10. **Spawns,** in this order: the power-up if its wait is over, then portals if their gap is over.
11. **Win** if there's no main food and no free cell left. Walls and open portals don't count as free; the power-up and extra foods do, because the snake still has to fill those cells.

## Replays and links

- Arcade replays use format 2. Inputs are a list of `[tick, code]` pairs, where codes 0 to 3 are directions and 4 and 5 are dash down and up. Dash changes are only recorded when dash is on. More than one input can share a tick (a dash change and a turn).
- Share links for Arcade runs use link version 2. After the mode they add a mods byte (bit 0 power-ups, 1 dash, 2 maze, 3 fog, 4 portals) and the rules version. Mode 3 is an Arcade player's run with its mix id. Inputs are `varint(tickDelta * 8 + code)`.
- Classic replays and links keep format 1, so older copies of the game still open them.
