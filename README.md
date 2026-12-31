# physics-art

A series of generative art pieces driven by physical simulation and computation, running in the browser with WebGL2.

The page opens on a gallery with one tile per piece. Click a tile to open that piece full screen. Each piece also has a direct link, `?piece=<id>` (for example `?piece=life`). In a piece, the faint **← physics-art** link at the top left (it shows when the pointer moves) or **Esc** goes back to the gallery, and the browser's Back button works too.

![The landing page](docs/images/landing.jpg)

| Piece | id | What it is |
|---|---|---|
| **Fluid** | `fluid` | A layered 2D fluid: dye, particle trails and vorticity glow. |
| **Life** | `life` | Conway's Game of Life and other Life-like rules, as glowing cells with fading trails. |
| **Cyclic** | `cyclic` | A cyclic cellular automaton: noise that organises itself into turning spirals. |
| **Brian's Brain** | `brain` | Brian's Brain and other "Generations" rules: cells that fire, rest and recover. |
| **Elementary** | `elementary` | Wolfram's one-dimensional rules (30, 110, 90 ...), woven row by row. |

## Run it

Needs Node 22.12 or newer and a browser with WebGL2 and float render targets (any current desktop Chrome, Edge, Firefox or Safari).

```sh
npm ci
npm run dev        # open the printed URL
```

Other scripts:

```sh
npm run build      # type-check and build static files into dist/
npm run preview    # serve the production build
npm test           # all tests (unit tests in Node, GPU tests in headless Chrome)
npm run test:unit  # only the Node tests
npm run test:gpu   # only the shader tests
```

The GPU tests run the real shaders in headless Google Chrome through Playwright, using the Chrome you already have installed. If you don't have Chrome, run `npx playwright install chromium` and set `PLAYWRIGHT_CHANNEL=chromium`.

## Fluid

The first piece is a layered 2D fluid. An incompressible Navier-Stokes solver runs entirely on the GPU, and three visual systems read from it. Each one works alone or layered with the others:

- **Dye**: a smooth colour field carried by the flow.
- **Particle trails**: thousands of Lagrangian particles that ride the velocity field and paint their paths onto a persistent, slowly fading canvas, so the picture keeps a history of the motion.
- **Vorticity**: the local spin ω = ∂v/∂x − ∂u/∂y, mapped to contrasting gradients for clockwise and counter-clockwise rotation, with brightness and glow.

![Nocturne, the default preset](docs/images/nocturne.jpg)

### Fluid controls

- **Drag** on the canvas to stir the fluid and inject dye.
- **H** hides or shows the settings panel. Click the panel title to collapse it.
- **Space** pauses. **.** steps one frame while paused.
- **R** restarts the simulation.
- **1 to 7** switch presets.
- **Esc** goes back to the gallery.

The panel exposes every setting: each layer's on/off, opacity, intensity, blend mode, glow and colours, the layer order, the physics, the forcing and the final look. It also has buttons to save a PNG and to copy the current settings as JSON.

URL parameters: `?preset=<id>` picks a preset, `?seed=<n>` picks a seed, and `?ui=0` hides the panel (useful for clean captures).

### Fluid presets

| | Preset | Layers | Idea |
|---|---|---|---|
| ![](docs/images/nocturne.jpg) | **Nocturne** (`nocturne`, default) | dye, particles, vorticity | Teal and plum dye under ivory and amber filaments, with copper and teal vortex glow. |
| ![](docs/images/silk.jpg) | **Silk Filaments** (`silk`) | particles | Hair-thin, long-lived trails that trace the flow like spun silk. |
| ![](docs/images/ember.jpg) | **Ember Veil** (`ember`) | dye, vorticity | Oxblood and indigo smoke lit from inside by gold and violet vortices. |
| ![](docs/images/nebula.jpg) | **Ink Nebula** (`nebula`) | dye (faint), particles | Dense clouds of soft grains that take the colour of the dye they are born in. |
| ![](docs/images/murmuration.jpg) | **Murmuration** (`murmuration`) | particles, vorticity | Three particle populations (jade, rose, saffron), each released from its own source, braiding together. |
| ![](docs/images/marbled.jpg) | **Marbled** (`marbled`) | vorticity | Vorticity alone, mapped like marbled paper. |
| ![](docs/images/tidepool.jpg) | **Tidepool** (`tidepool`) | all three | Trails that drift with the current, so the painted history keeps folding. |

