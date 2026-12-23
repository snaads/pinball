## Pinball (working title)

**Goal:** An original pixel-art pinball game for Sander and friends, in the spirit of Pokémon Pinball: Ruby & Sapphire. Physics that feel like a real machine, plus a deep layer of things to do beyond score: collecting, modes, secret routes, mini-games, many boards.

**In scope for v1, the "physics lab":**
- One simple table: two flippers, plunger, slingshots, a few bumpers, one loop or ramp, inlanes/outlanes, drain.
- Hand-written physics: fixed high-rate substeps with swept collision, so the ball never passes through anything.
- Real-pinball flipper control. Flipper strength is always the same; shot angle and power come from timing, where the ball sits on the flipper, and tap length (short taps give partial strokes).
- These flipper skills must work: cradle, drop catch, live catch, dead-flipper pass, post pass, tip pass. Plus nudge and tilt.
- Runs in the browser on desktop (keyboard, gamepad as buttons) and on phone (touch) from day one.
- Simple placeholder pixel art by Claude: low internal resolution, scaled up crisply.
- Basic synthesized hit sounds (flipper, bumper, drain), because sound is part of the feel.
- A tuning panel for the physics values, so the feel can be adjusted while playing.
- Done when: you can cradle, pass and aim shots on purpose, and it feels right to you on desktop and on phone.

**Explicitly out of scope (for now):**
- Collecting, modes, coins/shop, bonus stages, multiple boards, secret routes, mini-games. All planned; all wait until the physics lab is signed off.
- Analog or pressure-sensitive flipper strength, and charge-by-holding. Decided: pure real-pinball.
- 3D graphics, native app builds, public release.

**Constraints:**
- Original work: borrow the structure of Pokémon Pinball, never its names, characters, art, music or table layouts.
- Browser first, desktop and phone. Keyboard, touch and gamepad input.
- Simple web stack, no general-purpose physics engine (they feel mushy and let fast balls pass through flippers).
- No deadline mentioned.

**Decided on 23 Dec 2026** (details in DESIGN.md):
- No collecting. The game is about standout boards, each with its own look, physics twist and mini-games.
- The look: GBA-era pixel art lit as if it were 3D, with light playing a huge part.
- Modes: Fun (unlimited balls), Competitive (high score per board), Endless (one ball, random board changes).
- One screen per board, whole board in view, portrait. Phone is the main target.
- Stays in the browser (WebGL2), playable on iPhone from the home screen.

**Open unknowns, decide later:**
- The game's name.
- Art specifics: internal resolution, palette, which pieces you'll redraw yourself.
- Mini-games: small bonus tables like R&S's boss stages, non-pinball games, or both? (DESIGN.md proposes bonus tables first.)
- How over the top: how many boards in the end.
- Music: how much, and when.

**Related precedent:**
- Pokémon Pinball: Ruby & Sapphire: modes with timers, a catch loop, travel between maps with their own creature pools, a secret Ruins area, bonus boss tables, coins and a shop, ball upgrades, outlane kickback.
- 3D Pinball Space Cadet: the one everyone had on their home computer.
- Your own Death Rally browser game: plain JavaScript, canvas, physics in 120 Hz substeps.
