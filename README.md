# physics-art

A series of generative art pieces driven by physical simulation and computation, running in the browser with WebGL2.

The page opens on a gallery with one tile per piece. Click a tile to open that piece full screen. Each piece also has a direct link, `?piece=<id>` (for example `?piece=life`). In a piece, the faint **← physics-art** link at the top left (it shows when the pointer moves) or **Esc** goes back to the gallery, and the browser's Back button works too.

![The landing page](docs/images/landing.jpg)

| Piece | id | What it is |
|---|---|---|
| **Fluid** | `fluid` | A layered 2D fluid: dye, particle trails and vorticity glow. |
| **Flocking** | `flocking` | Thousands of boids with predators, obstacles, several species and currents, painting their paths as fading strokes. |
| **Galaxy** | `galaxy` | Galaxies in collision: a self-gravitating N-body system of tens of thousands of stars in dark halos, seen from a slowly orbiting camera. |
| **Event Horizon** | `horizon` | Light bent round a black hole: every pixel's ray traced through curved spacetime, past a disk of luminous silk whose far side is lifted over the shadow. |
| **Interference** | `interference` | Phased arrays of coherent emitters steering, focusing and twisting beams that interfere, in open space or through slits, lenses, crystals and cavities. |
| **Ridges** | `ridges` | Luminous ridge lines of layered Perlin noise, each hiding the ones behind it: a flight over mountains, dunes in the wind, a sea at night. |
| **Fractal Dive** | `fractal` | A slow, endless zoom into the Mandelbrot set, the Burning Ship, the Tricorn, the cubic Multibrot, drifting Julia sets and Newton's method, with no precision floor. |
| **Morphogenesis** | `morphogenesis` | Reaction-diffusion tissue growing from a few seeds: dividing cells, coral, labyrinths and fur, lit as a living relief. |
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

The solver can also carry a **plume**: a temperature and smoke field fed by a source near the bottom centre that sways and flickers so the column never settles. Heat lifts the fluid and smoke weighs it down (Boussinesq buoyancy, dv/dt = buoyancy · T − weight · s), heat cools to the surroundings, and a vent band under the top edge lets smoke and heat fade out instead of piling up at the ceiling. The dye is then coloured by temperature: hot filaments take a warm-to-hot gradient and glow, and cool back into the smoke's own colour. Only the Plume preset switches it on.

![Ember Veil, the default preset](docs/images/ember.jpg)

### Fluid controls

- **Drag** on the canvas to stir the fluid and inject dye.
- **H** hides or shows the settings panel. Click the panel title to collapse it.
- **Space** pauses. **.** steps one frame while paused.
- **R** restarts the simulation.
- **1 to 8** switch presets.
- **Esc** goes back to the gallery.

The panel exposes every setting: each layer's on/off, opacity, intensity, blend mode, glow and colours, the layer order, the physics, the forcing, the plume (buoyancy, smoke weight, ambient cooling, the source and its colours) and the final look. It also has buttons to save a PNG and to copy the current settings as JSON.

URL parameters: `?preset=<id>` picks a preset, `?seed=<n>` picks a seed, and `?ui=0` hides the panel (useful for clean captures).

### Fluid presets

| | Preset | Layers | Idea |
|---|---|---|---|
| ![](docs/images/nocturne.jpg) | **Nocturne** (`nocturne`) | dye, particles, vorticity | Teal and plum dye under ivory and amber filaments, with copper and teal vortex glow. |
| ![](docs/images/silk.jpg) | **Silk Filaments** (`silk`) | particles | Hair-thin, long-lived trails that trace the flow like spun silk. |
| ![](docs/images/ember.jpg) | **Ember Veil** (`ember`, default) | dye, vorticity | Oxblood and indigo smoke lit from inside by gold and violet vortices. |
| ![](docs/images/nebula.jpg) | **Ink Nebula** (`nebula`) | dye (faint), particles | Dense clouds of soft grains that take the colour of the dye they are born in. |
| ![](docs/images/murmuration.jpg) | **Murmuration** (`murmuration`) | particles, vorticity | Three particle populations (jade, rose, saffron), each released from its own source, braiding together. |
| ![](docs/images/marbled.jpg) | **Marbled** (`marbled`) | vorticity | Vorticity alone, mapped like marbled paper. |
| ![](docs/images/tidepool.jpg) | **Tidepool** (`tidepool`) | all three | Trails that drift with the current, so the painted history keeps folding. |
| ![](docs/images/plume.jpg) | **Plume** (`plume`) | dye (coloured by temperature), vorticity | Rising smoke: a hot, braided core of yellow, orange and green filaments inside a billowing deep-blue envelope. |

![The Plume preset beside the reference look it was tuned to](docs/images/plume-vs-reference.jpg)

## Flocking

Thousands of agents follow Reynolds' three boid rules: **separation** (keep clear of close neighbours), **alignment** (match the neighbours' heading) and **cohesion** (move toward the local group). Every agent paints its path onto a persistent canvas that fades slowly, so the flocks are drawn as long, fluid strokes. The agents themselves are small marks, or hidden, and the trails carry the image.

![Dusk Murmuration, the default preset](docs/images/flocking-dusk.jpg)

Experiments, each switched on and off in the panel:

- **Species**: up to three, each with its own colours and rules (weights, radii, view angle, speed, force). **Kinship** sets how a species treats the others: 1 flocks with them as if they were its own, 0 only keeps its distance, -1 flees them.
- **Predators** hunt the nearest prey they can see, strike through the flock, coast for a moment, then hunt again. Prey flees any predator inside its fear radius.
- **Obstacles** the flock steers around, in a preset arrangement (scattered, a ring, staggered columns, reef clusters) or placed with the pointer.
- **Environment**: wind that gusts and veers, a curl-noise flow field (divergence free, so it bends the flocks into eddies without bunching them), and wandering attractors that pull the flocks in or swirl them into orbits.
- **Pointer**: press and drag to scatter the flock or to draw it in.

### Flocking controls

