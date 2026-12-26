# Game design (working draft)

Updated 23 Dec 2026: the creatures are gone. The game is about great-looking boards, lit for real.

## Where we are (23 Dec)

- **Gameplay feel:** about 90%. The rest can only be tuned on real boards.
- **Looks:** about 50%. The pixel style is right, but it reads too serious and too flat.
- **Board design:** 0%. We design the boards together, step by step.

## The look we're after

Cute, cozy GBA-era pixel art like Ruby & Sapphire: bright friendly colours, chunky pieces,
dark outlines. On top of that comes lighting that was impossible back then: loud, modern, alive.

- **Light and shadow are loud.** Every raised piece throws a clear shadow. Coloured light pools
  sit on the playfield, and lights move, so their shadows move too.
- **Mid-tone playfields**, light enough that shadows and coloured light both show. A black
  board hides its shadows.
- **The ball is the star:** chrome, catching every light, throwing a shadow from each one.
- **Nothing feels flat:** bumpers flood their surroundings with light when hit, and lamps glow
  onto everything near them.
- The art is designed by hand. Generating it is not the focus.

## The idea

A pinball game made of standout boards. The art is Game Boy Advance-era pixel art: clean like
Pokémon Pinball Ruby & Sapphire, clearly made of pixels, but not 8-bit. The lighting behaves as if
the board were 3D. Every board is built with height, so real light and shadow fall across the
pixels:

- lamps spill coloured light onto the playfield around them
- bumpers flash and light up their surroundings
- metal rails and posts catch highlights
- the ball is a chrome ball that reflects the lights and the board around it
- light shows: lights go out leaving only a few on, sweep across the board, or flash

## Modes

- **Fun:** unlimited balls.
- **Competitive:** three balls, with a high score kept per board.
- **Endless:** one ball, played as long as you can. Every so often you're moved to a random other
  board. This needs at least two boards.

## Boards

Each board has its own look, its own twist on how the ball moves, and its own mini-games. All of
them use the same light engine.

- **Space** (first): generative. The nebula, the stars and the planet bumpers come out different
  every game. A black hole in the middle bends passing shots.
- **Grid:** Tron-like. A black board with glowing neon lines and light trails behind the ball.
- **Swamp:** fog drifting over the board, so lights glow through the haze and the ball goes
  dim when it's far from them.

## The light engine

- **Resolution:** 240 × 480 pixels for the table plus a 20-pixel score bar, scaled up with hard
  pixel edges.
- **What each pixel knows:** its colour, its height, which way its surface faces, and what it's
  made of: paint, metal, plastic, rubber or a glass insert. All of this is built automatically
  from the board's shapes. Nothing is hand-painted per lighting state.
- **Lights are points in 3D:** a lamp hovers just above each insert, a light sits inside each
  bumper cap, flashers stand at the sides, and a coloured strip runs along the bottom. Each light
  reaches pixels by distance and angle, with shadows traced through the height map. The ball
  casts a shadow from every light, as on a real machine.
- **The ball** reflects the lights as glints, and reflects the lit board around it as it rolls.
- **It stays pixel art:** light falls off in steps, colours are cut to 15-bit (the GBA's colour
  depth), and glow spreads in whole pixels as flat rings, like hand-drawn glow. Pixel edges get
  a little extra contrast so details stay crisp at phone size. No dither grain.
- **Lights can go out:** the general light dims and only the lights chosen to stay on keep
  burning.

## Boards in layers, and stages

Boards should feel elaborate: tunnels and metal tubes running over each other, catching the ball
and carrying it somewhere else.

- **Ramps and tubes on a second level.** The ball rides over the playfield and drops back in
  somewhere else, often into an inlane, so you get it back.
- **Stages per board.** A board can transform: routes shift, a ramp lifts, new targets rise, a
  black hole opens a mini-game.
- **The camera can leave the main view.** The main view always shows the whole board.
  Going off-screen is a deliberate beat (a transit): once the ball has passed a commit point
  with momentum, play freezes while the camera scrolls, then the ball carries on exactly as
  it was. A shot that doesn't commit never moves the camera. Every off-screen moment works
  this way, in any direction. Commit points sit where the ball is visible in both views.