## Cellular automata

Four pieces grow pictures from simple local rules instead of physics. They share one engine (`src/automata/`): the state of every cell lives in a float texture and each generation is one shader pass, so grids of a few hundred thousand cells step at 60 frames per second. Every grid is a torus. The cells are drawn as soft light rather than squares: each cell gets a colour from its state and history, the picture eases from one generation to the next, then it is drawn as soft blobs, smooth cells or round beads over a dark ground, with bloom, a gentle tone curve, vignette and grain shared with the fluid.

They never die out or freeze for long. Every 24 generations the engine measures the grid. If the pattern has died, nearly stopped changing, or settled into still lifes and blinkers (its population and activity have not moved for five checks), it sows a few random patches. If sowing keeps failing it starts again from a fresh soup.

### Life

![Afterglow, the default Life preset](docs/images/life.jpg)

Conway's Game of Life (B3/S23) and other Life-like rules, picked from the panel. Newborn cells are ivory, cells that have lived long warm to amber and rose, and every cell leaves a trail that cools to teal after it dies, so gliders draw comet tails and still lifes glow like embers.

| Preset | Rule | Idea |
|---|---|---|
| **Afterglow** (`afterglow`, default) | Conway B3/S23 | Ivory newborns, amber and rose elders, teal trails. |
| **Beadwork** (`beadwork`) | Conway B3/S23 | Large round beads in jade and bone. |
| **Replicators** (`replicators`) | HighLife B36/S23 | Long violet trails record where replicators spread. |
| **Tides** (`tides`) | Day & Night B3678/S34678 | Continents of light and dark that creep and erode. |
| **Coral** (`coral`) | Coral B3/S45678 | Colonies with ivory rims around rose hearts. |

### Cyclic

![Spiral Garden, the default Cyclic preset](docs/images/cyclic.jpg)

A cyclic cellular automaton (Griffeath). Each cell holds one of N states and moves on to the next when at least T cells within range R already hold it. From random noise this grows spirals that turn forever. Each state is drawn as a phase of a travelling wave, bright at the crest and dark in the trough. The panel sets the states, threshold, range and neighbourhood (von Neumann or Moore).

| Preset | Rule | Idea |
|---|---|---|
| **Spiral Garden** (`spiral-garden`, default) | R3 / T5 / 8 states, Moore | Round spirals whose crests run ivory, amber and teal. |
| **Labyrinth** (`labyrinth`) | R1 / T1 / 14 states, von Neumann | Square spirals that tile the plane like a maze, gold on black. |
| **313** (`three-thirteen`) | R1 / T3 / 3 states, Moore | Three colours chasing each other into tight spirals. |
| **Embroidery** (`embroidery`) | R3 / T5 / 8 states, Moore | The default rule stitched in small beads. |

### Brian's Brain