- **Drag** on the canvas to scatter or attract the flock (set in the panel's Pointer folder). With the pointer set to **obstacle**, or holding **Shift**, a click places an obstacle. **C** clears the placed obstacles.
- **H** hides or shows the panel. **Space** pauses, **.** steps one frame while paused.
- **R** restarts the flock. **1 to 7** switch presets. **Esc** goes back to the gallery.

The panel has every rule for each species, the predators, obstacles, wind, flow field, attractors and pointer, the trails (length, opacity, width, softness, intensity, contrast, glow, blend, speed tint, brightness spread), the agent marks and the finish. URL parameters: `?preset=<id>`, `?seed=<n>`, `?ui=0`, and `?count=<n>` to set any number of agents (beyond 16,000 the frame rate drops below 60).

### Flocking presets

| | Preset | Experiments | Idea |
|---|---|---|---|
| ![](docs/images/flocking-dusk.jpg) | **Dusk Murmuration** (`dusk`, default) | 2 species, predators, flow field | Pale gold and sea-glass teal weaving through a slow current while two ember predators cut through them. |
| ![](docs/images/flocking-ink.jpg) | **Ink Currents** (`ink`) | 16k agents, flow field | One large flock carried by a curl-noise current. No marks, only long ivory strokes on black. |
| ![](docs/images/flocking-hunt.jpg) | **The Hunt** (`hunt`) | predators | A dense slate-blue flock that bursts open around four coral predators. |
| ![](docs/images/flocking-reef.jpg) | **Reef** (`reef`) | obstacles, wind, wrapped edges | Jade and coral shoals stream between rows of stones on a steady current. |
| ![](docs/images/flocking-tribes.jpg) | **Three Tribes** (`tribes`) | 3 species that shun each other | Saffron, rose and cyan species with negative kinship, so the sky divides into separate rivers. |
| ![](docs/images/flocking-orbits.jpg) | **Orbits** (`orbits`) | attractors | Violet and amber flocks drawn into slow orbits around two wandering attractors. |
| ![](docs/images/flocking-gale.jpg) | **Gale** (`gale`) | gusting wind, wrapped edges, a predator | Long streaks of bone and rust that never stop moving. |

## Galaxy

Disk galaxies built close to equilibrium, then set on collision courses. Every star is a particle in a gravitational N-body simulation on the GPU. Spiral arms and bars grow out of the disks' own self-gravity, and encounters throw out tidal tails, bridges and rings before the galaxies sink together into one remnant. The camera sits far off in 3D and orbits slowly. Stars are coloured by population: warm old bulges, blue young stars along the arms, pink starbirth where gas is compressed, and dust lanes against the light behind them.

![Tidal Embrace, the default preset, mid-collision](docs/images/galaxy-embrace.jpg)

The default, **Tidal Embrace**, is a merger that goes from two spirals through first passage, tails and a double nucleus to a single remnant in about a minute and a half, then fades and starts over with a new seed.

### Galaxy controls

- **Drag** to orbit the camera, **wheel** to zoom.
- **H** hides or shows the panel. **Space** pauses, **.** steps one frame while paused.
- **R** restarts the scene, **N** restarts it with a new seed. **1 to 8** switch presets. **Esc** goes back to the gallery.

The panel has the scenario (spiral, barred, flyby, merger, ring, group), the star count (16k to 512k), the number of massive sources, time speed, softening, halo friction, gas drag and the cycle length; the galaxies' build (halo and bulge mass, Toomre Q, young star and gas shares, thickness); the camera (distance, elevation, azimuth, orbit speed, sway, field of view); the stars (size, brightness, colour by population, galaxy, speed or Doppler shift, starburst glow, trails); glow and dust; and the finish (palette, exposure, bloom, saturation, vignette, grain). Buttons pause, restart, reseed, save a PNG and copy the settings as JSON. URL parameters: `?preset=<id>`, `?seed=<n>`, `?stars=<n>`, `?warmup=<time>` and `?ui=0`.

### Galaxy presets

| | Preset | Scenario | Idea |
|---|---|---|---|
| ![](docs/images/galaxy-embrace.jpg) | **Tidal Embrace** (`embrace`, default) | merger | Two spirals on a parabolic orbit: tidal tails, a bridge, then one glowing remnant. Starts over with a new seed. |
| ![](docs/images/galaxy-whirlpool.jpg) | **Whirlpool** (`whirlpool`) | flyby | A small companion swings past a large disk and raises two grand-design arms and a bridge. |
| ![](docs/images/galaxy-bar.jpg) | **Barred Spiral** (`bar`) | barred | A heavy, cold disk in a light halo. A bar grows out of the noise and drives two trailing arms. |
| ![](docs/images/galaxy-spiral.jpg) | **Lone Spiral** (`spiral`) | spiral | A single disk slowly breaking into flocculent arms lit by young stars. |
| ![](docs/images/galaxy-cartwheel.jpg) | **Cartwheel** (`cartwheel`) | ring | A compact galaxy drops through the centre of a face-on disk and sends a ring of starbirth rolling out. |
| ![](docs/images/galaxy-gathering.jpg) | **Gathering** (`gathering`) | group, 131k stars | Four galaxies of different sizes, each in its own colour, falling together and merging. |
| ![](docs/images/galaxy-long-exposure.jpg) | **Long Exposure** (`long-exposure`) | merger | The collision in silver with light trails, as on a plate exposed for an age. Stars coloured by speed. |
| ![](docs/images/galaxy-doppler.jpg) | **Doppler** (`doppler`) | merger, edge-on | Each star tinted by its motion along the line of sight: approaching cool, receding warm. |

## Event Horizon

A black hole drawn with its own light. Every pixel's ray is traced backwards through the curved spacetime around a Schwarzschild black hole, so the shadow, the thin photon ring, the far side of the disk thrown up over and under the hole, and a sky smeared into arcs all come out of the tracing. Nothing is painted on.

![Veil, the default preset](docs/images/horizon-veil.jpg)

The disk is the main material. It is translucent: light from every pass through it adds up, and it hides what lies behind in proportion to its density. Its structure is domain-warped noise sheared by Keplerian rotation, the inner gas turning many times faster than the outer, with concentric lanes and drifting gaps. Generations of structure fade in and out in turn, so the shear never winds it into ever finer spirals, and each new generation starts from a fresh piece of the noise, so it never loops. The side of the disk that comes towards you is brightened and shifted up the palette by the Doppler effect, and the gas deep in the well is reddened by gravity. Both are artistic controls, at 1 for the physical amount.

The sky behind is lensed too: a sparse star field and a soft nebula, each star drawn at its true angular size, so it stretches into an arc near the shadow and into a full Einstein ring when it lines up behind the hole. A glowing body can orbit the hole on a tilted path, and its image splits in two and stretches as it passes behind. A spacetime grid can sink beneath it all, bent by the lensing like everything else.

Three finishes: **luminous** (light on a dark sky), **contours** (the light drawn as fine isophote lines, like a map of it) and **ink** (an etching: the light becomes a wash of ink on paper, its isophotes drawn in a darker line, the shadow solid ink).

The default, **Veil**, keeps changing: the gas flows and its structure evolves, and the camera drifts slowly round the hole.

### Event Horizon controls

- **Drag** to orbit the camera, **wheel** to zoom.
- **H** hides or shows the panel. **Space** pauses, **.** steps one frame while paused.
- **R** restarts, **N** restarts with a new seed. **1 to 8** switch presets. **Esc** goes back to the gallery.

The panel has the camera (distance, elevation, azimuth, drift, sway, roll, field of view, where the hole sits in the frame), the disk (inner and outer radius, thickness, density, brightness, turbulence, filaments, fine detail, gaps, structure size, stretch along the orbit, flow speed, evolution, cooling outward), the light (lensing, Doppler, redshift), the background (sky glow, stars and their size, nebula and its scale), the body and the grid (brightness, size, orbit and tilt; brightness, spacing and dip), the look (palette, finish, isophote lines, exposure, glow, saturation, vignette, grain), the quality (resolution, step length, step budget, temporal smoothing, adaptive resolution) and the seed. Buttons pause, restart, reseed, save a PNG and copy the settings as JSON. URL parameters: `?preset=<id>`, `?seed=<n>`, `?warmup=<seconds>` and `?ui=0`.

### Event Horizon presets

| | Preset | Finish | Idea |
|---|---|---|---|
| ![](docs/images/horizon-veil.jpg) | **Veil** (`veil`, default) | luminous | Silk threads of slate blue and lilac wound round the dark, turning gold where the gas comes towards you. |
| ![](docs/images/horizon-furnace.jpg) | **Furnace** (`furnace`) | luminous | A thick, incandescent disk seen almost edge-on, its far side thrown up over the shadow. |
| ![](docs/images/horizon-nacre.jpg) | **Nacre** (`nacre`) | luminous | A pearl-grey ribbon nearly edge-on, stars smeared into arcs along the rim of the shadow. |
| ![](docs/images/horizon-abyss.jpg) | **Abyss** (`abyss`) | luminous | From high above: teal rings and gaps spiralling in, a lensed nebula pulled round the hole. |
| ![](docs/images/horizon-etching.jpg) | **Etching** (`etching`) | ink | Ink on paper: the disk as a wash traced by isophotes, the spacetime grid sinking beneath. |
| ![](docs/images/horizon-lantern.jpg) | **Lantern** (`lantern`) | luminous | A faint disk and a glowing body on a tilted orbit, its image split and drawn out as it passes behind. |
| ![](docs/images/horizon-ring.jpg) | **Einstein Ring** (`ring`) | luminous | No disk, only sky: stars and nebula folded into rings around the shadow. |
| ![](docs/images/horizon-contour.jpg) | **Contour** (`contour`) | contours | The gas drawn as glowing isophotes, like a map of its light, over a tilted grid. |

Inspired by the [black_hole](https://github.com/kavan010/black_hole) simulation by kavan010 (C++ and OpenGL). This piece shares its ideas, not its code: everything here is written fresh from the physics.

## Interference

Phased arrays: rows, rings and scatters of coherent point emitters, each driven with its own phase so that their waves add up in one direction and cancel in others. The same physics steers radar and ultrasound beams. Each array sweeps its beam, focuses it on a point that wanders, and slowly changes its element count, its spacing in wavelengths and its wavelength. When the spacing drifts past half a wavelength, grating lobes (copies of the main beam) bloom beside it. Arrays at different frequencies sing in their own colours. Arrays in unison interfere with each other into lattices where their beams cross. Some presets run the time-domain wave equation instead, so waves reflect off walls, diffract through slits, bend in a lens and scatter off a crystal.

![Chorus, the default preset](docs/images/interference-chorus.jpg)

The default, **Chorus**, is three arrays tuned a major triad apart (frequencies 4:5:6), one in each colour. They turn slowly around the centre while their focused beams sweep, cross and part, so the picture never repeats.

### Interference controls

- **Drag** to focus every array on the pointer. Let go and they return to their own paths.
- **Shift-click** places a point source (up to 8) in phase with the first array. **C** clears them.
- **H** hides or shows the panel. **Space** pauses, **.** steps one frame while paused.
- **R** restarts, **N** restarts with a new seed. **1 to 9** switch presets. **Esc** goes back to the gallery.

The panel has the scene (one array at the side or on the horizon, two facing, three in a triangle, a ring, a random scatter) and the solver (analytic or wave). Then the arrays: elements, spacing in wavelengths, taper, steering angle, sweep and its period, focus distance, vortex charge, how much they breathe, and how fast they orbit. The waves: wavelength, frequency, the chord of frequency ratios (unison, octave, fifth, triad, tritone) and a slow chirp. The wave medium: open, slits (count, width, spacing), a stadium cavity, a lens or a crystal, plus loss. The rendering: beams (time-averaged intensity), ripples (the instantaneous field) and their sharpness, wavefront lines, intensity contours every 3 dB, colour by phase, dynamic range, gain, persistence, emitters and walls. Then the field resolution, the time speed and the finish (palette, exposure, bloom, saturation, vignette, grain). Buttons pause, restart, reseed, save a PNG, copy the settings as JSON and clear placed sources. URL parameters: `?preset=<id>`, `?seed=<n>`, `?warmup=<seconds>` and `?ui=0`.

### Interference presets

| | Preset | Solver | Idea |
|---|---|---|---|
| ![](docs/images/interference-chorus.jpg) | **Chorus** (`chorus`, default) | analytic | Three arrays a major triad apart, each in its own colour, sweeping focused beams that cross and part while the arrays slowly turn. |
| ![](docs/images/interference-searchlight.jpg) | **Searchlight** (`searchlight`) | analytic | One long array on the horizon sweeping its beam. As the spacing drifts past half a wavelength, grating lobes bloom beside it. Intensity contours every 3 dB. |
| ![](docs/images/interference-vortex.jpg) | **Vortex** (`vortex`) | analytic | A ring whose phase winds three times around it: spiral wavefronts, coloured by phase, around a dark core. |
| ![](docs/images/interference-speckle.jpg) | **Time Reversal** (`speckle`) | analytic | Fifty emitters scattered at random, phased so that their waves meet at one wandering point: a sharp focus in a field of speckle, leaving a trail. |
| ![](docs/images/interference-moire.jpg) | **Moiré** (`moire`) | analytic | Two small arrays a fifth apart, drawn only as wavefront lines. A slow chirp breathes the spacing of the lines. |
| ![](docs/images/interference-slits.jpg) | **Double Slit** (`slits`) | wave | A beam meets a wall with two slits and fans out into fringes. |
| ![](docs/images/interference-resonance.jpg) | **Resonance** (`resonance`) | wave | A ring inside a reflecting stadium. Echoes pile up into standing waves. |
| ![](docs/images/interference-lens.jpg) | **Lens** (`lens`) | wave | A broad beam passes through a slow glass lens and narrows to a focus. |
| ![](docs/images/interference-crystal.jpg) | **Crystal** (`crystal`) | wave | A steered beam strikes a hexagonal lattice of rods and scatters into the Bragg directions. |

## Ridges

Stacked lines, each displaced by several octaves of Perlin noise, with every ridge cleanly hiding the ones behind it. The lines glow against a dark sky, dissolve into haze and mist with distance, and catch the light of a low moon, a sun or an eclipse on the slopes that face it.

![Moonrise, the default preset](docs/images/ridges-moonrise.jpg)

Three motions, which blend:

- **Fly**: the camera glides forward. New ridges rise at the horizon, slide towards you and leave in front.
- **Morph**: the noise drifts through time, so the ridges change in place.
- **Wind**: the noise travels sideways through a domain warp and leans over, like dunes or water.

One of them leads and always runs in full, and a slider mixes in each of the others. **Wave pulses** can roll in from the horizon on top of any of them, carrying their own light. Changing the lead eases from one motion to the next.

The default, **Moonrise**, flies up a winding valley while the mountains slowly change shape, so it never passes the same place twice in the same form.

### Ridges controls

- **Drag** sideways to slide along the ridges, up or down to lower or raise the camera.
- **H** hides or shows the panel. **Space** pauses, **.** steps one frame while paused.
- **R** restarts, **N** restarts with a new seed. **1 to 8** switch presets. **Esc** goes back to the gallery.

The panel has the motion (lead, blend, pulses, speed), the noise (scale, octaves, roughness, sharp ridges, lonely peaks, amplitude, a central massif or a valley and its width, warp), the lines (count, spacing, stroke width and variation, brightness, crest and rim light, colour by height, depth, slope or a drifting field, the veil below each line, thinning towards the horizon, points per line), the camera (height, tilt, lens, nearest line, sway), the sky (moon, sun, eclipse or nothing, its size and place, horizon light, stars, haze, mist), the look (palette, exposure, glow, saturation, vignette, grain) and the seed. Buttons pause, restart, reseed, save a PNG and copy the settings as JSON. URL parameters: `?preset=<id>`, `?seed=<n>`, `?warmup=<seconds>` and `?ui=0`.

### Ridges presets

| | Preset | Lead motion | Idea |
|---|---|---|---|
| ![](docs/images/ridges-moonrise.jpg) | **Moonrise** (`moonrise`, default) | fly | Up a winding valley towards a low moon, its light along the crests that face it. |
| ![](docs/images/ridges-alpenglow.jpg) | **Alpenglow** (`alpenglow`) | fly | Sharp summits at dusk, violet in the valleys and rose to gold on the peaks. |
| ![](docs/images/ridges-dunes.jpg) | **Dunes** (`dunes`) | wind | Long smooth crests that lean over and travel sideways under a hazy sun. |
| ![](docs/images/ridges-pulsar.jpg) | **Pulsar** (`pulsar`) | morph | Ivory traces on black, restless in the middle, with a warm pulse passing through. |
| ![](docs/images/ridges-tide.jpg) | **Night Tide** (`tide`) | wind | Swells roll in from the horizon and carry a warm light across the wind waves. |
| ![](docs/images/ridges-sumi.jpg) | **Ink and Mist** (`sumi`) | fly | A few broad ridges in grey wash, one behind the other, and a single vermilion sun. |
| ![](docs/images/ridges-aurora.jpg) | **Aurora** (`aurora`) | fly | No moon, only colour: indigo, jade and orchid drifting across restless hills. |
| ![](docs/images/ridges-eclipse.jpg) | **Eclipse** (`eclipse`) | fly | A black sun over a jagged range that only its corona lights. |

## Fractal Dive

A slow zoom into a fractal that never ends. The view keeps falling toward the boundary of the set, where the detail is, choosing its own way as it goes. Zoom speed is constant in log scale, so every doubling takes the same time. There is no precision floor: in the browser the default dive is still sharp past 10^160, and the tests take it past 10^200.

![Gilded Descent, the default preset, about 10^20 deep](docs/images/fractal-gilded.jpg)

Six fractals, in one piece with a picker:

- **Mandelbrot** (z² + c), **Burning Ship** (folded into the first quadrant every step), **Tricorn** (z̄² + c) and the cubic **Multibrot** (z³ + c), parameter-plane sets, dived with perturbation against a high-precision reference orbit.
- **Julia** (z² + c for a fixed c that slowly drifts) and **Newton** (the basins of Newton's method for a cubic whose roots drift), dynamical-plane fractals, dived into a repelling periodic point, where they are exactly self-similar.

The dive picks its targets itself. Every few seconds a worker probes the view, scores places by how much boundary threads through them, how varied their escape times are and how close they are to where the dive is already heading, walks the best onto the boundary and computes a new reference orbit there. The view steers toward it gently. It never settles on the flat inside of the set or the empty outside. Click anywhere to dive there instead.

Colour comes from the smooth (continuous) escape time, folded into bands that slowly cycle through a dark palette, from the distance estimate (light gathers along the boundary and hairlines trace it), and from an orbit trap. The iteration limit follows the depth. Frames are jittered and blended with the previous ones, reprojected as the view zooms and turns, for antialiasing, and the shared bloom softens the brightest filaments.

The default, **Gilded Descent**, dives the Mandelbrot set in wine, copper and gold.

![Gilded Descent at about 10^20, 10^70 and 10^160](docs/images/fractal-depths.jpg)

### Fractal controls

- **Click** to dive toward that point. For Julia and Newton near the top, a click picks the repelling cycle closest to it.
- **H** hides or shows the panel. **Space** pauses, **.** steps one frame while paused.
- **N** starts a new dive (a new seed, from the top), **R** restarts this one. **1 to 8** switch presets. **Esc** goes back to the gallery.

The panel shows the depth, the iteration limit and the reference, and has the fractal, the dive (zoom speed, steering, wander, how often to choose a new target, rotation), the parameter for Julia and Newton (c or the root, its drift and speed, the cycle period to dive into), the detail (resolution, iterations per depth, iteration cap, temporal smoothing), the colour (palette, bands, cycling, filaments and their width, glow, orbit trap, interior), the look (exposure, bloom, saturation, vignette, grain) and the seed. Buttons pause, start a new dive, restart, save a PNG and copy the settings as JSON. URL parameters: `?preset=<id>`, `?seed=<n>`, `?speed=<doublings per second>`, `?warp=<seconds>` (dive ahead before the first frame) and `?ui=0`.

### Fractal presets

| | Preset | Fractal | Idea |
|---|---|---|---|
| ![](docs/images/fractal-gilded.jpg) | **Gilded Descent** (`gilded`, default) | Mandelbrot | An endless dive in wine, copper and gold, choosing its own way through the filaments. |
| ![](docs/images/fractal-abyss.jpg) | **Abyssal** (`abyss`) | Mandelbrot | Deep sea colours: teal bands, pale hairlines and a slow turn. |
| ![](docs/images/fractal-armada.jpg) | **Armada** (`armada`) | Burning Ship | The ship's rigging and the ghost fleets in it, in ember and ash. |
| ![](docs/images/fractal-rabbit.jpg) | **Drifting Rabbit** (`rabbit`) | Julia | c wanders around Douady's rabbit while the dive falls through one of its repelling cycles. |
| ![](docs/images/fractal-dendrite.jpg) | **Dendrite** (`dendrite`) | Julia | Near c = i, branching like frost, between a dendrite and dust as c drifts. |
| ![](docs/images/fractal-lace.jpg) | **Tricorn Lace** (`lace`) | Tricorn | Mandelbrot with a mirror in it: a slow drift around one of its small copies, in jade and copper. |
| ![](docs/images/fractal-threefold.jpg) | **Threefold** (`threefold`) | Multibrot z³ | Threefold spirals all the way down. |
| ![](docs/images/fractal-bloom.jpg) | **Newton's Bloom** (`bloom`) | Newton | The basins of Newton's method for a drifting cubic, met at an endless chain of junctions. |

## Morphogenesis

Tissue that grows. Two chemicals react and diffuse over a grid on the GPU (the Gray-Scott model): a substrate is fed in everywhere, an activator feeds on it and is removed. Depending on the feed and kill rates the activator forms spots that divide, coral, labyrinths, stripes or wandering worms. The concentration is drawn as a material, not a heat map: a relief lit from the side, with soft shadows, a sheen, light passing through its thin margins and a thin luminous contour along its edge.

![Nacre, the default preset, three and a half minutes in](docs/images/morphogenesis-nacre.jpg)

What keeps it alive:

- **Tissues that meet.** Feed and kill vary slowly across the canvas and in time. Feed sweeps along the saddle-node line of the model, where patterns live, so one region forms dividing cells, the next labyrinths and the next coral, and the borders between them move as the regions drift.
- **Clearings.** Drifting regions where the kill rate rises until the tissue dies back, leaving dark space. When a clearing moves on, the tissue around it grows back in, and the colour shows how young it is.
- **Growth from seeds.** A run starts dark, from a few seeds, a ring or a field of specks, and spreads into the empty canvas. Drag to plant more, to disturb the pattern or to erase it.
- **Homeostasis.** The piece measures itself a few times a second. If the tissue thins out it lowers the kill rate a little, if it fills the canvas it raises it, if the pattern goes still the regions drift faster, and if everything dies it plants a few new seeds. All of it is slow and gradual, so there are no resets or pops.
- **Flow and scale.** Diffusion can follow a flow field (curl noise, whorls around drifting centres, or one slowly turning direction), which combs the pattern into fur, fingerprints or banded stone. The pattern scale can also vary over the canvas.

The default, **Nacre**, grows from nine seeds into dividing cells and labyrinths in pearl and steel blue with amber contours, and keeps changing for as long as it runs: in the tests, about half the canvas changes from one minute to the next after ten minutes.

### Morphogenesis controls

- **Drag** to seed, disturb or erase (choose in the Seeding folder).
- **H** hides or shows the panel. **Space** pauses, **.** steps one frame while paused.
- **R** restarts from the first seeds, **N** restarts with a new seed. **1 to 8** switch presets. **Esc** goes back to the gallery.

The panel has the reaction (feed, kill, diffusion, Dv / Du), the growth (pattern scale, speed, variation across the canvas, region size, drift in time, clearings, scale variation, keep alive), the flow (anisotropy, field, size, turning), the seeding (how it starts, number of seeds, what dragging does, brush size), the light (direction, height, relief, specular, fill), the material (palette, finish: satin, lacquer, wax or glass, colour by age, rate of change, depth or tissue, contour edges and level, translucent depth), the look (exposure, glow, saturation, vignette, grain) and the seed. Buttons pause, restart, reseed, save a PNG and copy the settings as JSON. URL parameters: `?preset=<id>`, `?seed=<n>`, `?warmup=<seconds>` (grow ahead before the first frame) and `?ui=0`.

### Morphogenesis presets

| | Preset | Regime | Idea |
|---|---|---|---|
| ![](docs/images/morphogenesis-nacre.jpg) | **Nacre** (`nacre`, default) | mixed | Seeds grow into tissues that meet and turn into each other, with clearings that close again. |
| ![](docs/images/morphogenesis-coral.jpg) | **Ember Coral** (`coral`) | coral | Branching coral in lacquered red, its moving parts glowing hot, grown from a ring. |
| ![](docs/images/morphogenesis-whorl.jpg) | **Whorl** (`whorl`) | stripes, whorl flow | Ridges around drifting centres, like fingerprints, in warm bone and wax. |
| ![](docs/images/morphogenesis-malachite.jpg) | **Malachite** (`malachite`) | stripes, parallel flow | Bands combed along one slowly turning direction, like banded stone or a coat. |
| ![](docs/images/morphogenesis-mitosis.jpg) | **Mitosis** (`mitosis`) | dividing spots | Glassy cells dividing into the dark from four seeds, in deep sea blues. |
| ![](docs/images/morphogenesis-worms.jpg) | **Orchid Worms** (`worms`) | worms | Worms that wriggle, split and pinch off, in orchid and rose. |
| ![](docs/images/morphogenesis-lichen.jpg) | **Lichen** (`lichen`) | spots and labyrinths | Crusts spreading from many specks, small in places and large in others, on dark stone. |
| ![](docs/images/morphogenesis-turbulence.jpg) | **Turbulence** (`turbulence`) | chaotic | Tissue that never settles: it wanders, breaks, curls into rings and rejoins. |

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
- The WebGL2 solver does a whole frame (simulation, 2× resolution dye, particles, trails, compositing and bloom) in **4.3 ms** for Nocturne (512×320 grid, 8k particles) at 1440×900, **5.2 ms** at 2560×1600, and **7.6 ms** for an 819×512 grid with 262k particles.

The GPU path is 10 to 20 times faster and keeps all state on the GPU, so the simulation is GLSL and TypeScript drives it.

### Simulation (`src/pieces/fluid/solver.ts`, `shaders/solver.ts`)

- **Grid**: a staggered MAC grid. u lives on vertical cell faces and v on horizontal ones, which makes the discrete divergence, pressure gradient and vorticity exact and compatible. The walls are free-slip.
- **Step**: vorticity confinement and external forces, then self-advection, then pressure projection (red-black SOR with a warm start), then vorticity of the projected field. That vorticity is shared by the next step's confinement and by the vorticity layer.
- **Advection**: MacCormack with a min/max limiter (second order, no new extrema), with a semi-Lagrangian option. Back-tracing uses the second-order midpoint rule.
- **Multi-scale structure**: large, slowly drifting and breathing gyres (curl of Gaussian stream functions) set up slow circulation. Medium gyres and wandering stirrers seed interacting vortices. Vorticity confinement keeps small eddies alive. Confinement works from a lightly smoothed |ω| gradient, and a small grid-scale viscosity damps cell-sized noise without touching structures a few cells wide. Linear drag keeps the energy bounded.
- **Particles** (`particles.ts`): positions, ages and colours live in float textures. They are advected with third-order Runge-Kutta, respawned at the end of their lifetime (anywhere, or near the stirrers), and drawn as anti-aliased segments into an HDR trail buffer that fades exponentially. Butt-ended segments tile each path without overlap, so brightness follows path length rather than time spent in place.
- **Compositing** (`renderer.ts`, `shaders/render.ts`): the layers are blended over a dark background in the chosen order, each with its own blend mode (normal, add, screen, multiply, soft light). Each layer feeds a share of itself into a bloom chain. The bloom and the final pass (hue-preserving tone curve, saturation, vignette, grain and dither) live in `src/gl/post.ts`, shared with the automata.

## How the flocking works

### Simulation (`src/pieces/flocking/flock.ts`)

The flock runs on the CPU in TypeScript, over flat typed arrays (positions, velocities, species). Each frame:

1. **Spatial grid** (`grid.ts`): a uniform grid whose cells are as large as the widest interaction radius, rebuilt with a counting sort in O(n). Positions, velocities and species are then copied into cell order, so the agents of one cell sit next to each other in memory. Every neighbour an agent can reach lies in the 3x3 block of cells around it.
2. **Neighbours**: in a crowd an agent reads an even sample of the block, every k-th candidate from a per-agent offset, sized to find about `maxNeighbors` neighbours (starlings are thought to track about seven). Sums over the sample are scaled back up. The sample covers the whole block on purpose: stopping after the first few neighbours, nearest cell first, biases each agent toward its own cell and draws the grid's cell edges into the flock as straight lines.
3. **Steering**: each rule is a Reynolds steering force, the desired velocity (at max speed) minus the current velocity, capped at max force and weighted. Separation sees all round; alignment and cohesion only within the view angle. Then come predators, obstacles (a turn aside from one ahead and a push off when close), the edges (inside a margin the agent wheels back toward the middle), wind, the flow field, attractors and the pointer.
4. **Integration**: the part of the force along the heading changes speed, the rest turns. Speed stays between a floor and the species' max. Deceleration that the floor blocks is turned into a turn, so an agent meeting a head-on force banks away instead of flying straight into it. Agents never enter an obstacle; edges either wrap (a torus) or steer.

Predators are few, so each one searches the grid for the nearest prey in sight directly.

**Why the CPU and a grid.** A brute-force O(n²) step needs 36 million distance checks at 6000 agents. With the grid and sampling the default reads about 40 candidates per agent. The CPU keeps the rules plain TypeScript that the unit tests run in Node. The cost grows with the agent count, and the panel offers up to 16,000, the most that keeps a steady 60 frames per second (see below). `?count=` allows more.

### Rendering (`renderer.ts`, `shaders.ts`)

Every frame the agents' latest steps (previous and current position, colour slot, speed, brightness) go to the GPU in one instance buffer. Each step is drawn as an anti-aliased, butt-ended segment into a half-float trail buffer that fades exponentially, so consecutive segments tile each path and brightness follows path length. Colour leans from a species' colour toward its accent as it speeds up. Agent marks are small teardrops in a separate buffer cleared each frame. The compositor lays the background, obstacles, trails and marks together, and the shared bloom and finishing pass (`src/gl/post.ts`) does the rest.

### Performance

Measured in Chrome on an Apple M3 Pro at 1440×900, Dusk Murmuration (the default) with its agent count changed:

| Agents | Simulation step (CPU) | Drawing (GPU, whole frame) | Candidates read per agent |
|---|---|---|---|
| 6,000 (default) | 3.1 ms | 1.3 ms | 42 |
| 16,000 (largest in the panel) | 9.5 ms | 1.2 ms | 41 |

Issuing the draw costs about 0.1 ms of CPU. A frame is about 4.5 ms at the default and 11 ms at 16,000, inside the 16.7 ms of a 60 Hz frame. The step is the minimum over about 300 frames and the drawing the minimum of the GPU timer queries (`EXT_disjoint_timer_query_webgl2`): other work shared the machine during the measurement, so medians mostly measured the wait for it. At 16,000 agents a brute-force step would check 256 million pairs.

`window.__physicsArt.piece.stats` shows the live numbers (`simMs`, `gpuMs`, `drawMs`, `pairsPerAgent`, `fps`).

## How the galaxy works

### Method (`src/pieces/galaxy/model.ts`, `nbody.ts`, `shaders/sim.ts`)

Each galaxy has three parts:

- **A dark halo and bulge** (Hernquist profiles) carried by one massive moving body. Galaxies are mostly dark matter, and a smooth halo is what keeps a thin disk from heating up and puffing out within a few turns.
- **Massive sources**: the first M stars (4096 by default) carry the whole disk mass in equal shares and attract every star and every halo, with Plummer softening.
- **Tracers**: the other N - M stars have no mass. They move in the field of the halos and sources, which is what lets the piece show hundreds of thousands of stars.

Forces are pairwise and antisymmetric (each halo feels the sources' pull back on it, and halos pull on each other), so total momentum is conserved and so is energy, apart from the deliberate halo friction. That friction is a pairwise drag between halos, scaled up so that galaxies that pass close actually merge, standing in for dynamical friction from halo particles the simulation does not have.

Integration is a drift-kick-drift leapfrog, which is symplectic: two GPU passes per step over RGBA32F state textures, one texel per star. The kick pass sums the sources directly. Their half-step positions are copied on the GPU into uniform buffers first, since every fragment reads the same source at the same moment and constant memory serves that faster than texture fetches. One step runs per frame, stretched up to 1.5 times the base step on a slow frame, so a slow GPU slows the simulation clock rather than the frame rate.

**Why direct summation over a few thousand sources.** A tree code or particle mesh scales better on paper, but in WebGL2 there are no compute shaders or atomics to build a tree or scatter mass onto a grid each frame. Direct summation is one regular loop that the GPU runs at full rate, it is exact for the chosen softening, and it conserves momentum to rounding. 4096 sources keep the disk's own noise low enough for smooth arms (the force error against all-pairs gravity is under 4% RMS, see the tests), while tracers make the star count cheap: cost grows as N × M, not N².

**Gas, starbirth and dust.** Gas tracers (and young stars, more weakly) relax toward the mean velocity of the nearby sources, so they lose random motion and stay cold, the way gas does, and trace arms and tidal features sharply. Each young star and gas tracer also tracks how far the local density has risen above its own recent history, and lights up when it is compressed, as arms and collisions trigger star formation. Gas is drawn only as emission glow and as dust that dims the light behind it.

### Initial conditions (`initial.ts`)

Each disk is exponential in radius and sech² in height. The rotation curve is computed from the halo and bulge profiles plus the actual sampled sources with their softening, averaged around the disk, so the circular speed at each radius balances the real force. Radial and vertical dispersions follow a Toomre Q, with the asymmetric drift correction; the bulge is set up from the Jeans equation. Encounters put the galaxies on parabolic (or chosen) Kepler orbits around their common centre of mass.

### Rendering (`renderer.ts`, `shaders/render.ts`)

Stars are additive point sprites into a half-float HDR buffer, with an optional fading trail buffer. A half-resolution pass adds diffuse starlight, gas emission and dust opacity from a subset of the stars. A faint field of background stars comes from a hash of the vertex index. The composite applies the dust and glow, and the shared bloom and finishing pass (`src/gl/post.ts`) does the tone curve.

### Performance

Measured in Chrome (ANGLE on Metal) on an Apple M3 Pro at 1440×900. Other GPU work shared the machine during most of the measurements, so the step and draw costs are minima over GPU timer queries (`EXT_disjoint_timer_query_webgl2`) taken in a quiet window, and the frame rates are what a run actually held.

GPU time per simulation step and per drawn frame, quiet window:

| Stars / sources | Step | Drawing |
|---|---|---|
| 16,384 / 1,024 | 2.4 ms | 3.0 ms |
| 65,536 / 1,024 | 2.5 ms | 5.2 ms |
| 65,536 / 2,048 | 5.2 ms | 3.7 ms |
| **65,536 / 4,096 (default)** | **6.6 ms** | **4.7 ms** |

Frame rate held in a live run (one step per frame), with other GPU work competing:

| Stars / sources | Frames per second |
|---|---|
| **65,536 / 4,096 (default)** | **60** |
| 131,072 / 4,096 | 60 |
| 131,072 / 2,048 (Gathering) | 60 |
| 262,144 / 4,096 | 22 |
| 524,288 / 4,096 (largest) | 15 |
| 524,288 / 2,048 | 20 |
| 524,288 / 1,024 | 37 |

The default holds 60 frames per second at about half the GPU's capacity, and still does with other work competing for it. Beyond about 131k stars the cost of N × M takes over. At the largest count, fewer sources (the panel goes down to 1024) trade some smoothness of the disk for speed. `window.__physicsArt.piece.stats` shows the live numbers, and `piece.gpuTimes()` measures a step and a frame with timer queries.

## How the event horizon works

### Light around the hole (`src/pieces/horizon/geodesic.ts`, `shaders.ts`)

Lengths are in Schwarzschild radii, so the horizon is at r = 1 and the photon sphere at r = 1.5. A light ray keeps to a plane through the hole, where its orbit u(φ) = 1/r obeys u'' + u = 1.5 u². The same curves come out of a Cartesian equation with no coordinate singularity anywhere:

    d²x/dλ² = −1.5 h² x / r⁵,   h = |x × dx/dλ|, constant along the ray

A fragment shader integrates this for every pixel with classical fourth-order Runge-Kutta, at a step proportional to r (0.1 r by default), so a ray takes small steps near the hole and long ones far out, about a hundred in all. The camera is a static observer: the sideways part of each ray's launch velocity grows by 1/√(1 − 1/r), which gives it exactly the impact parameter that observer sees. A ray stops when it crosses the horizon, or as soon as it is inside the photon sphere and heading in (it can no longer escape), or once it is past an escape radius and heading out. There the rest of its deflection is added analytically: in these coordinates the sideways pull on a near-straight ray is 1.5 b³ / r⁵, so what is still to come past distance s from its closest approach is (1/b)(1 − s(2s² + 3b²)/2r³). A TypeScript copy of the integrator, in double precision, serves the tests.

Lensing strength scales the bending (1 is general relativity, 0 is straight lines).

### The disk

On each step the ray's segment is checked against the disk's slab, |z| < thickness · r, and sampled once or twice where it passes through, at jittered points. Each sample adds emission and absorbs: the gas is translucent, and light from every crossing (the near side, the far side lifted over the hole, the thin rings of light that went round it) adds up.

The structure is domain-warped ridged noise from a 128³ volume of periodic gradient noise, generated on the GPU from the seed's permutation table (`src/lib/noise.ts`) and mipmapped, so distant samples read a smoothed level. Two generations overlap, each living a fixed time and fading in and out with weights that sum to one, blended so that the contrast stays the same. Within a generation the noise is turned with the gas by its Keplerian angle since the generation began. Because the age is bounded, so is the shear. A fixed offset in log r staggers the generations' turnover across the disk, so there is no global pulse. The lanes are a function of radius only, which shear leaves alone.

The temperature falls outward. Colour follows the temperature times the frequency shift g = √(1 − 1.5/r) / (√(1 − 1/r_cam)(1 − Ω ℓ)) for gas on circular orbits (Ω the Keplerian angular speed, ℓ the photon's angular momentum about the axis, conserved along the ray), split into gravity's part and the motion's part so each has its own slider, and brightness goes as g³.

### The picture (`renderer.ts`)

The trace runs at 0.75 pixels per CSS pixel by default, with the sample point jittered inside the pixel every frame. A temporal resolve at screen resolution rebuilds the picture from the jittered samples, clips the history to the spread of the new samples so moving light leaves no ghost, and blends. The photon ring and the thinnest threads stay still and smooth. Then the finish and the shared bloom and tone curve (`src/gl/post.ts`).

The resolution steps down by 8% at a time while frames are being missed, and back up after a long steady spell. A step up that soon misses frames is undone and not tried again for a minute, and a step down that does not make frames faster is undone too (the time went to something else, such as another busy tab), so the resolution does not pump. The history lives at screen resolution, so a step does not flash.

### Performance

Measured in headless Chrome (ANGLE on Metal) on an Apple M3 Pro, with the trace at its default 1080×675 for a 1440×900 window. Other GPU work shared the machine and, during the final runs, held every page (even the empty gallery) to 30 Hz. So the frame rates below were taken with vsync and the frame-rate limit switched off: how many frames the piece can actually draw, everything included (trace, resolve, finish, bloom). Each run is 6 seconds, after 3 seconds of warm-up and a warm-up page:

| Preset | Frames per second uncapped, 1440×900 | Median / 99th percentile frame | Uncapped, 2560×1600 (retina) |
|---|---|---|---|
| **Veil (default)** | **211** | 5.9 / 9.5 ms | **165** (8.2 / 11.8 ms) |
| Furnace | 199 | 6.5 / 10.1 ms | 163 |
| Nacre | 198 | 6.5 / 10.1 ms | 151 |
| Abyss | 211 | 4.1 / 7.9 ms | 182 |
| Etching | 186 | 5.3 / 8.0 ms | 171 |
| Lantern | 228 | 5.3 / 9.0 ms | 165 |
| Einstein Ring | 139 to 160 | 6.5 / 9.2 ms | 124 to 191 |
| Contour | 217 | 5.3 / 9.8 ms | 169 |

That is at least twice the work a steady 60 fps needs. Earlier in the day, with vsync on and the machine less busy, the default held 60.0 fps with no frame over 16.7 ms at both sizes. No run logged a console error from the piece. (The only message is a 404 for the browser's automatic favicon request: the site has no favicon.)

`window.__physicsArt.piece.stats` shows the live numbers, and `piece.timings()` times the trace and a whole frame.

## How the interference works

### Arrays (`src/pieces/interference/arrays.ts`, `physics.ts`)

Each array is a set of point emitters with a position, an amplitude and a drive phase. To steer a beam to an angle θ from broadside, element n is driven a phase k d n sin θ behind its neighbour (k = 2π/λ, d the spacing), so the wavefronts leave in step in that direction: the main lobe is where sin θ = Δφ / (k d). To focus on a point, every element is advanced by its distance to the point, so all the waves arrive there in phase. A ring whose phase winds m times around it is an optical vortex: its field has a phase singularity at the centre and spiral wavefronts. Weights can be tapered with a Hann window, which trades a wider beam for lower side lobes. Every slow change (sweep, focus path, element count, spacing, wavelength, orbit) is a pure function of time and seed, drawn from the shared noise in `src/lib/noise.ts`. A fractional element count fades the last element in, so nothing jumps.

### The analytic solver (`gpu.ts`, `shaders.ts`)

The field of point sources in open 2D space is a sum, exact per pixel: A = Σ aₙ s(rₙ) exp(i(φ(t − rₙ/c) + φₙ)), where s(r) = 1/√(1 + r/λ) is the cylindrical falloff (√(λ/r) far from a source). A fragment shader evaluates it for up to three frequency bands at once into half-float textures, with the emitters in a uniform buffer. The result is complex: its real part is the instantaneous field and its squared modulus the time-averaged intensity. A chirp sweeps each band's frequency slowly, and the retarded phase φ(t − r/c) makes the wavefronts bunch and stretch as the sweep travels outwards.

### The wave solver

The scalar wave equation u_tt = c²∇²u runs on a grid of one cell per field texel (450 rows by default), leapfrog in time with the five-point Laplacian, at Courant number 0.5. The leapfrog is stable up to 1/√2. Each cell stores c² (zero in walls, 1/n² in the lens) and a damping that rises through absorbing sponge layers at open edges. Emitters are soft sources: small gaussians driven at their phase, with a strength that matches the analytic field's amplitude. To recover a complex field from the real one, each band is demodulated like a lock-in amplifier: I = ⟨u cos θ⟩ and Q = ⟨u sin θ⟩ averaged over three periods, where θ is the drive phase, which gives A = 2(I − iQ) e^{iθ}. Both solvers therefore hand the same kind of texture to the renderer. The simulation can run several steps a frame, and the steady field is drawn at a phase that turns at the set frequency in real time, like a stroboscope, so the crests still glide slowly.

### Rendering (`renderer.ts`)

Intensity is mapped in decibels over a set dynamic range, so beams, side lobes and speckle all read at once. Layers add per band in the band's colour, or in a colour cycled by the local phase: the glowing beams (intensity), the ripples (the crests of the instantaneous field), thin wavefront lines (lines of equal phase, anti-aliased from the field's own derivatives), and topographic lines every 3 dB. The frame blends over the last for a slow fade, the emitters are drawn as soft points, and the shared bloom and finishing pass (`src/gl/post.ts`) does the rest.

### Performance

Measured in headless Chrome (ANGLE on Metal) on an Apple M3 Pro. Other GPU work shared the machine, so GPU times are minima over timer queries and the frame rates are what a run actually held.

| Preset | Canvas | Field | Frames per second | GPU per frame (min) |
|---|---|---|---|---|
| **Chorus (default)**, 87 emitters in 3 bands | 1440×900 | 960×600 | **60** | 5.4 ms |
| **Chorus (default)** | 2560×1600 | 960×600 | **60** | 11.6 ms |
| Vortex, 19 emitters | 2560×1600 | 960×600 | 60 | 10.6 ms |
| Time Reversal, 47 emitters | 1440×900 | 960×600 | 60 | 5.5 ms |
| Double Slit (wave solver, 3 steps a frame) | 1440×900 | 720×450 | 60 | 3.5 ms, plus 0.68 ms a step |

The analytic sum itself costs well under a millisecond. Most of a frame goes into the full-resolution composite and the shared bloom chain. `window.__physicsArt.piece.stats` shows the live numbers, and `piece.gpuTimes()` measures a frame (and a wave step) with timer queries.

## How the ridges work

### The terrain (`src/pieces/ridges/terrain.ts`, `shaders.ts`)

The height is a sum of up to seven octaves of the shared Perlin noise (`src/lib/noise.ts`), in three dimensions: across, along the flight, and time. Each octave can be folded into sharp crests (1 − |noise|), and fine detail gathers on high ground so that valleys stay smooth. A slower noise warps the domain, and wind adds a sideways push proportional to the height itself, which steepens one face of every dune. A winding valley (or a central massif) shapes the whole. A fragment shader evaluates this at every point of every line into a float texture, using the seed's own permutation table, so the GPU and the CPU agree on the same landscape. Octaves too fine for the spacing of the points fade out with distance.

Motion is accumulated, never derived from the clock, so moving a slider bends the path from here on instead of jumping. The noise repeats every 256 cells, and the distance flown wraps at a multiple of that, which keeps the coordinates precise however long the piece runs.

### The lines (`renderer.ts`)

A line belongs to the ground: it keeps its number and its profile from the horizon to its exit. It is born flat and transparent on the horizon and rises as it approaches. In front it loses its stroke first and its fill after. Where lines would crowd together in the distance, only every second, fourth or eighth one shows, and the others fade in as they come closer.

Lines are drawn back to front in one instanced call. Each is a curtain, opaque from the line down, and a stroke over the curtain's edge. The curtain is what hides the ridges behind. It only reaches down to the next nearer line, whose own curtain takes over from there, so the overdraw stays small. The camera tilts like a view camera, by shifting the horizon, so uprights stay upright and the hidden-line order is exact in every column.

### Performance

Measured in headless Chrome (ANGLE on Metal) on an Apple M3 Pro. Other GPU work shared the machine, so GPU times are minima over timer queries.

| Preset | Lines × points | GPU per frame, 1440×900 | GPU per frame, 2560×1600 | Frames per second |
|---|---|---|---|---|
| **Moonrise (default)** | 240 × 960 | 4.2 ms | 11.0 ms | **60** at both |
| Dunes | 170 × 960 | 2.5 ms | 8.4 ms | 60 at both |
| Pulsar | 64 × 960 | 1.6 ms | 7.2 ms | 60 at both |
| Eclipse | 200 × 960 | 3.5 ms | 14.3 ms | 60 at both |

`window.__physicsArt.piece.stats` shows the live numbers, and `piece.gpuTimes()` measures a frame with timer queries.

## How the fractal dive works

### Why one piece

All six fractals share the dive (target choice, steering, constant zoom in log scale), the colouring, the panel and the presets. Only the iteration differs. One piece with a picker keeps that in one place, and switching fractal keeps the palette and the look.

### No precision floor: two engines

A double has 53 bits, so plain iteration turns to blocks below about 10^-15. The piece uses one of two exact methods, depending on the fractal.

**Perturbation (Mandelbrot, Burning Ship, Tricorn, Multibrot; `reference.ts`, `perturb.ts`, `shaders.ts`).** One reference orbit Z at the target is iterated on the CPU in BigInt fixed point (`bigfixed.ts`), with as many bits as the depth needs plus a margin (about 3.3 bits per decade). Each pixel then iterates only its small difference δ from that orbit, in floats on the GPU: δ' = 2Zδ + δ² + Δc for z² + c, and the matching formulas for the others (the Burning Ship's absolute values need a case analysis on signs). δ and Δc are far below the float range at depth, so they are stored as a mantissa and a separate exponent and renormalised as they grow. When |z| falls below |δ|, or the reference ends, the pixel rebases: δ becomes the whole z and the reference restarts from 0 (Zhuoran's method). That removes the glitches perturbation is known for, and lets one escaping reference serve the whole view. The Jacobian of the orbit is carried along, with its own exponent, for the distance estimate and its gradient. A JavaScript mirror of the shader (`perturb.ts`) drives target choice and the tests.

There is no floor, only cost. The reference grows by about 3.3 bits per decade of depth, and a BigInt step costs about 0.3 µs at 256 bits, 0.7 µs at 1024 and 2 µs at 2048, so references stay cheap far past any depth a viewer reaches (at the default speed, 10^100 is about 16 minutes in and needs a reference of about 450 bits). The zoom never passes the precision of the reference in hand: it waits for the next one instead. Iteration counts rise slowly with depth, and the render resolution steps down when frames run long.

**Self-similarity (Julia, Newton; `cycle.ts`).** A Julia set looks the same at every scale around a repelling periodic point p: one cycle of the map, z → f^k(z), multiplies a small offset from p by the multiplier λ = (f^k)'(p), with |λ| > 1. The dive zooms into p. To draw a pixel at depth 2^-n it skips straight past J cycles, where |λ|^J brings the offset back to a modest size (this skip is just a complex scale and rotation, folded into the view transform on the CPU), then iterates exactly by perturbation against the stored cycle until the offset is large, then plainly. Nothing ever needs more than double precision, at any depth (the tests go to 10^300). The cycle is found by Newton's method on f^k(z) − z and tracked from frame to frame as c drifts, so the view follows the moving point. Newton's method for p(z) = (z − 1)(z² + z + a) works the same way: its junction points between basins are repelling cycles too.

### Choosing where to go (`target.ts`, `dive.ts`, `worker.ts`)

Every few seconds the worker iterates a grid of about 30 × 48 probe points across the view. Each exterior point scores higher for boundary threading through open space around it (distance estimates under a grid spacing, but not everywhere, which would be dust), for varied escape times, for a mix of inside and outside, and for faster escapes than the rest of the view. A Gaussian on its distance from the current target keeps the path gentle, and a seeded jitter keeps dives different. The best few are walked onto the boundary: steps against the potential's gradient, a growing multiple of the distance estimate, bisecting back when a step lands inside the set. The new reference orbit is computed there, at the precision the next stretch of the dive will need. The view's offset from the reference then decays slowly, so the dive bends toward the target instead of jumping.

If the view ends up nearly all interior, if no target could be walked onto the boundary, or if even the fastest escapes in view outrun a budget that grows linearly with depth, the dive backs out (zooms out slowly while choosing again). That last case is the one real limit: near parabolic points, escape times grow exponentially with depth. The Mandelbrot set has them only at cusps and bulb roots, which the dive avoids. Most of the Tricorn's boundary is parabolic arcs, so the Tricorn dive starts at one of its small copies and wanders at shallow depth (around 10^2 to 10^5), backing out whenever it meets an arc, instead of falling forever. The other three reference fractals have no such limit.

### Rendering (`renderer.ts`, `shaders.ts`)

The data pass writes, per pixel, the smooth escape time, the log distance estimate in pixels and the orbit trap distance into a float target. The colour pass turns those into colour (bands of the palette by escape time, light falling off with distance from the boundary, hairlines, trap highlights, dimmed where the boundary fills every pixel around, so dust reads as texture), blends with the previous frame reprojected through the zoom and turn, and hands off to the shared bloom and tone curve (`src/gl/post.ts`). The pixel offsets are jittered sub-pixel each frame on a Halton sequence, so the blend antialiases. Escape bands are measured from the view's own spread of escape times, so the colouring keeps its rhythm at every depth.

### Performance

Measured in headless Chrome (ANGLE on Metal) on an Apple M3 Pro, at 1440×900, with other GPU work on the machine. The data pass is timed with timer queries. The render scale is the share of the canvas resolution the data pass runs at (the panel's resolution, 0.75 by default, times the automatic step-down).

| Gilded Descent at | Iteration limit | Reference | Render scale | Data pass | Frames per second |
|---|---|---|---|---|---|
| 10^20 | 735 | 321 bits | 0.75 | 2.6 ms | **60** |
| 10^70 | 1,545 | 491 bits | 0.64 | 4.1 ms | 45 to 60 |
| 10^160 | 3,423 | 786 bits | 0.37 | 3.6 ms | 54 to 60 |

Choosing a target and computing a new reference takes the worker 5 to 110 ms, every 2.5 s. At the default speed the dive passes 10^25 after four minutes. It stayed sharp all the way, with no console errors. The Julia and Newton dives cost about 1 ms per frame at any depth.

`window.__physicsArt.piece.stats` shows the live numbers, and `piece.gpuDataMs()` times the data pass with timer queries.

## How the morphogenesis works

### The model (`src/pieces/morphogenesis/model.ts`, `shaders.ts`)

Gray-Scott: ∂u/∂t = Du ∇²u − uv² + F(1 − u) and ∂v/∂t = Dv ∇²v + uv² − (F + k)v, with Du = 1 and Dv = 0.5 in grid units by default, the scaling of the classic regime maps. The state lives in an RGBA32F texture (u, v, the age of the tissue and a running mean of how fast v changes) and is stepped with explicit Euler, several substeps a frame, in a fragment shader. The edges are closed (no flux), so the pattern meets the frame the way it meets a wall.

Diffusion is a nine-point isotropic Laplacian blended with a second difference along the flow, taken from bilinear samples at ±t inside the same 3×3 neighbourhood, so it costs no extra texture reads. Both are written as sums of differences from the centre cell, so a uniform field gives exactly zero. The largest eigenvalue of the blend is 1.6 for the isotropic part and 2.4 for the directional part, and the time step keeps Du times that bound under 1.7 (the explicit limit is 2). A frame splits its time into equal steps no longer than that, at most 64; past the cap the piece slows down rather than taking an unstable step.

Once a frame a parameter pass writes feed, kill, a diffusion multiplier (pattern scale ∝ √D) and the flow angle for every cell, from the shared Perlin noise (`src/lib/noise.ts`) uploaded as the seed's permutation table. Its noise time is accumulated, so changing the drift never jumps.

### Staying alive

Every 400 time units a reduction pass averages v, v², the tissue share and the rate of change over 16×16 blocks. In the live piece the blocks are read back through a pixel buffer and a fence, a frame or two later, so the GPU never stalls. A controller nudges a global offset on the kill rate by at most 0.0045 when the tissue share leaves 8% to 82% (leaving first seeds alone while they still spread), speeds up the drift while the pattern is frozen, and replants three seeds when the canvas is empty. Tests and `?warmup` read the blocks at once, so a seed always grows the same piece.

### The material (`renderer.ts`)

A surface pass at grid resolution stores a lightly smoothed v, its Sobel gradient and the colour coordinate in a filterable half-float texture. The material pass reads it with cubic B-spline filtering (four bilinear taps), so the relief and its highlights stay smooth at any magnification. Normals come from the gradient scaled by the relief; a short march toward the light gives soft cast shadows; diffuse, fill and a Blinn-Phong sheen with Fresnel are set by the finish. Thick tissue is a deeper, more saturated version of its colour, the thin margins let light through, and the contour is drawn at a fixed level of v with a width of about one pixel, using the gradient to convert to screen distance. The contour and the highlights feed the shared bloom.

### Performance

Measured in headless Chrome (ANGLE on Metal) on an Apple M3 Pro, with other GPU work sharing the machine. GPU times are minima over timer queries of 20 frames.

| Preset | Grid × substeps | GPU per frame, 1440×900 | GPU per frame, 2560×1600 |
|---|---|---|---|
| **Nacre (default)** | 450×281 × 15 | 3.0 to 7.7 ms | 5.7 ms |
| Malachite (anisotropic) | 514×321 × 19 | 4.8 ms | 6.8 ms |
| Turbulence | 480×300 × 16 | 3.5 ms | 6.2 ms |
| Lichen | 554×346 × 14 | 4.1 ms | |

The default ran at 60 fps (57.7 to 60.0 over 600 frames, 95th percentile frame 16.8 ms) at 1440×900 in chrome-devtools-axi. In later runs the shared headless browser capped animation frames at 30 fps for every piece, Ridges included, while the GPU time stayed as above. `window.__physicsArt.piece.stats` shows the live numbers (frame rate, substeps, grid, tissue share, the controller's kill offset), and `piece.gpuTimes()` measures a frame with timer queries.

## Layout

```
src/
  main.ts                the landing page or the piece named by ?piece=
  landing.ts             the gallery tiles and the way back from a piece
  gl/gl.ts               shared WebGL2 helpers (programs, targets, ping-pong)
  gl/post.ts             shared bloom, tone curve, vignette and grain
  lib/                   colour, random, noise, settings-schema and panel helpers
  automata/              the shared cellular automaton engine (see below)
  pieces/
    registry.ts          the list of pieces (add new pieces here)
    types.ts             the piece interface
    fluid/               solver, particles, renderer, forcing, settings, presets, panel
    flocking/            boids, spatial grid, environment, renderer, settings, presets, panel
    galaxy/              N-body model, initial conditions, GPU passes, camera, renderer, settings, presets, panel
    horizon/             geodesics and the camera, the trace, resolve and finish shaders, renderer, palettes, settings, presets, panel
    interference/        array physics, arrays over time, wave medium, analytic and wave GPU passes, renderer, settings, presets, panel
    ridges/              noise terrain and motion, height and line shaders, renderer, palettes, settings, presets, panel
    fractal/             fixed-point references, perturbation, cycles, target choice, worker, shaders, renderer, palettes, settings, presets, panel
    morphogenesis/       Gray-Scott model and controller, GPU simulation, material shader, renderer, palettes, settings, presets, panel
    life/ brain/         presets for the Life-like and Generations rules
    cyclic/ elementary/  rule shaders and presets
public/thumbnails/       one gallery thumbnail per piece
tests/
  unit/                  settings, presets, colour, forcing, flocking rules, gravity, light around a black hole, array physics, ridge terrain, fractal perturbation, cycles and dives, reaction-diffusion model and controller, registry, tiles (Node)
  gpu/                   solver, particle, N-body, geodesic, wave, ridge, reaction-diffusion and automaton numerics (headless Chrome)
```

Each piece is a folder under `src/pieces/` that exports a `PieceDefinition`. To add one, add its folder, list it in `src/pieces/registry.ts` and put a 16:10 JPEG thumbnail at `public/thumbnails/<id>.jpg`. The tests check that every piece has one.

## What the tests check

Fluid:

- Vorticity of a solid-body rotation (ω = 2Ω), simple shears (ω = ∓s) and a Gaussian vortex.
- Projection drives the divergence of a strongly divergent field down by more than 10⁴, and leaves a discretely divergence-free field unchanged.
- Advection order: translating a Gaussian at fixed CFL, semi-Lagrangian converges at about first order and MacCormack at about second order (measured 1.99).
- Particles follow a uniform flow exactly and return after one revolution of a solid-body rotation, with third-order convergence in the time step. Respawning keeps them inside the domain and spread over it.
- Confinement spins up an existing vortex in its own sense of rotation. Grid-scale viscosity removes checkerboard noise but keeps more than 98% of a smooth mode's energy.
- Every preset resolves to valid settings within the schema's ranges, the default (Ember Veil) is dark and uses dye and vorticity, the particle trails layer is off unless a preset turns it on, every preset resolves exactly as it did before the default changed, and the presets cover the layer combinations and particle styles.

Flocking:

- Separation pushes two close agents apart and leaves agents beyond its radius alone. Alignment brings a group with random headings to more than 0.95 order and leaves an aligned group alone. Cohesion pulls every agent toward its neighbours' centroid and contracts a spread group. A neighbour behind an agent's view angle is ignored.
- Negative kinship makes an agent flee another species, positive treats it as kin, zero ignores it. The population is split by share.
- Grid queries match brute force at several cell sizes and radii, with and without wrapping, and the 3x3 block around an agent holds every neighbour in reach. Sampling is unbiased: in a dense crowd the force does not depend on where an agent sits in its cell (a cell-first cap fails this).
- Prey flees a predator inside its fear radius and ignores one outside it. A predator closes on prey it sees.
- An agent flying straight at an obstacle steers around it without touching. With avoidance off it would hit, and it is still never let inside. The obstacle layouts keep stones apart and on the canvas.
- A head-on force turns an agent at its speed floor. Speeds stay in range and steering edges keep the flock on the canvas. Wrapping edges keep agents on the torus without long jumps in their trails. A step is deterministic for a seed. The flow field is divergence free with the requested strength.
- The settings schema covers every leaf, each experiment has an on/off switch, and every preset is valid with a dark ground, distinct species colours and, between them, every experiment.

Galaxy (the GPU tests run the real shaders):

- The Hernquist halo force matches the enclosed mass, GM(r)/r², to 10⁻⁵.
- Force against all-pairs gravity: with 4096 sources standing in for a disk of 65k stars, the force on the stars is within 5% RMS (measured 3.7%) and the disk's own part within 20% (15.2%). Going from 1024 to 4096 sources cuts the error by about half, as 1/√M predicts.
- The GPU force matches the CPU reference to 1.1 × 10⁻⁶ (largest acceleration 5.7).
- Conservation: a Plummer sphere of 2048 bodies over 5000 steps keeps energy within 7 × 10⁻⁷ and momentum at rounding level. Two halos on a bound orbit keep energy within 10⁻⁵ over about 14 orbits, on the CPU and the GPU.
- A star on a circular orbit around a halo stays circular: its radius stays within 2 × 10⁻⁵ of 3 over 20 turns.
- A cold disk's initial rotation balances its potential: circular speed against the measured force has a mean ratio within 2% of 1 (measured 1.005) and under 8% RMS, and the rotation curve is flat in the outer disk.
- With halo friction, two galaxies on a merger orbit sink together, momentum stays conserved and energy only falls.
- Every scenario starts with its centre of mass at rest, sources first and every population present. A parabolic encounter has zero orbital energy and the requested pericentre.
- The settings schema covers every leaf, every preset resolves to valid settings with a dark ground, and every palette is complete.

Event Horizon (the GPU tests run the real shaders; the integrator is the trace shader's own loop, built with a switch that reads rays from a texture and writes where they ended):

- Capture: rays aimed 1% and 0.2% inside the critical impact parameter b = 3√3/2 rs fall in, and rays 1% and 0.2% outside escape after skimming the photon sphere (closest approach 1.637 and 1.558 rs). With a finer step the same holds at 0.1%.
- Weak field: the deflection times b/2 falls towards 1 as b grows (1.064, 1.030, 1.011, 1.005 and 1.0027 for b = 25 to 400 rs), with the next order shrinking as 1/b. The full deflection matches the exact integral, strong field included: 5 × 10⁻⁵ rad at b = 2.7, 1.6 × 10⁻⁵ at b = 3, under 3 × 10⁻⁶ at b = 4 to 10.
- Step refinement converges at fourth order: at b = 3 the error goes 5.3 × 10⁻³, 2.5 × 10⁻⁴, 1.6 × 10⁻⁵ for steps of 0.4, 0.2 and 0.1 r, down to the single-precision floor near 7 × 10⁻⁶. Rays handed to the analytic tail at 40 rs end within 2 × 10⁻⁵ rad of rays followed to 1500 rs.
- In the rendered picture, the shadow's edge sits where a static observer sees it, sin θ = (3√3/2) √(1 − rs/r) / r, to within 1.5 pixels at r = 12 and 30, on both sides.
- Light from the far side of the disk shows over the top of the shadow, and is gone when lensing is switched off.
- Every preset's picture is identical for the same seed and moment, and changes with the moment and with the seed.
- On the CPU: the exact deflection diverges at the critical impact parameter and falls as 2 rs / b far out; the launch gives a static observer's impact parameter; the capture threshold, fourth-order convergence and shadow angle hold in double precision; the camera's frame is orthonormal; the motion is continuous and a speed change bends it without a jump.
- The settings schema covers every leaf, every preset is valid at the default quality, the presets cover every finish, a view from high above and one edge-on, a disk-less sky, the body and the grid, the default keeps moving and is not the orange palette, and every palette is complete, with a dark sky and a ramp that brightens.

Interference (the GPU tests run the real shaders):

- Steering: for 8 to 33 elements at λ/4 and λ/2 spacing, the far-field peak lands where sin θ = Δφ / (k d), to 10⁻³ rad. The piece's own arrays point their beam at the set steering angle, to 0.05°, and focusing phases bring every element in phase at the focal point.
- Grating lobes: up to λ/2 spacing there is none at any steering angle (every other lobe below −10 dB). Past it, a lobe as strong as the main beam appears where sin θ = sin θ₀ − λ/d. At 60° of steering it enters once d > λ/(1 + sin 60°).
- Side lobes: a uniform array of 16, 32 or 64 elements has its first side lobes between −13.6 and −12.9 dB (64 elements: −13.26 dB). A Hann taper takes them below −28 dB.
- Two in-phase sources cancel where their paths differ by λ/2, 3λ/2 or 5λ/2, leaving only the slight difference in their falloff, and add fully where the paths differ by λ.
- The wave step is stable at Courant number 0.7 (energy kept to 10⁻³ over 3000 steps on the CPU, bounded over 4000 on the GPU) and blows up just over the 1/√2 limit. A plane wave at 16 cells per wavelength travels at 0.9952 c, within 1% of c and matching the dispersion relation to 10⁻⁶.
- The GPU matches the CPU: the analytic field to 6 × 10⁻⁴ of its largest value (half-float storage), the wave step with walls and sponge to 10⁻⁴. A driven source, demodulated by the lock-in, has the 2D far-field amplitude √(λ/r) to within 6% (1.5 to 2.5 wavelengths out) and the right wavelength (16.05 cells for 16).
- The slit wall is solid except for openings of the set width; the cavity has walls and no sponge; the lens is slow glass. Arrays stay inside the emitter budget and drift smoothly from frame to frame; a fractional element count fades in.
- The settings schema covers every leaf, every preset resolves to valid settings with a dark ground, the presets cover both solvers, every medium and every scene, and every palette is complete.

Ridges (the GPU tests run the real shaders):

- The noise is the same for the same seed, different for another, and repeats every 256 cells. Every preset's terrain is deterministic for its seed.
- The terrain is continuous in time under each motion: halving the time step halves the change. Switching the lead motion eases over.
- In flight, every line keeps its number and its ground while it slides forward by the distance flown. Lines appear flat on the horizon and are gone only once faded out. In the rendered picture of every preset, the instants before and after a line leaves and another appears differ in at most 6 of 64,000 pixels.
- A line behind a taller one is hidden in the rendered picture and visible beside it, and moving a hidden line changes no pixel in front of it.
- The height shader matches the CPU terrain to 2 × 10⁻³ in every preset.
- The settings schema covers every leaf, every preset is valid, the presets cover every motion and every sky, and every palette is complete and dark.

Fractal Dive:

- Known points: the Mandelbrot set's escape counts at c = 1, 2 and 0.26, its interior points, and the basilica Julia set's.
- The reference orbit is the same orbit as direct iteration, and perturbation matches plain double iteration at shallow depth.
- Perturbation against direct BigInt iteration at the same point: for the Mandelbrot set, Burning Ship, Tricorn and Multibrot at 10^30, 10^60 and 10^120, the deltas agree with the exact differences to 10^-9 relative, and smooth escape times at 10^30 agree to 10^-4 (on boundary lines where the orbits stay comparable; near the Burning Ship's chaotic boundary even direct iteration at 300 and 2400 bits disagree).
- Julia dives: cycles are found with their exact period and are repelling, and are tracked continuously as c drifts. Escape counts through the cycle engine match direct BigInt iteration at 10^30, 10^100 and 10^300 for three values of c. Newton's roots, convergence and perturbed steps are right.
- Target choice lands within 10^-5 of the view of the boundary, never on the flat interior or the empty exterior, for every reference fractal and several seeds, and near a clicked point when there is one.
- No precision floor: simulated dives reach 10^54 and 10^210 (Mandelbrot) and 10^36 (Burning Ship and Multibrot). The zoom never passes the reference's precision, every target on the way is on the boundary, the view still shows a spread of escape times, and escape counts at depth match direct iteration at full precision. A long Tricorn dive always shows structure and never runs away from the boundary.
- The settings schema covers every leaf, every preset is valid with a dark ground and a steady zoom, the default is the Mandelbrot set, and between them the presets show every fractal.

Morphogenesis (the GPU tests run the real shaders):

- The uniform state with no activator stays exactly unchanged after 400 time units, with the default preset's varying fields and strong anisotropy.
- A seeded spot more than triples its area with pattern-forming rates (mitosis, coral, maze, spots) and dies out completely (v below 10⁻³) with decaying ones.
- Anisotropic diffusion combs stripes along the flow: across the flow, v varies more than three times as much as along it (measured 6.3).
- Values stay finite and in range, with no grid-scale ringing, over 20,000 time units at every corner of the panel's feed and kill range, with the largest and smallest diffusion, ratio, anisotropy, variation, clearings, scale variation and speed. At the explicit limit the pattern is smooth, and 5% past it the grid rings, so the stable step's bound is tight.
- The default preset, controller included, gives identical states for the same seed and a different piece for another.
- After ten minutes the default covers between 10% and 85% of the canvas, v is far from uniform, and every minute more than 10% of the canvas changes (measured about half).
- The known regimes sit just over the saddle-node line, the stable step and the substeps stay within the limit, the controller moves the kill rate the right way, slowly and within its bound, reseeds an empty canvas at most once per interval and leaves spreading seeds alone, and seeds are deterministic.
- The settings schema covers every leaf and matches the ranges the shader is tested at, every preset is valid with its own palette and rates, between them the presets use every finish, flow, colouring and start, and every palette is dark and brightens up its ramp.

Cellular automata (the GPU tests run the real shaders):

- Life: a blinker has period 2, a block is a still life whose cells age, a glider moves one cell diagonally every four generations, and the grid is a torus (a glider wraps across both edges and is back home after 240 generations; a blinker split across the corner still oscillates).
- Conway, HighLife, Day & Night, Seeds, Brian's Brain, Star Wars and Sticks each match an independent CPU implementation on a random soup. A Brian's Brain cell fires, rests one generation, then is ready again. Trails fade by the set factor.
- Cyclic: a cell advances only when enough neighbours hold the next state, wrapping from N-1 to 0 and across the grid edge; three rules match a CPU reference; the default rule turns noise into spirals where every cell keeps advancing.
- Elementary: Rule 30 from one cell grows the reference rows (and the start of its centre column, OEIS A051023); rules 30, 90, 110 and 184 match the reference step through the ring buffer's wrap; the pattern that set each cell is recorded.
- The brush paints a disc that wraps around the edges and erases; the grid measurement returns the mean of each channel.
- Every automaton preset resolves to valid settings with a dark ground; the registry, the gallery tiles and the thumbnails line up.
