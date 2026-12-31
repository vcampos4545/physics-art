# physics-art

A series of generative art pieces driven by physical simulation, running in the browser with WebGL2.

## Fluid

The first piece is a layered 2D fluid. An incompressible Navier-Stokes solver runs entirely on the GPU, and three visual systems read from it. Each one works alone or layered with the others:

- **Dye**: a smooth colour field carried by the flow.
- **Particle trails**: thousands of Lagrangian particles that ride the velocity field and paint their paths onto a persistent, slowly fading canvas, so the picture keeps a history of the motion.
- **Vorticity**: the local spin ω = ∂v/∂x − ∂u/∂y, mapped to contrasting gradients for clockwise and counter-clockwise rotation, with brightness and glow.

![Nocturne, the default preset](docs/images/nocturne.jpg)

### Run it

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

### Controls

- **Drag** on the canvas to stir the fluid and inject dye.
- **H** hides or shows the settings panel. Click the panel title to collapse it.
- **Space** pauses. **.** steps one frame while paused.
- **R** restarts the simulation.
- **1 to 7** switch presets.

The panel exposes every setting: each layer's on/off, opacity, intensity, blend mode, glow and colours, the layer order, the physics, the forcing and the final look. It also has buttons to save a PNG and to copy the current settings as JSON.

URL parameters: `?preset=<id>` picks a preset, `?seed=<n>` picks a seed, and `?ui=0` hides the panel (useful for clean captures).

### Presets

| | Preset | Layers | Idea |
|---|---|---|---|
| ![](docs/images/nocturne.jpg) | **Nocturne** (`nocturne`, default) | dye, particles, vorticity | Teal and plum dye under ivory and amber filaments, with copper and teal vortex glow. |
| ![](docs/images/silk.jpg) | **Silk Filaments** (`silk`) | particles | Hair-thin, long-lived trails that trace the flow like spun silk. |
| ![](docs/images/ember.jpg) | **Ember Veil** (`ember`) | dye, vorticity | Oxblood and indigo smoke lit from inside by gold and violet vortices. |
| ![](docs/images/nebula.jpg) | **Ink Nebula** (`nebula`) | dye (faint), particles | Dense clouds of soft grains that take the colour of the dye they are born in. |
| ![](docs/images/murmuration.jpg) | **Murmuration** (`murmuration`) | particles, vorticity | Three particle populations (jade, rose, saffron), each released from its own source, braiding together. |
| ![](docs/images/marbled.jpg) | **Marbled** (`marbled`) | vorticity | Vorticity alone, mapped like marbled paper. |
| ![](docs/images/tidepool.jpg) | **Tidepool** (`tidepool`) | all three | Trails that drift with the current, so the painted history keeps folding. |

## How it works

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
- **Compositing** (`renderer.ts`, `shaders/render.ts`): the layers are blended over a dark background in the chosen order, each with its own blend mode (normal, add, screen, multiply, soft light). Each layer feeds a share of itself into a bloom chain. The final pass applies a hue-preserving tone curve, saturation, vignette, grain and dither.

### Layout

```
src/
  gl/gl.ts               shared WebGL2 helpers (programs, targets, ping-pong)
  lib/                   colour and random helpers
  pieces/
    registry.ts          the list of pieces (add new pieces here)
    types.ts             the piece interface
    fluid/               this piece: solver, particles, renderer, forcing,
                         settings schema, presets, panel
tests/
  unit/                  settings, presets, colour, forcing (Node)
  gpu/                   solver and particle numerics (headless Chrome)
```

Each piece is a folder under `src/pieces/` that exports a `PieceDefinition`. The page picks one with `?piece=<id>` and defaults to the first in the registry.

### What the tests check

- Vorticity of a solid-body rotation (ω = 2Ω), simple shears (ω = ∓s) and a Gaussian vortex.
- Projection drives the divergence of a strongly divergent field down by more than 10⁴, and leaves a discretely divergence-free field unchanged.
- Advection order: translating a Gaussian at fixed CFL, semi-Lagrangian converges at about first order and MacCormack at about second order (measured 1.99).
- Particles follow a uniform flow exactly and return after one revolution of a solid-body rotation, with third-order convergence in the time step. Respawning keeps them inside the domain and spread over it.
- Confinement spins up an existing vortex in its own sense of rotation. Grid-scale viscosity removes checkerboard noise but keeps more than 98% of a smooth mode's energy.
- Every preset resolves to valid settings within the schema's ranges, the default is dark and uses all three layers, and the presets cover the layer combinations and particle styles.