![Synapse, the default Brian's Brain preset](docs/images/brain.jpg)

Brian's Brain (B2/S/C3) and other "Generations" rules. A cell that fires spends a generation (or several, in other rules) recovering before it can fire again, so the field never settles: it is a restless sea of gliders and ships.

| Preset | Rule | Idea |
|---|---|---|
| **Synapse** (`synapse`, default) | Brian's Brain B2/S/C3 | Ice-white firing cells, violet wakes, a deep blue memory. |
| **Star Wars** (`star-wars`) | B2/S345/C4 | Rigid ships and beams in gold and copper. |
| **Spirals** (`spirals`) | B234/S2/C5 | Tight cores throwing off waves, coral fading through plum. |
| **Lanterns** (`lantern`) | Brian's Brain B2/S/C3 | Large dots: a swarm of drifting lanterns in amber and jade. |

### Elementary

![Rule 30, the default Elementary preset](docs/images/elementary.jpg)

Wolfram's elementary rules: one row of cells, each next state set by the cell and its two neighbours, with the 256 rules numbered by their truth tables. The newest row is drawn at the bottom and the history scrolls up, so the picture is the rule's space-time diagram, woven as it runs. Cells are coloured by the neighbourhood pattern that fired them, or by how long they have stayed alive.

| Preset | Rule | Idea |
|---|---|---|
| **Rule 30** (`rule-30`, default) | 30, one cell | Order on one side, chaos on the other. |
| **Rule 110** (`rule-110`) | 110, random | Gliders crossing a teal lattice. |
| **Sierpinski Rain** (`sierpinski`) | 90, one cell, a trace of noise | Every stray cell opens a new nested triangle. |
| **Loom** (`loom`) | 73, random | Large beads: warp threads and woven panels. |

### Automaton controls

- **Drag** on the canvas to draw live cells (Elementary: to seed the newest row). **Shift-drag** or **right-drag** erases.
- **H** hides or shows the panel. **Space** pauses, **.** steps one generation while paused.
- **R** restarts from the seed, **N** picks a new seed, **S** sows fresh cells.
- **1 to 5** switch presets. **Esc** goes back to the gallery.

The panel has the rule, the colours, how the cells are drawn (style, dot size, smoothing, intensity, glow), the grid and pace (cell size, generations per second, warm-up, renewal), the brush and the finish. URL parameters work as for the fluid: `?preset=<id>`, `?seed=<n>` and `?ui=0`.

### Why separate pieces

Each automaton is its own piece rather than one piece with a rule picker. Their states mean different things (alive and age, phase, a ring buffer of rows), they want different colouring and controls, and as separate pieces each one gets its own tile, direct link and presets. Rules that do share a kernel are grouped: Life offers the Life-like rules, Brian's Brain the Generations rules, and both run the same shader.

### How the engine works (`src/automata/`)

- `grid.ts` holds the state in an RGBA32F ping-pong pair and runs three passes: **step** (the rule's `stepCell`), **paint** (the rule's `paintCell` inside a disc, used by the pointer and for sowing) and **measure** (8x8 block sums down to a few texels, read back for the stall check).
- `shaders.ts` gives every rule `cell(c)`, a toroidal fetch, a per-cell random number and colour ramps. A rule is three GLSL snippets plus its uniforms; `src/automata/rules/lifelike.ts`, `src/pieces/cyclic/rule.ts` and `src/pieces/elementary/rule.ts` are the three rules.
- `engine.ts` runs the loop: as many generations per frame as the pace asks for (at most 16), the rule's `shadeCell` into a per-cell colour buffer eased over time, then the composite and the shared post chain (`src/gl/post.ts`).
- Settings, presets and the panel follow the fluid's pattern: a flat schema (`src/lib/settings.ts`) that the panel is built from (`src/lib/panel.ts`) and that presets are validated against.

## How the fluid works

### Why WebGL2 and not C++/WebAssembly

Both options were measured on an Apple M3 Pro.

- A C++20 version of the same step (MacCormack advection, vorticity confinement, 30 red-black SOR pressure iterations, RK3 particles), compiled with Emscripten at `-O3 -msimd128` and run single-threaded, took **25 ms per step** for a 256² grid with 65k particles and **102 ms** for 512² with 262k particles. That is before uploading anything to the GPU for display.
- The WebGL2 solver does a whole frame (simulation, 2× resolution dye, particles, trails, compositing and bloom) in **4.3 ms** for the default 512×320 grid with 8k particles at 1440×900, **5.2 ms** at 2560×1600, and **7.6 ms** for an 819×512 grid with 262k particles.

The GPU path is 10 to 20 times faster and keeps all state on the GPU, so the simulation is GLSL and TypeScript drives it.

### Simulation (`src/pieces/fluid/solver.ts`, `shaders/solver.ts`)

- **Grid**: a staggered MAC grid. u lives on vertical cell faces and v on horizontal ones, which makes the discrete divergence, pressure gradient and vorticity exact and compatible. The walls are free-slip.
- **Step**: vorticity confinement and external forces, then self-advection, then pressure projection (red-black SOR with a warm start), then vorticity of the projected field. That vorticity is shared by the next step's confinement and by the vorticity layer.
- **Advection**: MacCormack with a min/max limiter (second order, no new extrema), with a semi-Lagrangian option. Back-tracing uses the second-order midpoint rule.
- **Multi-scale structure**: large, slowly drifting and breathing gyres (curl of Gaussian stream functions) set up slow circulation. Medium gyres and wandering stirrers seed interacting vortices. Vorticity confinement keeps small eddies alive. Confinement works from a lightly smoothed |ω| gradient, and a small grid-scale viscosity damps cell-sized noise without touching structures a few cells wide. Linear drag keeps the energy bounded.
- **Particles** (`particles.ts`): positions, ages and colours live in float textures. They are advected with third-order Runge-Kutta, respawned at the end of their lifetime (anywhere, or near the stirrers), and drawn as anti-aliased segments into an HDR trail buffer that fades exponentially. Butt-ended segments tile each path without overlap, so brightness follows path length rather than time spent in place.
- **Compositing** (`renderer.ts`, `shaders/render.ts`): the layers are blended over a dark background in the chosen order, each with its own blend mode (normal, add, screen, multiply, soft light). Each layer feeds a share of itself into a bloom chain. The bloom and the final pass (hue-preserving tone curve, saturation, vignette, grain and dither) live in `src/gl/post.ts`, shared with the automata.

## Layout

```
src/
  main.ts                the landing page or the piece named by ?piece=
  landing.ts             the gallery tiles and the way back from a piece
  gl/gl.ts               shared WebGL2 helpers (programs, targets, ping-pong)
  gl/post.ts             shared bloom, tone curve, vignette and grain
  lib/                   colour, random, settings-schema and panel helpers
  automata/              the shared cellular automaton engine (see below)
  pieces/
    registry.ts          the list of pieces (add new pieces here)
    types.ts             the piece interface
    fluid/               solver, particles, renderer, forcing, settings, presets, panel
    life/ brain/         presets for the Life-like and Generations rules
    cyclic/ elementary/  rule shaders and presets
public/thumbnails/       one gallery thumbnail per piece
tests/
  unit/                  settings, presets, colour, forcing, registry, tiles (Node)
  gpu/                   solver, particle and automaton numerics (headless Chrome)
```

Each piece is a folder under `src/pieces/` that exports a `PieceDefinition`. To add one, add its folder, list it in `src/pieces/registry.ts` and put a 16:10 JPEG thumbnail at `public/thumbnails/<id>.jpg`. The tests check that every piece has one.

## What the tests check

Fluid:

- Vorticity of a solid-body rotation (ω = 2Ω), simple shears (ω = ∓s) and a Gaussian vortex.
- Projection drives the divergence of a strongly divergent field down by more than 10⁴, and leaves a discretely divergence-free field unchanged.
- Advection order: translating a Gaussian at fixed CFL, semi-Lagrangian converges at about first order and MacCormack at about second order (measured 1.99).
- Particles follow a uniform flow exactly and return after one revolution of a solid-body rotation, with third-order convergence in the time step. Respawning keeps them inside the domain and spread over it.
- Confinement spins up an existing vortex in its own sense of rotation. Grid-scale viscosity removes checkerboard noise but keeps more than 98% of a smooth mode's energy.
- Every preset resolves to valid settings within the schema's ranges, the default is dark and uses all three layers, and the presets cover the layer combinations and particle styles.

Cellular automata (the GPU tests run the real shaders):

- Life: a blinker has period 2, a block is a still life whose cells age, a glider moves one cell diagonally every four generations, and the grid is a torus (a glider wraps across both edges and is back home after 240 generations; a blinker split across the corner still oscillates).
- Conway, HighLife, Day & Night, Seeds, Brian's Brain, Star Wars and Sticks each match an independent CPU implementation on a random soup. A Brian's Brain cell fires, rests one generation, then is ready again. Trails fade by the set factor.
- Cyclic: a cell advances only when enough neighbours hold the next state, wrapping from N-1 to 0 and across the grid edge; three rules match a CPU reference; the default rule turns noise into spirals where every cell keeps advancing.
- Elementary: Rule 30 from one cell grows the reference rows (and the start of its centre column, OEIS A051023); rules 30, 90, 110 and 184 match the reference step through the ring buffer's wrap; the pattern that set each cell is recorded.
- The brush paints a disc that wraps around the edges and erases; the grid measurement returns the mean of each channel.
- Every automaton preset resolves to valid settings with a dark ground; the registry, the gallery tiles and the thumbnails line up.
