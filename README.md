# Project Copper

A **stealth RPG** built with React, Three.js, and TypeScript. Play it as a 2.5D diorama through a fixed axonometric (isometric) camera, or switch to **first person** and sneak the halls through your own eyes. You work school maintenance: strip copper,
brass, aluminum, and steel scrap out of the building, haul it to your van, and sell it. Don't let **Mr. Gravy** (the
boss) catch you red-handed. Three warnings and you're fired.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

| Script                   | What it does                                                   |
| ------------------------ | -------------------------------------------------------------- |
| `npm run dev`            | Vite dev server with HMR                                       |
| `npm run build`          | Type-check and build to `dist/`                                |
| `npm run build:artifact` | The whole game as one HTML file, for sharing as a link (below) |
| `npm run preview`        | Serve the production build                                     |
| `npm test`               | Unit + component tests (Vitest)                                |
| `npm run e2e`            | Playwright end-to-end tests (builds + previews)                |
| `npm run lint`           | ESLint, including architecture-boundary rules                  |
| `npm run typecheck`      | `tsc -b`                                                       |
| `npm run format`         | Prettier                                                       |
| `npm run check`          | lint + typecheck + test + build (what CI runs)                 |

> Running e2e in a container with a preinstalled Chromium? Point Playwright at it:
> `PLAYWRIGHT_CHROMIUM_PATH=/path/to/chromium npm run e2e`

### Controls