- **Rails that come and go.** Rails that are part of the main board stay. Rails for a
  special route rise out of the board when needed and sink back in afterwards, so they
  don't clutter the board when they're not in play.
- **Routes don't need to run all the way home.** A rail can end early and send the ball on
  a calculated arc into an inlane: same landing every time.
- **Track switches** ("wissels") to send the ball down different routes: still to build.
- **Mouths help a little.** A ball hitting a ramp or tube mouth at an angle is turned to go
  straight in, keeping its speed (tunable, under Feel).

## Lessons kept from the reference boards

- Every board has the same lower third (flippers, slings, inlanes, outlanes), so the flipper
  feel holds everywhere.
- Good shots should bring the ball back to a flipper.
- Lamps point at the shot that matters now.
- Ramps cross over the board on a second level. The physics can't do this yet; it comes later.

## Board 1: Moonshot (built, first version)

Sketch: [design/board1-sketch.svg](design/board1-sketch.svg) (the layout has moved a little since:
the rocket now stands right of the launch tube, and the beacons sit lower). Fuel the rocket,
launch to the moon, stay out of the black hole. Rules live in
[src/boards/moonshot.ts](src/boards/moonshot.ts), the layout in [src/table/space.ts](src/table/space.ts).

- **Fuel the rocket (3 stages):** the fuel ramp, a comet orbit made while the comet is over the
  top (the orbit arrow blinks), or all three beacons. Each stage is a show: lights dip, the
  rocket flashes white, its fuel cell blinks then stays lit, the pad lights chase. Full, the
  engines idle and the launch key starts blinking.
- **The launch key** (left wall) arms the launch: the gantry gate opens and a track-switch
  rail rises from the fuel ramp's end down to the launch pad.
- **Launch:** a gantry shot (or the switched ramp) is held on the pad. Lights out, 3-2-1,
  the engines roar up, lift-off, and the turbo at the tube's end shoots the ball into the
  moon stage.
- **Destinations:** every launch flies somewhere new, in turn: MOON, MARS, ICE, JUNGLE,
  CRYSTAL ([src/table/destinations.ts](src/table/destinations.ts)). Each has its own moons,
  floor colours, light tint, gravity, and layout of moons and floating asteroids. Three
  rocks on each world build its BASE (25000); the first base raises the orbital ring.
- **The stage round:** pitch black, a little light seeping up from the board below. Every
  hit lights its moon (fading slowly) and softly wakes its neighbours; the stage's light
  rises and a ring of lamps round the rim fills up, and drains again if you stop hitting.
  Lit all the way: FULL <WORLD> 50000, the stage blazes, then goes dark for another go.
  Tuned so about one round in five gets there, on every world.
- **Black hole:** no pull to speak of and no catching until charged. Each shot through its
  centre adds one of 20 levels, shown only by the hole itself growing and burning brighter
  (no text). Fully charged it swallows almost every shot up to ~900 px/s. It lets go by
  force: fast, random, never into a 70-degree wedge towards the flippers.
- **Planets:** they spin slowly, each at its own speed. Each hit fades the coloured ring
  round one (and dims its light); the fourth bursts it into bits for points by kind,
  and a new one pops in. Rocky 1000 ... lava 5000, and the rare ringed planet 10000.
- **Asteroid storm:** the rubble of every fifth planet you burst comes down: five asteroids
  rise above the flippers. They bounce
  the ball back hard and at random; a hit destroys one; clear them all for a bonus, or wait
  15 seconds for the storm to pass.
- **Comet ball:** five dots under the score count planets burst; five starts the comet
  ball (2x for 20 s, a burning tail, play a touch faster), with a timer bar. During it,
  each planet burst adds 4 s and turns a dot pink; five pink: MEGA COMET 3x, bigger fire.
  The top lanes give 5000.
- **Comets in the sky** (just looks): one more for every orbit (up to 5), the big one over
  the planets for a full plunge that makes it round the top. All explode when the ball's
  lost.
- **The launch button** (left wall), seen from the side: a big red movie button on a thin
  grey base plate. Only the plate shows until the rocket is full; then the button slides
  out towards the arrow (the target moves with it), pulsing slowly; armed, it's half in. A faint dashed cyan line runs in an
  S to the gate (cyan) and flows towards it once the rocket is full. The gate sits up the
  tube beside the rocket's base, and blinks red (the table dims) when hit while shut.
