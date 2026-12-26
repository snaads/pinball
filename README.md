# Pinball

An original pixel-art pinball game: Game Boy Advance-era pixel art, lit as if it were 3D.
See [DESIGN.md](DESIGN.md) for where it's going and [BRIEF.md](BRIEF.md) for how it
started.

**Play it:** https://snaads.github.io/pinball/ (works on a phone: hold the left or right half
for the flippers, drag down in the plunger lane to launch). Every push to `main` rebuilds it.

It opens on board 1, **Moonshot**: fuel the rocket, launch to the moon, stay out of the black
hole (the full rules are in [DESIGN.md](DESIGN.md)). Add `?board=lab` to the address for the plain
physics lab, and `?seed=123` to replay one particular generated universe.

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5180.

To try it on your phone on the same Wi-Fi, run `npm run dev:phone` and open
`http://<your-mac's-ip>:5180` on the phone. This makes the dev server reachable from
your local network while it runs.

```bash
npm test        # physics checks: cradle, no tunnelling, aiming, plunger, energy
npm run build   # production build into dist/
```

## Controls

| | Keyboard | Touch / mouse | Gamepad |
|---|---|---|---|
| Left flipper | Left Shift, Z, ← | hold left half | LB / LT |
| Right flipper | Right Shift, /, → | hold right half | RB / RT |
| Plunger | hold Space or ↓, release | drag down in the plunger lane, let go (only while a ball waits there; otherwise the whole right half is the right flipper) | A, or right stick down (analog) |
| Nudge | X, `.`, ↑ | flick at the top of the table | D-pad |
| Tuning panel | Tab | tap the score bar | |
| Practice feeds | 1–9, plus this board's shots on letters: O orbit, F fuel ramp, E launch tube, B launch button, H black hole, D shield dish | panel buttons | |
| Light looks | L cycles Classic / Moody / Board lights only (sliders in the panel) | panel | |
| New universe (regenerate the art) | U | panel button | |
| Pause / new ball | P / R | | Start |
| Slow motion, trail, collision view, mute | S, T, G, M | panel | |

Nudging too often gives a DANGER warning, then TILT (flippers die until the ball drains).

## The Space board

- A look test: a deep night sky with a faint milky way, hand-placed painted planets and
  sparkle stars, pastel planets as bumpers, and a comet circling the planets whose light
  (and the shadows it throws) moves with it. The art is fixed; U rolls a variation just for fun.
- **Ramp (left flipper):** a lilac plastic ramp up the right side and across the top, turning
  into a wire rail that brings the ball down into the left inlane. 2500 points. A weak
  shot rolls back out.
- **Glass tube to the moon stage (right flipper):** it ducks under the ramp and climbs over
  the top of the board, shooting the ball up into a raised moon stage. 5000 points.
- **Going off-screen (transits):** once a ball passes a tube's commit point with enough
  speed, play freezes while the camera scrolls, then the ball simply carries on as it was.
  From there the tube carries it the rest of the way. A shot that doesn't reach the commit
  point never moves the camera, even if it rolls out of view.
- **The moon stage:** the camera zooms in on it (1.22x) while it scrolls up, and the stage
  floats in a starry sky. It's a timed round in moon gravity (0.3x) with five moon bumpers and three
  asteroids floating round inside them, 250 points a hit, with the tally on screen and
  points popping up at every hit. For 7 seconds a glowing launch pad closes the funnel and
  kicks the ball back up. Then the return rail rises out of the board, the funnel opens,
  and the ball comes home.
- **Retractable rails:** the return rail only exists while it's needed. It rises out of the
  board, and once ridden it sinks back in towards its end, with a glowing edge where it
  goes under. It's short: at its end the ball leaves on an arc calculated from gravity to
  land in the right inlane every time.
- **Ramp & tube help** (under Feel): a ball that hits a ramp or tube mouth at an angle is
  turned to go straight in, keeping its speed, and eased to the middle of the funnel.
  0 = pure physics.
- **Black hole:** the middle of the board pulls on the ball. Fast shots bend around it. A
  slow ball falls in: the lights go out, the accretion disk flares, and after a moment the
  ball is dropped onto a flipper (sides alternate). Hold that flipper up to cradle it.
  7500 points.
- Everything else matches the lab: same lower third, lanes, targets, orbit, ball save
  and centre post. High scores are kept per board.

## How the light engine works

All in [src/render/](src/render/): [scene.ts](src/render/scene.ts) builds the board,
[shaders.ts](src/render/shaders.ts) lights it, [glRenderer.ts](src/render/glRenderer.ts)
runs it. It needs WebGL2; without it the game falls back to the old flat renderer.

- **Every pixel knows more than its colour.** When a board loads, its shapes become a
  height map with a surface direction, a material (paint, metal, plastic, rubber, glass
  insert) and a lamp for each of the 240 × 500 pixels. Rails are rounded, planets are
  domes, posts have rubber rings.