| Key           | Action                                             |
| ------------- | -------------------------------------------------- |
| WASD / arrows | Move (relative to the screen)                      |
| Shift         | Sprint (stamina, and it's loud)                    |
| E / Space     | **Hold** to scrap, unlock, sell, wake              |
| Q             | Character ability                                  |
| 1 / 2 / 3     | Use a gadget                                       |
| V             | Switch between top-down and first person           |
| M             | The map of what you've explored                    |
| Esc           | Pause / clock out early (and pick the camera here) |

**In first person** WASD walks where you look. Click the game to capture the mouse and look around with it (Esc lets it go); the left and right arrows turn too, so a keyboard alone is enough. You face, throw and reach wherever you look: with two fixtures in reach, the one you're looking at is the one you scrap. An arc around the crosshair shows who is noticing you and from which side (the bottom of the ring is behind you).

**On a phone or tablet** the HUD switches to thumb controls as soon as you touch the screen, and shrinks to one slim bar of glass chips across the top (clock and light gem, bag, who's noticed you, cash/hearts/XP, pause) so most of the screen is the school:

- Drag anywhere on the left half to walk. Ease off the stick to walk slowly.
- Hold the big hand button to scrap, unlock, sell or wake. It shows the action, and its ring fills as you work.
- Hold the 🏃 button next to it to sprint. Its ring is your stamina. The ✨ ability button's ring shows its charge. Gadgets sit above them.
- The eye button in the top bar switches to first person; drag anywhere on the right half to look around. Tap it again (it shows a diorama block) to go back.

Landscape is roomiest, but portrait works too (the bar takes two rows). `?touch` forces touch controls on a desktop. The pause menu has the camera switch and, in first person, how fast a drag turns you.

The game is built to be left and come back to on a phone. It pauses when you switch apps or lock the screen, keeps the screen awake while you play (lying low takes a while), and if the phone takes the graphics away while it's in the background, the same shift carries on, paused, when you return.

### Help along the way

- **The guide** says what to do next in a chip under the clock (scrap this, sell at the van, the whistle is close) and counts the steps there. It lays a trail on the floor to follow: chevrons, and in first person an arrow round the last corner. Scrap worth stripping glints. It can be turned off in the pause menu.
- **The map** (`M`, or the Map button) is a floor plan of everything you've seen so far, with you, the van and the way to your goal on it.
- **Aim assist** (first person) turns you to face what you start working on.
- **Pace.** Easygoing makes everyone slower to notice you and the shift longer, from your next shift.
- **On a phone**, a quick tap on Sprint or the hand button keeps it down by itself, which frees that thumb to look around. The pause menu can give the buttons to your left thumb instead.
- Clocking out early or starting over asks first when there's something to lose, and the end-of-day summary picks out the one thing most worth doing differently tomorrow.

### Playing from a link

`npm run build:artifact` writes `dist-artifact/project-copper.html`: the whole game in one file with nothing to fetch, made to be published as a [Claude artifact](https://claude.ai) and opened on a phone. It's a page fragment (the host supplies the `<html>` around it) that fills the frame it's given, and it leaves the top and bottom safe-area insets to the host, which already pads for them. Progress is saved in that page's own storage where there is any, and the game plays without it where there isn't.

### Graphics

The picture is rendered in high dynamic range and finished in screen space:

- **Baked light.** Every ceiling lamp, boiler fire, desk lamp and lit doorway is a pool of coloured light that stops at walls, baked on the GPU into one light map over the floor plan. Unlock a door and the hallway's light spills into the dark room behind it. A room's _level_ of light still comes from the game rules (it's what the HUD's light gem shows); the bake only decides where in the room it falls.
- **Materials.** Each kind of room has its own floor (waxed linoleum, planks, ceramic tile with grout, carpet, concrete, asphalt) with its own relief and gloss, sharp from a hand's width away. Glossy floors reflect the room, lamps and people included; a waxed hallway shows its ceiling lights as streaks in a soft glare, and wears the stains, dull patches and grit its traffic has left. Walls are painted block in courses, with a teal band below and a dark base. Paint, enamel and leather share a fine grain (mottling, scuffs, a tooth that breaks up a highlight), so nothing close to you is a flat colour.
- **Post-processing.** Ambient occlusion, bloom on anything that glows, filmic tone mapping, a colour grade and vignette, film grain and anti-aliasing. Exposure adapts like eyes do: step into a dark room and it opens up over a second or two. Top-down adds a tilt-shift blur toward the top and bottom of the screen for the miniature look; a chase pulses the edge of the screen red.
- **First person** puts the roof on: suspended ceilings with fluorescent panels that light the room, laid end to end down the halls; oak doors with wired glass standing open in their doorways; a pale haze that a long hallway dissolves into; a sky with drifting clouds, trees out to a hazy horizon, your shadow, and your reflection in a floor that is scuffed and gritty up close. Your own hands are in it: worn hide work gloves, seamed across the back and creased where the fingers fold, knit cuffs on jacket sleeves. The left hangs open in front of you; in the right is a rusty pipe wrench with a hooked jaw, held upright and catching the lamps. You look a little below level, as people walk (lower still on an upright phone), so the floor ahead and the trail on it fill the view.

It all scales with the device. If the frame rate drops, a computer sheds resolution first, then mirrored floors and the heavier post-processing, then reflections, and finally shadows, surface grain and post-processing altogether. A phone gives up the mirrored floor first and keeps its sharpness longer: what it runs short of is draw calls, not pixels. The frame rate is judged against what the screen is really being refreshed at, so a phone that Low Power Mode holds to 30 frames a second keeps everything.

## How it plays

- **Shifts.** Each day is a 5-minute shift. Sell scrap at the van; anything still in your bag when the whistle blows is lost.
- **Between shifts.** The hardware store has three tabs:
  - **Gear:** eight categories of tiered upgrades: boots, tools, bags, keys, gloves (scrap quietly), disguises (carry without looking guilty), radios (hear the boss from further away), and scrapyard deals (sell for more).
  - **Gadgets:** one-use items that carry over until used. Energy drinks give free sprinting. Whoopee cushions are thrown ahead and lure Mr. Gravy to the noise. Bolt cutters open a locked door instantly.
  - **Skills:** everything you do earns XP (scrapping, selling, doors, waking your coworker, finishing a shift, never getting caught). Each level is a skill point for four trees: **Shadow** (stealth), **Hustle** (speed and capacity), **Wheeler-Dealer** (money, an extra heart, and talking your way out of one catch per shift), and **Craftsman** (cleaner pulls and bigger finds).
- **Not every pull is clean.** Each job is botched (nothing usable), rough (part of it), clean, or a bonus find (extra metal). Better tools, the **Craftsman** skill tree, and a worker whose trade matches the fixture all push the odds toward clean pulls and bonus finds; the store shows your current botch and bonus chances. A botched fixture is still stripped, and still evidence.
- **Scrapping takes time, and fixtures take longer to come back.** Recharge times are double the design board's, so you can't just farm one room; spread out.
- **Mr. Gravy.** His vision cone is blocked by walls. He only cares if you're **carrying scrap** or **scrapping**: while he sees that, a detection meter fills, and when it's full he chases you.
  - **He plans his own rounds.** He picks rooms to drop in on, weighted toward ones he hasn't checked lately and ones where there's been trouble. He stops in the doorway and looks around. Keep hitting one room and he'll keep coming back to it.
  - **He notices things.** He spots stripped fixtures ("Somebody stripped this radiator!") and goes to look. He hears you sprint nearby (less through walls). Whoopee cushions lure him to the noise.
  - **He's hard to shake.** If he loses you he heads where you were running, not where he last saw you. Then he checks the hiding spots nearby, and sometimes stakes out the exit to your van. He talks while he works, so you can hear him coming.
  - If he catches you: you get a warning, your bag is confiscated, and you're escorted back to the van. Empty-handed, he just tells you to get back to work. He gets faster as the shift goes on and as you sell more.
- **Teachers** sit between students and the boss. Each one teaches at the front of their room, steps into the hall between lessons, and takes coffee breaks in the lounge. They notice scrapping _and_ full bags, and when they're sure they radio Mr. Gravy, who hurries over.
- **Earl, the head custodian,** works through a cleaning schedule: room after room, mopping a few spots in each, with trips back to his closet to wring out the mop. He doesn't care about full bags (he carries them all day), but:
  - He notices **stripped fixtures** as he goes, kneels to look, and may radio Mr. Gravy. He always calls in one that was stripped moments ago, and he gets less forgiving with every one he finds.
  - He calls in anyone he catches scrapping.
  - His **wet floors** squeak underfoot; Mr. Gravy hears it if he's close. Walk around them, wait for them to dry, or learn **Rubber Soles** (Shadow tree), which halves how far your squeaks and sprinting carry.
- **Students** have personalities, rolled each shift. Their look gives them away:

  | Look                  | Personality   | Behaviour                                                         |
  | --------------------- | ------------- | ----------------------------------------------------------------- |
  | Plain                 | Student       | Wanders the room, snitches on scrapping                           |
  | Orange sash           | Hall Monitor  | Sharp-eyed, roams the halls, also reports a full bag              |
  | Glowing phone         | Phone Zombie  | Barely looks up, barely moves                                     |
  | Propeller cap         | Class Clown   | Bounces around the halls and often just laughs instead of telling |
  | Glasses, sweater vest | Teacher's Pet | Tells the boss and every teacher nearby                           |
  | Slumped, "z"          | Sleepyhead    | Blind while dozing, groggy when awake                             |

- **Exploring.** The school starts pitch black. What you've seen stays on your map (greyed out when it's out of sight) and is saved with your career. Every new room is worth XP. You only see people in your line of sight; a fading ghost marks where you last saw them, and a pulsing ring shows footsteps you can hear through walls.
- **Line of sight.**
  - **Vision cones** are clipped exactly against walls and tall furniture. The bright inner zone spots you fast; the faint outer zone is slow to notice you.
  - **Cover:** lockers, shelves, bookshelves, stall dividers and boilers block sight entirely, so duck behind them. Desks, tables, counters, bins and benches are only in the way: people see straight over them.
  - **Light:** every room has a light level. In the dark (the boiler, mechanical and server rooms, closets) people notice you more slowly and from less far away. The HUD light meter shows how exposed you are.
- **Sleepy coworker.** Asleep somewhere different each shift. Find them to win back a heart.
- **The school** is about twice the size of the first version. The van is on the west side; the further east you go, the bigger the scrap and the longer the walk back. That's where speed, bag size and skills pay off.
  - **West:** classrooms, the main office (Mr. Gravy's turf, with a trophy case) and the library.
  - **Centre:** boys' and girls' restrooms (urinals, sinks, hand dryers, stalls), the science lab, cafeteria, kitchen and teachers' lounge.
  - **East:** the gym and locker room, the music room, and the technical rooms.
  - **Technical fixtures** need gear or experience, and the prompt names exactly what:

    | Fixture                  | Needs                            |
    | ------------------------ | -------------------------------- |
    | Hand dryer, cooler coils | Ten-in-One Screwdriver           |
    | Electrical panel         | Work Gloves                      |
    | Trophy case              | Pocket Plyers                    |
    | Server rack              | Level 4                          |
    | Chiller compressor       | Level 6 and the Milt-Wakee Drill |

  - **Security doors** (the mechanical and boiler rooms) need the Master Key, or bolt cutters.

| Worker  | Speed | Repair | Carry | Trade    | Ability                                                                  |
| ------- | ----- | ------ | ----- | -------- | ------------------------------------------------------------------------ |
| Dalton  | 3     | 2      | 1     | HVAC     | **Act Like a Student** (Q): carried scrap is invisible for a few seconds |
| Tomothy | 1     | 3      | 2     | Plumbing | **Act Like You're Working** (passive): scrapping never looks suspicious  |
| Dunkin  | 2     | 1      | 3     | —        | Biggest bag                                                              |

## Architecture

```
ui  ──►  game  ──►  state  ──►  core
React    Three.js   Zustand     pure TypeScript
```

Dependencies only point right, and ESLint enforces it (`no-restricted-imports` in `eslint.config.js`).

| Layer           | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`src/core`**  | Game rules and content, with no Three.js, React, or DOM. `ShiftSession` is the authoritative simulation: it takes `tick(dt, input)`, exposes state to draw, and emits typed events. AI, vision (exact visibility outlines, cover, light), pathfinding, and collision are plain functions, so they're unit-tested headless. Furniture and fixtures collide and block sight with their real `footprint`, not their whole tile; the player is a circle that slides along walls and sidesteps objects wedged against them.                                                                                                      |
| **`src/state`** | Zustand stores. `careerStore` is persisted to localStorage with a versioned schema and `migrate`. `settingsStore` remembers the camera (kept apart from the career, so it survives a new one). `shiftStore` is the HUD mirror. `appStore` is the screen state machine. `virtualInput` carries the on-screen touch controls to the game's input controller.                                                                                                                                                                                                                                                                  |
| **`src/game`**  | Three.js renderer and input. `GameEngine` steps the session on a fixed 60 Hz timestep and draws it through either camera: the fixed isometric `IsoCamera` or the `FirstPersonCamera`. Baked light and fog of war are map-space textures applied to every material by one shader patch (`render/materials.ts`); `render/post/PostFX.ts` is the post-processing chain. `bridge.ts` pushes session events and throttled snapshots into `shiftStore`. Static scenery is batched per room, first person skips rooms it can't see into, and `QualityGovernor` sheds resolution and effects if a device can't hold the frame rate. |
| **`src/ui`**    | React screens and HUD. It mounts `<GameView />` and never imports Three.js directly. HUD widgets subscribe to narrow slices of the store with `useShallow`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

```
src/
  core/
    content/   characters, fixtures, props, metals, upgrades, consumables, skills, abilities, npcs, balance
    model/     shared types
    systems/   stats, progression, scrapping, bag, economy, warnings, escalation, shop, vision, detection, pathfinding, movement
    ai/        bossBrain (plans rounds, heat memory, search), studentBrain, teacherBrain, custodianBrain, navigation
    level/     ASCII level format + validator, levels/ (school map)
    session/   ShiftSession + types
  state/       careerStore, settingsStore, shiftStore, appStore, inputMode, virtualInput (touch → game),
               displayRate (the screen's real refresh rate), messages
  game/        GameView.tsx, GameEngine, input/ (keys + touch, mouse look), bridge
    render/    cameras (iso, first person), world, models/, batching, gait, materials, fog, cones, markers,
               lighting + lightBaker (baked light), floorTexture (floor layers), floorMirror (reflections),
               interior + outdoors (ceilings, sky), occlusion (first-person culling), hands, threats,
               shadowFit (shadows only where the view looks), quality (the ladders and governor), post/
  ui/          App, screens/, hud/, components/, hooks/ (wake lock, display-rate probe)
scripts/       gen-school-map.py, build-artifact.mjs
e2e/           Playwright tests: desktop, a phone on its side, and the one-file build on an upright phone
```

### Extending the game

| To add…         | Do this                                                                                                                                                                                                                                                                      |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A fixture       | Add an entry to `core/content/fixtures.ts` with a unique `glyph`, its `cover`, and its `footprint` (its real size on the floor, which is also its hitbox). Place that glyph in a map, and add a model builder of the same size to `FIXTURE_MODELS` in `game/render/models/`. |
| Furniture       | Add to `core/content/props.ts` (`height: 'tall'` blocks sight, `'low'` is cover; `footprint` is the hitbox) and a builder to `PROP_MODELS`.                                                                                                                                  |
| A worker        | Add to `core/content/characters.ts`. For a new ability, add a strategy object to `core/content/abilities.ts`. `conceals(signal, active)` decides what NPCs can't notice.                                                                                                     |
| An upgrade      | Add a tier to `core/content/upgrades.ts` with an `effect` (any `Modifiers` field). The shop UI picks it up automatically.                                                                                                                                                    |
| A gadget        | Add to `core/content/consumables.ts` and handle its id in `ShiftSession.useGadget`.                                                                                                                                                                                          |
| A skill         | Add to `core/content/skills.ts` with a `tree`, `tier`, `requires` (any one unlocks it) and an `effect`.                                                                                                                                                                      |
| A level         | Write a map in `core/level/levels/` (legend in `asciiLevel.ts`) and register it in `levels/index.ts`. `validateLevel` runs in tests and catches unreachable fixtures or broken patrols. A Tiled loader can return the same `LevelDef`.                                       |
| Real art        | Swap a builder in `game/render/models/` for one that clones a loaded glTF scene. Every model is looked up by content id.                                                                                                                                                     |
| A save field    | Add it to `CareerData`, bump `SAVE_VERSION`, and add a step to `migrateCareer`.                                                                                                                                                                                              |
| A kind of room  | Add it to `RoomKind` and `BALANCE.light.byRoomKind` in core, then give it a floor (`FLOORS` in `palette.ts`, a pattern, relief and surface in `floorTexture.ts`) and lamps (`STYLE` in `lighting.ts`). TypeScript points at each one you've missed.                          |
| A light source  | Lamps come from a room's kind (`STYLE` in `game/render/lighting.ts`). To make a fixture or prop glow, add its id to `GLOWING` there; give its model an `emissive` material and it blooms too.                                                                                |
| A look          | Each camera's grade (exposure and how far it adapts to the dark, bloom, ambient occlusion, tint, vignette, tilt-shift) is one entry in `game/render/looks.ts`.                                                                                                               |
| Balance changes | Everything numeric lives in `core/content/balance.ts`.                                                                                                                                                                                                                       |

### Debugging

Open the game with `?debug` (always on in dev) to expose the live session as `window.__copper.session`. You can teleport the player, fill the bag, move the boss, and so on. The e2e test uses it. `window.__copper.view()` reports the camera in use and where first person is looking, and `window.__copper.quality(n)` holds the renderer at one quality level (0 is best) instead of adapting.

## Design assumptions to confirm

The design board left some gaps. Each assumption below is one line of config to change:

- Trades: Dalton is HVAC, Tomothy is plumbing, Dunkin has none. The board's trade bonus is +0.5 Repair on a matching fixture and +0.25 otherwise.
- The two unnamed `(name)` fixtures (yield 0.8–1.2) became the **Pneumatic Air Line** and the **Radiator**.
- Fixture metals and scrap prices (copper $40, brass $25, aluminum $15, steel $6 per unit) are placeholders.
- Shift length (5 min), upgrade prices and effects, and boss escalation thresholds are first-pass numbers.
- Dunkin has no special ability; their Carry 3 is their edge.
- Students snitch on _scrapping_ only. The boss reacts to scrapping **or** carrying.