- **Countdown:** play freezes, the lights go out, 3-2-1 in huge digits mid-screen.
- **Fuel ramp:** soft lavender bars along it light up green behind the ball (and go out
  again if it rolls back); made, they flash. A hazard-striped lid just past its end swings
  down as the ball drops into the left inlane. A solid foot under its low start (and under the low launch tube)
  stops balls passing through from behind (both invisible). A planet sits under it on the
  right. The top-left corner has no room for one: the orbit, the full plunger shot and
  the ramp's drop all pass through it.
- **Planets:** besides the field of three, one under the fuel ramp on the right, and one
  left of the black hole that sinks away while the rocket is full (it sits in front of the
  launch tube) and pops back up after lift-off.
- **Light:** Board lights only is the default: no overhead light, everything lit by the
  board itself: lamps, planets, flipper underglow (green left, purple right), the ball's
  own light (flashing on hits), the fuel ramp's glowing rails and green bars, softly
  glowing walls (magenta to cyan, dark at the top), and the biggest stars. A Brightness setting
  (1.5 by default) lifts the whole picture: black stays black, the lit parts rise. Moody and
  Classic in the panel, L cycles.
- **The orbit:** shoot the far-left lane; the ball goes up, round the top arch and down the
  right. Every orbit gives fuel. A soft guide below the entrance catches shots that come in
  a little low; magenta chevrons light the way in (1, 2, 3). A sunrise follows the ball
  round the top arch, and the whole arch flares when it's made. (The comet is scenery.)
- **Black hole:** each shot through it (within 14 px of the centre) charges it two steps;
  ten for full. Its glow grows and brightens with the charge. The H shot charges it first.
- **SHIELD** in faint letters down the wall by the dishes, two per dish, lit with it.
- **Left outlane:** a small kink low on the left wall steers wall-huggers to the inlane.
- **Moon stage:** a mini flipper on the lower-left wall (left button).
- **Repulsor:** a ball coming down between the flippers faster than 480 px/s is thrown
  back up; slow and missed balls drain.
- **Comet fire:** the ball leaves fire blobs behind where it's been; they shrink and cool
  (white, yellow, orange, red); still, it burns in place.
- **Satellite dishes** (right wall, the beacons): grey until hit, then lit with a little
  antenna popping out (not solid). All three lit: their beams meet in one point and fly
  on as one beam to an outlane, where a green SHIELD comes up (with both shields up, the
  beam fuels the rocket instead); then the dishes go dark. A shield throws the ball back
  up once and breaks into sparks.
- **The rocket** hovers over its pad: not solid, the ball rolls behind it.
- **Messages** take over the score bar in big letters for a moment; nothing is written on
  the playfield.
- **Still open:** the name (working: Moonshot), the board width, what Event Horizon is (three
  black hole catches score a bonus for now), and how all of it feels in real play.

## The first board: Space (now a look test)

- The current Space board is where the look gets worked out. The real first board gets designed
  together.
- **Art:** fixed, not generated each game. U still rolls a new variation, just for fun.
- **Black hole:** a gravity well in the middle of the board. Fast shots bend around it. A slow
  ball falls in, the lights go out, and after a moment it's spat back out towards a flipper.
- **Planets** as bumpers, each with a light inside that flashes when hit.
- **Comet orbit** around the top, **warp lanes** across the top, **beacon targets** on the right.
- **Lower third:** the physics lab's tested layout.

## Platform

Browser with WebGL2. It runs on iPhone (add it to the home screen to get full screen) and on
desktop. Native Metal isn't needed at this resolution, and staying in the browser keeps the
physics engine and its tests. Revisit if the iPhone struggles or we want haptics.

## Build order

1. ~~The light engine and the Space board.~~ Done.
2. The look: cozy pixel art with loud light (in progress).
3. ~~Ramps and tubes on a second level, and the camera following the ball into upper stages.~~
   Done: plastic ramps, wire rails, glass tubes, an upper stage, a following camera.
4. Design board 1 together: theme, sketch, layout, stages.
5. The modes, with a high score per board.
6. More boards, mini-games, Endless mode.

The physics lab stays in as a practice board.

## Open, decide later

- The game's name.
- Music.
- The mini-games for each board.