- **Lights are points in 3D:** general illumination along the walls, coloured strips
  under the bottom, a light inside every planet and slingshot, one above every insert,
  flashers in the top corners, the black hole's own glow, plus a soft overhead key light.
- **Shadows** from the board itself are traced through the height map once, when the
  board is built. The ball and flippers cast theirs live, from every light.
- **The ball is chrome:** it reflects the lit board around it, a dark room above, a big
  soft window of light, and a glint of every lamp.
- **It stays pixel art:** all light on a pixel is summed and cut into a few hard steps,
  every raised piece gets a dark cartoon outline, colours are cut to the GBA's 15-bit
  range, glow spreads in pixels, and the picture is scaled up with sharp pixel edges at
  any size.
- **Moving lights** (the comet) trace their shadows live every frame; everything else is
  baked.
- **Two layers.** Ramps, wire rails and glass tubes are drawn into a second layer above the
  playfield, with their own heights and transparency. They throw shadows onto the board,
  and a ball is drawn above or below them by its height, so it can pass under a ramp or
  ride on top of it.

## Ramps, tubes and stages (physics)

[src/physics/ramps.ts](src/physics/ramps.ts). A ramp is a smooth path through a few control
points (x, y, height) with walls on both sides. Its walls sit on the ramp's own layer, so a
ball on the playfield rolls underneath and two ramps can cross. Only the flared mouth stands
on the playfield. Uphill slows the ball and downhill speeds it up, so weak shots roll back.
A table can have an upper stage above the board (negative y) with a raised floor; the
camera goes up while a ball rides a tube marked `camera: 'up'`.
- **Light shows:** the general illumination can go out while lamps keep their state
  (on a lost ball, or when the black hole catches the ball), and flashers fire on big
  moments. All of this lives in [src/game.ts](src/game.ts).

A board's look is a separate file from its layout: [src/art/space.ts](src/art/space.ts)
holds the colours, the generative painting and the light rig;
[src/table/space.ts](src/table/space.ts) holds the shapes the ball collides with.

## Rules in the lab

- **Ball save:** for 10 seconds after you launch, a lost ball comes straight back and is
  fired out of the plunger again, once per ball. The diamond lamp between the flippers
  blinks while it is active. Set it under Feel (0 turns it off).
- **Centre post:** roll through both inlanes (their green lamps light) and a post rises
  between the flipper tips for 20 seconds. It blinks before it drops.
- Top lanes A-B-C, the three targets and the left orbit score bonuses. The flippers move
  the lit top lanes, like on a real machine.

## How the physics works

All the physics is in [src/physics/world.ts](src/physics/world.ts). It is written by hand; no physics engine.

- **1200 steps per second of game time.** The fastest ball moves less than half its own
  radius per step, so it can't pass through a wall or a flipper.
- **Inputs are timestamped.** A flip is applied on the physics step in which you pressed
  the key, not at the next screen refresh, so timing is exact to about a millisecond.
- **Flippers are real rotating bodies with mass.** A ball's speed comes from how fast the
  flipper surface moves where it touches: slow near the pivot, fastest on the upper-middle
  "sweet spot". Its direction comes from the flipper's angle at the moment the ball leaves.
  The very tip gives weaker shots that go further across the table, as on a real machine.
- **The rubber goes dead at speed.** Soft hits bounce, hard hits are absorbed. This is what
  makes cradling, drop catches and dead-flipper passes possible.
- **A resting ball is carried, not bounced.** When a flipper swings up under a ball that
  is already lying on it, it pushes the ball along. Only a fresh impact bounces.
- **The cradle is a real cradle.** The inlane guide ends just past the flipper's pivot,
  so a trapped ball rests on the flipper. Let go and it rolls down. Flip early (near the
  base) for a soft shot, later for a strong one.
- **Flipper strength is always the same**, as on a real machine. You control the shot with
  timing, where the ball sits on the flipper, and tap length: a short tap makes a partial
  swing.
- **The plunger is analog.** How far you pull sets the launch speed.

Every number that shapes the feel is in [src/physics/params.ts](src/physics/params.ts).
The tuning panel shows five main knobs under **Feel**: game speed, gravity, flipper
power, bounciness, and bumper & slingshot power. Everything else is under **Advanced**.
Changes are saved in the browser; **Reset to defaults** undoes them.

## Layout

```
src/physics/   params, shapes, the simulation (no DOM, testable in Node)
src/table/     board layouts: kit.ts (shared lower third), space.ts, lab.ts
src/art/       board looks: space.ts (generative), noise.ts
src/render/    light engine (scene, shaders, glRenderer), art types, old flat renderer, font
src/input/     keyboard, touch, gamepad → timestamped actions
src/audio/     synthesised sound effects and rolling rumble
src/ui/        tuning panel
src/game.ts    score, lamps, tilt, ball serving
src/main.ts    boot and fixed-step main loop
tests/         physics, rules and black hole checks
```
